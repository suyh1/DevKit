import { homedir } from 'node:os';
import { readFile, realpath } from 'node:fs/promises';
import { initSync, WorkspaceAgent } from './ssh-agent-core.mjs';
import path from 'node:path';
import { createJarManager } from './jar-manager.mjs';
import { createNginxManager } from './nginx-manager.mjs';
import { managedRequest } from './managed-workspace.mjs';
import { launchOutsideSshJob } from './ssh-windows-process.mjs';
import { createLogCenter } from './log-center.mjs';

initSync({ module: await readFile(new URL('./ssh-agent-core_bg.wasm', import.meta.url)) });

const folder = path.join(homedir(), '.devkit-ssh', 'managed');
const managers = new Map();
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
  await agent.close();
  for (const instance of managers.values()) await (await instance).close();
}
const agent = new WorkspaceAgent({
  send,
  logs: (action, payload, rights) => logs.request(action, payload, rights),
  resolvePath(filename) {
    if (!path.isAbsolute(filename)) throw new Error('请输入目标主机的绝对文件路径。');
    return realpath(filename);
  },
  async release(session) { await (await managers.get('jar'))?.releaseSession(session); },
  async managed(module, action, payload, access, session) {
    return managedRequest(await manager(module), module, action, payload, access, session);
  },
});
function stop() { void close().then(() => { process.exitCode = 0; }, () => { process.exitCode = 1; }); }
process.stdin.on('end', stop);
process.stdout.on('error', stop);
process.on('SIGHUP', () => { process.stdin.pause(); stop(); });
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  try { agent.push(chunk); }
  catch { process.stdin.pause(); stop(); }
});
send({ ready: true });
