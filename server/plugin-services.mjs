import { sharingDeclarations } from '../shared/sharing.mjs';
import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
import * as records from './collab-record.mjs';
import { sshExec } from './ssh-exec.mjs';
import { withDeadline } from './lan-probe.mjs';
import { routingProfiles } from '../shared/routing-profiles.mjs';
import { pathToFileURL } from 'node:url';
import { atomicFile, atomicJsonUpdates } from './atomic-file.mjs';
import { configGroup } from './config-layout.mjs';
import { displayLocalTimestamp, localFileTimestamp } from '../shared/file-timestamp.mjs';
import { workspaceLoader } from './workspace-loader.mjs';
import { acquireWorkspaceLease } from './workspace-lease.mjs';
import { buildShellCommand, decodeShellOutput } from './shell-output.mjs';
import { createAuditLog } from './sharing-visitors.mjs';
import { jobRunner } from './backend-launch.mjs';
import { redactLogResult } from './log-redaction.mjs';
import { openSharedFile, isInside } from './file-share-browser.mjs';
import { sshCall } from './lan-ssh.mjs';
import { webTransferLimit, useSftp } from './lan-sftp.mjs';
import { openProtocol, protocolDevices } from './protocol-driver-host.mjs';
import { collectBaseline } from './fleet-baseline.mjs';
import { readSshBaseline } from './ssh-workspace-deploy.mjs';

// Only the official, signed, private server artifact can receive these bindings.
// A renderer declaration never gets a server entry or access to a file path.
export function serviceBindings(officialPlugins) {
  return Object.freeze({
    ...records, webTransferLimit, sshExec, withDeadline, routingProfiles, socksBinding: () => import('socks'),
    officialPlugins, acquireWorkspaceLease, workspaceLoader,
    atomicFile, atomicJsonUpdates, configGroup, displayLocalTimestamp, localFileTimestamp,
    buildShellCommand, decodeShellOutput, jobRunner, createAuditLog, redactLogResult,
    openSharedFile, isInside, sshCall, useSftp, openProtocol, protocolDevices, collectBaseline, readSshBaseline,
    zipBindings: kind => kind === 'zip' ? import('yazl') : import('@zip.js/zip.js'),
  });
}

const unavailable = () => Object.assign(new Error('此栏目缺少可用的后台服务，请安装并启用与当前接口匹配的插件。'), { status: 404 });

