import { opendir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { batchActions, guardedActions } from './jar-batches.mjs';
import { replacementActions } from './jar-replacement.mjs';

// Keep the Nginx wire names and the reader's allowlist in one place.
export const nginxReadActions = Object.freeze({
  inventory: 'get', statuses: 'statuses', configFiles: 'documents', inspect: 'inspect',
  logTail: 'log-tail', review: 'review', backups: 'backups', backupFiles: 'backup-files',
});
const actions = {
  jar: {
    read: ['get', 'statuses', 'log-tail', 'console-read', 'startup-get'],
    edit: ['npm-scripts', 'check-program', 'browse', 'upsert', 'remove', 'config-list', 'config-read', 'config-save', 'config-backup'],
    control: [...batchActions, ...guardedActions, 'command', 'detect', 'health-check', 'monitor-probe', 'console-claim', 'console-input', 'console-eof', 'console-release', 'startup-install', 'startup-remove'],
  },
  nginx: {
    read: Object.values(nginxReadActions),
    edit: ['browse', 'save-files', 'create', 'upsert', 'remove', 'discover'],
    control: ['command', 'detect', 'reload-restored'],
  },
};
export const fullAccess = Object.freeze({ edit: true, control: true, backend: true, deploy: true, deployOwner: true, remoteAdmin: true });

// Project only known managed-workspace rights. Forwarded limits can only
// restrict the caller, and missing or non-boolean fields never confer a right.
export function workspaceRights({ edit, control, backend, deploy, deployOwner, remoteAdmin }, limit = fullAccess) {
  return {
    edit: edit === true && limit?.edit === true,
    control: control === true && limit?.control === true,
    backend: backend === true && limit?.backend === true,
    ...(deploy === true && limit?.deploy === true && { deploy: true }),
    ...(remoteAdmin === true && limit?.remoteAdmin === true && { remoteAdmin: true }),
    ...(deployOwner === true && limit?.deployOwner === true && { deployOwner: true }),
  };
}

export function authorizeWorkspace(module, action, { edit, control, deploy, deployOwner, remoteAdmin }) {
  if (module === 'nginx' && typeof action === 'string' && action.startsWith('dist-')) {
    const ownerOnly = ['dist-grant', 'dist-revoke'].includes(action);
    const admin = ownerOnly || (remoteAdmin !== true && ['dist-protect','dist-delete','dist-recover','dist-rules','dist-diff'].includes(action));
    if (deploy === true && edit === true && control === true && (!admin || deployOwner === true)) return;
    throw Object.assign(Error(admin ? '仅目标机所有者可管理部署授权与备份。' : '部署前端需要编辑、运行管理和前端部署权限。'), { status: 403 });
  }
  if (module === 'jar' && ['detect-npm', 'list-runtimes', ...replacementActions].includes(action) || module === 'nginx' && ['apply-draft', 'restore-backup', 'restore-disk'].includes(action)) {
    if (edit === true && control === true) return;
    throw Object.assign(new Error('此操作需要编辑和运行管理权限。'), { status: 403 });
  }
  const rules = Object.hasOwn(actions, module) && actions[module];
  if (rules?.read?.includes(action) || rules?.edit?.includes(action) && edit === true || rules?.control?.includes(action) && control === true) return;
  const message = rules?.edit?.includes(action) ? '未授予编辑权限。' : rules?.control?.includes(action) ? '未授予运行管理权限。' : '网页不提供本机文件选择器，请填写共享主机路径。';
  throw Object.assign(new Error(message), { status: 403 });
}

async function browse({ directory = '', kind }) {
  if (!['jar', 'file', 'directory'].includes(kind) || typeof directory !== 'string' || directory.length > 12000 || directory && !path.isAbsolute(directory)) throw new Error('请输入目标主机的绝对目录。');
  const current = await realpath(directory || homedir());
  const entries = [];
  let scanned = 0;
  for await (const entry of await opendir(current)) {
    if (++scanned > 2000 || entries.length >= 400) break;
    if (/^\.devkit(?:-ssh)?$/.test(entry.name)) continue;
    const filename = path.join(current, entry.name);
    const info = entry.isSymbolicLink() ? await stat(filename).catch(() => null) : entry;
    const folder = info?.isDirectory();
    if (folder || (kind !== 'directory' && info?.isFile() && (kind !== 'jar' || /\.jar$/i.test(entry.name)))) {
      entries.push({ name: entry.name, path: filename, directory: !!folder });
    }
  }
  entries.sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
  const parent = path.dirname(current);
  return { directory: current, parent: parent === current ? '' : parent, entries, truncated: scanned > 2000 || entries.length >= 400 };
}

export async function managedRequest(manager, module, action, payload, access = fullAccess, session, ensureCurrent) {
  const rights = workspaceRights(access, payload?.scope === 'local' ? payload.scopeAccess ?? {} : undefined);
  authorizeWorkspace(module, action, rights);
  if (action === 'browse') return browse(payload);
  if (module === 'nginx' && action.startsWith('dist-'))
    return manager.request(action, payload, { session, ensureCurrent, allowDeploy: true, deployOwner: rights.deployOwner === true || rights.remoteAdmin === true,
      remoteAdmin: rights.remoteAdmin === true && rights.deployOwner !== true });
  const { edit, control, backend } = rights;
  return manager.request(action, payload, { session, ...(ensureCurrent && { ensureCurrent }), ...(rights.remoteAdmin === true && { remoteAdmin: true }), allowBackend: backend, allowEdit: edit, allowControl: control, allowExecution: control });
}
