import { createHttpClient } from "./http-client.mjs";
import { sharingServices } from '../shared/sharing.mjs';
import { managedRequest } from './managed-workspace.mjs';
import { redactLogResult } from './log-redaction.mjs';
import { apiSummary } from './api-workspace.mjs';
import { apiSharingView } from './api-sharing-view.mjs';

const lanActions = new Map([
  ['move-host', 'edit'], ['save', 'edit'], ['remove', 'edit'], ['import-preview', 'edit'], ['import-connections', 'edit'],
  ['diagnose', 'diagnose'], ['test', 'diagnose'], ['reset-trust', 'diagnose'],
  ['terminal-open', 'terminal'], ['terminal-read', 'terminal'], ['terminal-input', 'terminal'], ['terminal-resize', 'terminal'], ['terminal-close', 'terminal'],
  ['file-mkdir', 'files'], ['file-rename', 'files'], ['file-remove', 'files'], ['file-cancel', 'files'],
  ['file-open', 'files'], ['file-status', 'files'], ['file-list', 'files'], ['file-upload', 'files'], ['file-download', 'files'],
  ['scan-interfaces', 'discover'], ['scan-start', 'discover'], ['scan-cancel', 'discover'], ['wake', 'wake'],
]);
export const reservedSessionAction = action => action==='list' || lanActions.has(action);
const lanChanges = new Set(['move-host', 'save', 'remove', 'import-connections', 'reset-trust']);