// The same dispatcher runs in Electron and in the standalone server. Revision
// changes close old resources before initialization of their replacement.
export function createPluginServices({ plugins, directory, managers = {} }) {
  const active = new Map(), closing = new Map(), requests = new Set();
  const bindings = serviceBindings(plugins);
  let stopped = false, background, declarations, live;
  let observed;
  function registry() {
    if (!stopped && (!live || observed !== plugins.activationStamp?.())) refresh();
    return live ??= plugins.snapshot().registry;
  }
  const started = new Map();
  function retire(section) {
    const entry = active.get(section);
    if (!entry) return;
    active.delete(section);
    const cleanup = entry.loading.then(({ manager }) => manager.close?.(), () => {}).catch(error => {
      console.error('插件后台关闭失败', section, error.message);
    }).finally(() => { if (closing.get(section) === cleanup) closing.delete(section); });
    closing.set(section, cleanup);
  }
  function provider(section) {
    if (section.startsWith('@')) {
      const id = section.slice(1);
      const pkg = plugins.current(id);
      if (pkg?.service && pkg.contributes.protocols?.length) return pkg;
      return;
    }
    const id = registry().workspaces[section];
    if (!id || id === 'core') return;
    const pkg = plugins.current(id);
    if (pkg?.service && pkg.contributes.workspaces.includes(section)) return pkg;
  }
  function get(section, pkg) {
    const key = pkg.id + '/' + pkg.sha256;
    if (active.get(section)?.key !== key) {
      retire(section);
      const loading = Promise.resolve(closing.get(section)).then(async () => {
        if (stopped) throw unavailable();
        const path = plugins.file(pkg.id, 'server/service.mjs');
        const mod = await import(pathToFileURL(path).href);
        const api = mod.register(bindings);
        const manager = await workspaceLoader(pkg.name, api.storage || section, () =>
          api.open({ directory, plugins, section, managers: dependencies })).load();
        return { api, manager };
      });
      active.set(section, { key, loading });
      loading.catch(() => { if (active.get(section)?.loading === loading) active.delete(section); });
    }
    return active.get(section).loading;
  }
  async function invoke(section, work, activation) {
    const item = !stopped && provider(section);
    if (!item) throw unavailable();
    const pending = plugins.withPlugin(item.id, async () => {
      if (activation && (stopped || started.get(section) !== activation)) return;
      if (stopped || provider(section)?.sha256 !== item.sha256) throw unavailable();
      return work(await get(section, item));
    }, activation?.revision);
    requests.add(pending);
    try { return await pending; } finally { requests.delete(pending); }
  }
  const call = (section, ...args) => invoke(section, ({ manager }) => manager.request(...args));
  const dependencies = {
    ...managers,
    prepare: (...args) => managers.prepare?.(...args),
    service: section => ({ request: (...args) => call(section, ...args) }),
  };
  function refresh() {
    if (stopped) return;
    const stamp = plugins.activationStamp?.();
    const { revisions, registry, plugins:available = [] } = plugins.snapshot();
    observed = stamp;
    live = registry;
    // Bind preconfigured environment grants to a verified publisher even
    // before installation. Only the live registry can dispatch a request.
    const inactive = available.filter(item=>item.format===2 && item.status!=='enabled' && item.service);
    declarations = sharingDeclarations(registry,createPluginRegistry(inactive));
    for (const [section, { key }] of active) {
      const id = section.startsWith('@') ? section.slice(1) : registry.workspaces[section];
      if (key !== id + '/' + revisions[id]) retire(section);
    }
    if (!background) return;
    for (const [section, activation] of started) {
      if (registry.workspaces[section] !== activation.id || revisions[activation.id] !== activation.revision) started.delete(section);
    }
    for (const [section, id] of Object.entries(registry.workspaces)) {
      if (id === 'core' || active.has(section) || !background(section)) continue;
      if (!started.has(section) && plugins.current(id)?.service?.background) {
        // File notifications can repeat for a single activation. A failed open
        // is retried by a request or a new activation, never in a watch loop.
        const activation = {id, revision: revisions[id]};
        started.set(section, activation);
        void invoke(section, () => {}, activation).catch(error => console.error('插件后台启动失败', section, error.message));
      }
    }
  }
  const unsubscribe = plugins.onChange(refresh);
  return {
    registry,
    declarations() { registry(); return declarations ?? {}; },
    start(allowed = () => true) { background = allowed; refresh(); },
    call,
    protocol(protocol, scope, ...args) {
      const id = registry().protocols[protocol];
      if (!id || !['local','shared'].includes(scope)) throw unavailable();
      return invoke('@' + id, ({ manager }) => manager[scope](...args));
    },
    signalProtocol(event) {
      if (!['invalidate','disconnect'].includes(event)) return;
      for (const [key, entry] of active) if (key.startsWith('@'))
        void entry.loading.then(({ manager }) => manager[event]?.()).catch(error => console.error(error.message));
    },
    release(owner) {
      for (const entry of active.values()) void entry.loading.then(({ manager }) => manager.release?.(owner), () => {});
    },
    command(section, args) {
      return invoke(section, ({ api, manager }) => {
        if (!api.command) throw Error('该插件没有命令行入口。');
        return api.command(manager, args);
      });
    },
    supports: section => !!provider(section),
    publicRoute: section => !!provider(section)?.service?.publicRoute,
    serve(section, ...args) {
      return invoke(section, ({ manager }) => {
        if (!provider(section)?.service?.publicRoute) throw unavailable();
        return manager.serve(...args);
      });
    },
    desktop(section, action, value, ui) {
      return invoke(section, async ({ api, manager }) => action === 'workspace-resources' && api.resources
        ? { data: await api.resources(manager, { section }) }
        : api.desktop
        ? api.desktop(manager, action, value, { ...ui, section })
        : { data: await manager.request(action, value) });
    },
    guest(ctx) {
      return invoke(ctx.section, async ({ api, manager }) => {
        const pkg = provider(ctx.section);
        const action = pkg?.actions?.find(a => a.id === ctx.action);
        const run = async request => {
          await api.prepare?.(request, dependencies);
          return servePluginRequest(api, manager, request);
        };
        if (!action) return run(ctx);
        if (ctx.request.method !== 'POST') return ctx.json(405,{error:'请求方法无效。'});
        const input = await ctx.body(action.maxBytes);
        ctx.ensureCurrentSession();
        return plugins.invoke(pkg.id, action.id, input, {
          surface:'portal',
          session() {
            ctx.ensureCurrentSession();
            return { principal:ctx.token, allows: (publisher, logicalId, entry, permission) =>
              publisher === pkg.publisher && logicalId === pkg.logicalId &&
              entry === 'workspaces/' + ctx.section && ctx.services[ctx.section]?.enabled === true &&
              ctx.services[ctx.section]?.[permission] === true };
          },
          audit: ({outcome}) => ctx.audit.record(ctx.session.visitor,ctx.section + '.' + action.id,outcome),
        }, ({authorize}) => run({...ctx, body:async()=>input, ensureCurrentSession:authorize}));

      });
    },
    async close() {
      stopped = true;
      unsubscribe();
      await Promise.allSettled(requests);
      for (const section of active.keys()) retire(section);
      await Promise.allSettled(closing.values());
    },
  };
}

export async function servePluginRequest(api, manager, ctx) {
  const { section, action, request, services, json, body, session, ensureCurrentSession } = ctx;
  const access = services[section];
  if (!access?.enabled) return json(404, { error: '此栏目未开放。' });
  if (request.method !== 'POST' && !(request.method === 'GET' && api.download === action))
    return json(405, { error: '请求方法无效。' });
  ensureCurrentSession();
  if (action === 'workspace-resources' && api.resources) {
    await body();
    ensureCurrentSession();
    const rows = await api.resources(manager, { ...access, portal: true, section, visitor: session.visitor || '', authorize: ensureCurrentSession });
    ensureCurrentSession();
    return json(200, rows);
  }
  if (api.guest) return api.guest(manager, ctx);
  const payload = await body();
  ensureCurrentSession();
  let recorded = false;
  const audit = { record(...args) { recorded = true; return ctx.audit.record(...args); } };
  const requireTargetEdit = (target, label) => {
    ensureCurrentSession();
    if (!services[target]?.enabled || !services[target].edit)
      throw Object.assign(new Error('需要' + label + '编辑权限。'), { status: 403 });
  };
  try {
    const result = api.shared
      ? await api.shared(manager, action, payload, { ...ctx, access, audit, requireTargetEdit })
      : await manager.request(action, payload, access);
    ensureCurrentSession();
    if (!recorded && !(api.reads ?? ['get']).includes(action)) audit.record(session.visitor, section + '.' + action, 'ok');
    return json(200, result ?? null);
  } catch (error) {
    if (error.status === 403) audit.record(session.visitor, section + '.' + action, 'denied');
    throw error;
  }
}
