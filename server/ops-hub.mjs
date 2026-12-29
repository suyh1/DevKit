import { mergeHostsContent } from '../shared/hosts-text.mjs';
import { workspaceLoader } from './workspace-loader.mjs';
import { listListeningPorts } from './listening-ports.mjs';
import { inspectJava, sameProcessBirth } from './jar-process.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { atomicFile } from './atomic-file.mjs';
import { createAuditLog } from './sharing-visitors.mjs';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

export function systemHostsPath(platform = process.platform) {
  return platform === 'win32'
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts')
    : '/etc/hosts';
}

export async function createOpsHub(directory, { hostsPath = systemHostsPath(), readPorts = listListeningPorts, inspectProcess = inspectJava, writeHosts = writeFile } = {}) {
  const folder = path.join(directory, 'ops-hub');
  await mkdir(folder, { recursive: true });
  const hostsFile = path.join(folder, 'hosts-profiles.json');
  const backupPath = path.join(folder, 'hosts.backup.txt');
  const opsAuditFile = path.join(folder, 'ops-audit.jsonl');

  async function loadJson(filepath, fallback) {
    try { return JSON.parse(await readFile(filepath, 'utf8')); }
    catch (err) { if (err.code === 'ENOENT') return fallback; throw err; }
  }

  let hostProfiles;
  const modules = new Map([
    ['net-diag', workspaceLoader('网络诊断', hostsFile, async () => {
      hostProfiles = (await loadJson(hostsFile, { profiles: [] })).profiles || [];
    })],
  ]);

  const localAudit = createAuditLog(opsAuditFile);

  // Only the most recent successful sample in this session may be acted on.
  const samples = new Map();
  const lifetime = 2 * 60_000;
  const samePort = (record, input) => ['pid', 'protocol', 'address', 'port', 'process'].every(key => record[key] === input[key]);
  async function collect() {
    try {
      const value = await readPorts();
      return Array.isArray(value) ? { ports: value, sampleState: 'complete', coverage: 'TCP / UDP', warning: '' } : value;
    } catch {
      return { ports: [], sampleState: 'failed', coverage: '', warning: '采集失败，请检查系统工具和读取权限。' };
    }
  }
  async function sample(session) {
    for (const [key, value] of samples) if (Date.now() - value.at > lifetime) samples.delete(key);
    samples.delete(session);
    const token = randomUUID();
    const pending = { token, at: Date.now() };
    samples.set(session, pending);
    const result = await collect();
    const sampledAt = new Date().toISOString();
    if (samples.get(session) === pending && result.sampleState === 'complete') {
      pending.ports = structuredClone(result.ports);
      pending.at = Date.now();
    }
    return { ...result, sampledAt, sampleId: token, validForMs: lifetime, platform: process.platform };
  }
  async function portAction(action, payload, session, audit, actor) {
    const pid = Number(payload.pid);
    if (!Number.isInteger(pid) || pid <= 4 || pid === process.pid) throw fail('拒绝终止系统关键进程或 DevKit 自身进程。');
    const latest = samples.get(session);
    const valid = () => latest?.ports && samples.get(session) === latest && Date.now() - latest.at <= lifetime;
    if (!valid() || !payload.process || latest.token !== payload.sampleId ||
        !latest.ports?.some(row => samePort(row, payload)))
      throw fail('端口采样不完整、已过期或已更新，请刷新列表。', 409);
    const confirmation = latest.confirmation;
    latest.confirmation = undefined;
    if (action === 'kill-port' && (!confirmation || confirmation.ticket !== payload.ticket || !samePort(confirmation.row, payload)))
      throw fail('请重新展开详情并核对进程身份。', 409);
    const current = await collect();
    if (current.sampleState !== 'complete' || !current.ports.some(row => samePort(row, payload))) {
      latest.ports = undefined;
      throw fail('无法确认此端口的最新监听信息，请刷新列表。', 409);
    }
    const live = await inspectProcess(pid);
    if (!valid() || !live || live.pid !== pid || live.unknown || !live.created || (confirmation && action === 'kill-port' && !sameProcessBirth(confirmation, live))) {
      latest.ports = undefined;
      throw fail('无法确认进程启动身份或 PID 已被复用，请刷新列表。', 409);
    }
    if (action === 'check-port') {
      const ticket = randomUUID();
      latest.confirmation = { ticket, row: structuredClone(payload), created: live.created, birthId: live.birthId };
      return { ticket, verifiedAt: new Date().toISOString() };
    }
    samples.delete(session);
    try { process.kill(pid, 'SIGTERM'); }
    catch (err) { if (err.code !== 'ESRCH') throw fail('无法终止此进程，请检查主机上的运行权限。'); }
    let exited = false;
    for (let attempt = 0; attempt < 20; attempt++) {
      try { process.kill(pid, 0); }
      catch (error) { if (error.code === 'ESRCH') exited = true; break; }
      await delay(100);
    }
    await audit.record(actor, 'net-diag.kill-port', 'ok', 'PID ' + pid);
    return { killed: pid, exited, ...await sample(session) };
  }

  const previousHosts = () => readFile(backupPath, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  async function editHosts(action, payload, { actor = '本机', audit = localAudit }) {
    if (['save-profile', 'toggle-profile', 'remove-profile'].includes(action)) {
      const profiles = structuredClone(hostProfiles);
      const existing = payload.id ? profiles.find(item => item.id === payload.id) : undefined;
      const toggle = action === 'toggle-profile';
      if ((payload.id || action !== 'save-profile') && !existing)
        throw fail('此 Hosts 方案已被删除，请刷新列表。', 409);
      if (existing && !toggle && payload.updatedAt !== existing.updatedAt)
        throw fail('此 Hosts 方案已被其他人修改。请核对主机版本后再保存。', 409);
      if (action === 'remove-profile') profiles.splice(profiles.indexOf(existing), 1);
      else {
        const name = toggle ? existing.name : String(payload.name || '').trim().slice(0, 80);
        if (!name) throw fail('请填写 Hosts 方案名称。');
        if (toggle && typeof payload.enabled !== 'boolean') throw fail('请选择是否启用。');
        const item = {
          id: existing?.id || randomUUID(), name, enabled: payload.enabled === true,
          content: toggle ? existing.content : String(payload.content || ''),
          updatedAt: new Date(Math.max(Date.now(), (Date.parse(existing?.updatedAt) || 0) + 1)).toISOString(),
        };
        if (existing) Object.assign(existing, item);
        else profiles.unshift(item);
      }
      await atomicFile(hostsFile, JSON.stringify({ profiles }, null, 2));
      hostProfiles = profiles;
      await audit.record(actor, 'net-diag.' + (action === 'save-profile' ? 'save-hosts-profile' : action), 'ok', existing?.name || profiles[0]?.name || '');
      return { profiles: structuredClone(profiles) };
    }
    const current = await readFile(hostsPath, 'utf8');
    const previous = await previousHosts();
    const restore = action === 'preview-hosts-backup' || action === 'restore-hosts';
    if (restore && previous === null) throw fail('尚无可恢复的上一版系统 Hosts。', 404);
    const enabled = hostProfiles.filter(p => p.enabled);
    const merged = restore ? previous : mergeHostsContent(current, enabled);
    if (action.startsWith('preview-')) return { current, merged, hostsPath, restore, names: restore ? [] : enabled.map(p => p.name) };
    if (payload.expected !== merged || payload.before !== current)
      throw fail('系统文件、备份或已启用方案已变化，请重新预览。', 409);
    if (current === merged) return { systemHosts: current, applied: false };
    // The backup must be durable before the in-place write. Keep the prior
    // recovery point if the system file was not changed (e.g. access denied).
    await atomicFile(backupPath, current);
    try {
      if (await readFile(hostsPath, 'utf8') !== current) throw fail('系统文件已变化，请重新预览。', 409);
      await writeHosts(hostsPath, merged, 'utf8');
    } catch (error) {
      if (error.status === 409 || await readFile(hostsPath, 'utf8').catch(() => null) === current) {
        if (previous === null) await unlink(backupPath);
        else await atomicFile(backupPath, previous);
      }
      if (['EACCES', 'EPERM', 'EROFS'].includes(error.code)) throw fail('无权写入 ' + hostsPath + '，请检查主机写入权限，或复制预览内容。', 403);
      throw error;
    }
    await audit.record(actor, 'net-diag.' + action, 'ok', restore ? '恢复上一版' : enabled.length + ' 个启用方案');
    return { systemHosts: merged, applied: true };
  }

  let tail = Promise.resolve();
  return {
    recordAudit: (actor, module, action, detail, outcome = 'ok') => localAudit.record(actor, `${module}.${action}`, outcome, String(detail || '').slice(0, 200)),
    async request(module, action, payload = {}, context = {}) {
      if (module !== 'net-diag') throw fail('未知的工作台模块。', 404);
      await modules.get(module).load();
      const { edit, control } = context.access ?? { edit: true, control: true };
      if (action === 'get') {
        if (payload?.section === 'ports') return sample(context.session);
        await tail;
        const [systemHosts, previous, ports] = await Promise.all([
          readFile(hostsPath, 'utf8').catch(() => ''), previousHosts().catch(() => null),
          payload?.section === 'hosts' ? { ports: [] } : sample(context.session),
        ]);
        return { hostsPath, systemHosts, profiles: structuredClone(hostProfiles), hasBackup: previous !== null, ...ports, platform: process.platform };
      }
      if (['check-port', 'kill-port'].includes(action)) {
        if (control !== true) throw fail('终止占用进程需要运行控制权限。', 403);
        return portAction(action, payload, context.session, context.audit || localAudit, context.actor || '本机');
      }
      if (['save-profile', 'toggle-profile', 'remove-profile'].includes(action)) {
        if (edit !== true) throw fail('未授予 Hosts 方案编辑权限。', 403);
      } else if (['preview-hosts', 'apply-hosts', 'preview-hosts-backup', 'restore-hosts'].includes(action)) {
        if (control !== true) throw fail('应用系统 Hosts 需要运行控制权限。', 403);
      } else throw fail('未知的网络诊断操作。', 404);
      const job = tail.then(() => editHosts(action, payload, context));
      tail = job.catch(() => {});
      return job;
    },
    async close() { await tail; samples.clear(); await localAudit.flush(); },
  };
}