// Reuse the desktop's managers rather than acquiring a second directory lock.
export function createSharedWorkspaces({ nginx, library, jar, monitor, logs, lan, pluginServices }) {
  const clients = new Map();
  const managedSessions = new Map();
  function releaseManaged(token) {
    logs?.()?.releaseHistory?.(token);
    nginx?.()?.releaseSession?.(token);
    lan?.()?.release(token);
    void jar?.()?.releaseSession?.(token)?.catch(() => {});
  }
  async function manage(token, action) {
    const session = managedSessions.get(token) || { closed: false };
    managedSessions.set(token, session);
    try { return await action(session); }
    finally { if (session.closed) releaseManaged(token); }
  }
  const fail = (status, message) => {
    throw Object.assign(new Error(message), { status });
  };
  return {
    cancel(token, id) {
      return clients.get(token)?.cancel(id) || false;
    },
    release(token) {
      clients.get(token)?.close();
      clients.delete(token);
      const session = managedSessions.get(token);
      if (session) session.closed = true;
      managedSessions.delete(token);
      releaseManaged(token);
    },
    close() {
      for (const client of clients.values()) client.close();
      clients.clear();
      for (const [token, session] of managedSessions) {
        session.closed = true;
        releaseManaged(token);
      }
      managedSessions.clear();
    },
    async request(module, action, payload, { token, settings, declarations, file, sessionStream, sessionAction, ensureCurrentSession = () => {} }) {
      const services = sharingServices(settings, declarations);
      const allowLan = services['lan-hosts'].enabled;
      if (module === 'lan-hosts') {
        const access = services['lan-hosts'];
        if (!allowLan) fail(404, '未开放远程主机与终端共享。');
        const extension=!reservedSessionAction(action) && sessionAction;
        if (extension) {
          if (!extension.grants.every(key=>Object.hasOwn(access,key) && access[key]===true))
            fail(403,'未授予此连接操作权限。');
        } else if (action !== 'list') {
          const permission = lanActions.get(action);
          if (!permission) fail(404, '接口不存在。');
          const { terminal, edit } = access;
          const changesTrust = action === 'reset-trust' || action === 'test' && payload?.fingerprint;
          if (!access[permission] || permission === 'files' && !terminal || changesTrust && !edit)
            fail(403, '未授予此远程主机与终端操作权限。');
        }
        const coordinator = lan?.(); if (!coordinator) fail(503, '远程主机与终端档案不可用。');
        const hosts = () => coordinator.sharedHosts(services.logs, access);
        if (action === 'list') {
          const statuses = services.monitor.enabled ? await monitor?.()?.request('lan-statuses', {}, { allowLan }) || [] : [];
          return { hosts: hosts(), statuses };
        }
        if (extension) {
          if (!pluginServices?.protocol || pluginServices.registry?.()?.protocols[extension.slot]!==extension.provider)
            fail(404,'连接插件未启用。');
          ensureCurrentSession();
          return pluginServices.protocol(extension.slot,'shared',action,payload,{
            coordinator,access,file,token,sessionStream,manage,ensureCurrentSession, remoteAdmin: settings.remoteAdmin === true,
          });
        }
        return manage(token, async session => {
          const result = await coordinator.hostRequest(action, payload, file, { token, access, ensureCurrent() {
            if (session.closed) fail(401, '请先登录共享工作台。');
            ensureCurrentSession();
          } });
          if (action === 'import-connections') {
            const added = new Set(result.filter(item => item.imported).map(item => item.id));
            return (await hosts()).map(item => ({ ...item, imported: added.has(item.id) }));
          }
          return lanChanges.has(action) ? hosts() : result;
        });
      }
      if (module === 'logs') {
        if (!services.logs.enabled) fail(404, '未开放日志中心共享。');
        const manager = logs?.(); if (!manager) fail(503, '主机日志中心不可用。');
        if (action === 'export' && !services.logs.export) fail(403, '未授予日志导出权限。');
        const access = { ...services.logs };
        if (payload?.scope === 'local' && payload.logAccess) {
          for (const key of ['jar', 'nginx', 'export', 'raw']) access[key] &&= payload.logAccess[key] === true;
        }
        return manage(token, session => {
          if (payload?.history || payload?.authorizeDisplay) access.ensureCurrent = () => {
            if (session.closed) fail(401, '日志共享会话已结束。');
            ensureCurrentSession();
          };
          return manager.request(action, payload, access, token);
        });
      }
      if (module === 'monitor') {
        const { enabled, edit, control } = services.monitor;
        if (!enabled) fail(404, '未开放监控中心共享。');
        const manager = monitor?.(); if (!manager) fail(503, '主机监控管理器不可用。');
        if (!['get', 'sources', 'upsert', 'remove', 'toggle', 'check'].includes(action)) fail(404, '接口不存在。');
        if (['upsert', 'remove'].includes(action) && !edit) fail(403, '未授予监控编辑权限。');
        if ((['toggle', 'check'].includes(action) || action === 'upsert' && payload?.monitor?.enabled) && !control) fail(403, '未授予监控运行权限；仅编辑用户请保存为暂停状态。');
        const projectAccess = { allowProjects: services.projects.enabled, projectAllow: settings.projectAllow, ensureCurrentSession };
        if (action === 'remove' && !control && (await manager.request('get', { compact: true }, projectAccess)).monitors.find(item => item.id === payload?.id)?.enabled) fail(403, '移除运行中的监控需要运行权限。');
        const { enabled: allowJar, backend: allowBackend, control: jarControl } = services.jar;
        return manage(token, () => manager.request(action, payload, {
          session: token, allowLan, ...projectAccess,
          allowJar, allowBackend, allowRemoteJar: allowJar && jarControl,
          allowControl: control, allowEdit: edit, allowWebhook: edit && control,
        }));
      }
      if (module === 'jar' || module === 'nginx') {
        const label = module === 'jar' ? '后端' : 'Nginx';
        const access = { ...services[module], remoteAdmin: settings.remoteAdmin === true };
        if (!access.enabled) fail(404, `未开放 ${label} 共享。`);
        const readsLogs = action === 'log-tail' || action === 'console-read';
        if (readsLogs && !(services.logs.enabled && services.logs[module])) fail(403, `未授予 ${label} 日志读取权限。`);
        const manager = (module === 'jar' ? jar : nginx)?.();
        if (!manager) fail(503, `主机 ${label} 管理器不可用。`);
        const coordinator = lan?.();
        const raw = services.logs.raw && services.logs[module] && payload?.raw === true;
        const maskedSearch = !raw && module === 'nginx' && action === 'log-tail' && payload?.query;
        if (maskedSearch && (typeof maskedSearch !== 'string' || maskedSearch.length > 200)) fail(400, '日志筛选参数无效。');
        const query = maskedSearch ? { ...payload, query: '', lines: 2000 } : payload;
        const result = await manage(token, session => {
          const check = module !== 'jar' && !action.startsWith('dist-') ? undefined : () => {
            if (session.closed) fail(401, '服务共享会话已结束。');
            ensureCurrentSession();
          };
          return coordinator ? coordinator.request(manager, module, action, query, access, token, check)
            : managedRequest(manager, module, action, query, access, token, check);
        });
        if (readsLogs) {
          if (!raw) {
            const masked = redactLogResult(result, { assumePartial: action === 'console-read' && Number(payload?.cursor) > 0, tail: module === 'jar' && action === 'log-tail' });
            if (!maskedSearch) return masked;
            const limit = payload.lines ?? 300;
            if (!Number.isInteger(limit) || limit < 1 || limit > 2000) fail(400, '日志筛选参数无效。');
            return { ...masked, text: masked.text.split('\n').filter(line => line.toLocaleLowerCase().includes(maskedSearch.toLocaleLowerCase())).slice(-limit).join('\n') };
          }
        }
        return result;
      }
      const { enabled, edit, send } = services.http;
      if (module !== "http" || !enabled)
        fail(404, "未开放 HTTP 共享。");
      if (
        ![
          "get-library",
          "save-library",
          "restore-library",
          "send",
          "cancel",
        ].includes(action)
      )
        fail(404, "接口不存在。");
      if (['send', 'cancel'].includes(action) && !send) fail(403, '未授予 HTTP 请求发送权限。');
      if (['save-library', 'restore-library'].includes(action) && !edit) fail(403, '未授予 HTTP 接口编辑权限。');
      if (action.endsWith("library")) {
        const workspace = library();
        if (!workspace) fail(503, "主机 API 工作区不可用。");
        if (action === "get-library") {
          const summary = payload?.summary === true;
          const result = await workspace.get({ summary });
          if (summary && !result.state) return result;
          const publicResult = { ...result, directory: '' };
          const visible = edit || send ? publicResult : apiSharingView(publicResult);
          return summary ? apiSummary(visible.state) : visible;
        }
        if (action === "save-library")
          return workspace.save(payload?.data, payload?.revision);
        return workspace.restore(payload?.revision);
      }
      if (action === "cancel")
        return clients.get(token)?.cancel(payload?.id) || false;
      if (!clients.has(token)) clients.set(token, createHttpClient());
      return clients.get(token).send(payload?.id, payload?.request);
    },
  };
}
