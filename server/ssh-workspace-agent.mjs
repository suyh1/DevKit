import { homedir } from 'node:os';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { createJarManager } from './jar-manager.mjs';
import { createNginxManager } from './nginx-manager.mjs';
import { fullAccess, managedRequest, workspaceRights } from './managed-workspace.mjs';
import { readJsonLines } from './ssh-lines.mjs';
import { launchOutsideSshJob } from './ssh-windows-process.mjs';
import { createLogCenter } from './log-center.mjs';

const folder = path.join(homedir(), '.devkit-ssh', 'managed');
const managers = new Map();
const pending = new Set();
const send = value => process.stdout.write(`${JSON.stringify(value)}\n`);
let closing = false;
const windows = process.platform === 'win32';
const logs = createLogCenter({ jar: () => manager('jar'), nginx: () => manager('nginx') });
function manager(module) {
  if (!['jar', 'nginx'].includes(module)) throw new Error('未知远程管理栏目。');
  if (!managers.has(module)) {
    const opening = module === 'jar'
      ? createJarManager(folder, windows ? { launchDetached: launchOutsideSshJob } : undefined)
      : createNginxManager(folder, windows ? { launch: (executable, args, cwd) => launchOutsideSshJob(executable, args, { cwd }) } : undefined);
    managers.set(module, opening);
    opening.catch(() => { managers.delete(module); });
  }
  return managers.get(module);
}
async function close() {
  if (closing) return;
  closing = true;
  await Promise.allSettled(pending);
  for (const instance of managers.values()) await (await instance).close();
}
async function handle({ id, module, action, payload, access, session }) {
  try {
    if (module === 'logs') {
      const limits = payload?.logAccess;
      if (!limits) throw new Error('日志权限缺失。');
      send({ id, result: await logs.request(action, { ...payload, scope: 'local' }, { jar: limits.jar === true, nginx: limits.nginx === true, export: limits.export === true, raw: limits.raw === true }) });
      return;
    }
    if (action === 'resolve-legacy-path') {
      const filename = payload?.path;
      const { edit } = workspaceRights(access ?? {});
      if (!edit || typeof filename !== 'string' || filename.length > 12000 || !path.isAbsolute(filename) || /[\0\r\n]/.test(filename)) throw new Error('请输入目标主机的绝对文件路径。');
      send({ id, result: await realpath(filename) });
      return;
    }
    if (action === 'release') {
      await (await managers.get('jar'))?.releaseSession(session);
      (await managers.get('nginx'))?.releaseSession(session);
    } else {
      if (module === 'nginx' && typeof action === 'string' && action.startsWith('dist-') && !access)
        throw Error('缺少部署授权。');
      send({ id, result: await managedRequest(await manager(module), module, action, payload, access ?? { ...fullAccess, remoteAdmin: false, deployOwner: false }, session) });
      return;
    }
    send({ id, result: true });
  } catch (error) { send({ id, error: error.message }); }
}
function stop() { void close().then(() => { process.exitCode = 0; }, () => { process.exitCode = 1; }); }
process.stdin.on('end', stop);
process.stdout.on('error', stop);
process.on('SIGHUP', () => { process.stdin.pause(); stop(); });
readJsonLines(process.stdin, value => {
  if (closing) return;
  const job = handle(value);
  pending.add(job);
  void job.finally(() => pending.delete(job));
}, () => { process.stdin.pause(); stop(); });
send({ ready: true });
