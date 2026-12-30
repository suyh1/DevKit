// Shared-host disk access is separate from both desktop IPC and published read-only shares.
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, link, lstat, mkdir, open, opendir, realpath, rename, rmdir, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { conflict, localChild } from './sftp-local.mjs';
import { webTransferLimit } from './lan-sftp.mjs';
import { isInside, protectedNames } from './file-share-browser.mjs';

const deny = (status = 403, message = '系统目录、敏感文件、链接或特殊文件无法远程操作。') => {
  throw Object.assign(new Error(message), { status });
};
const changed = () => deny(412, '共享主机路径已变化，请刷新后重试。');
const tooLarge = () => deny(413, '网页单个文件最多 128 MiB。');
const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
const normalize = name => name.normalize('NFC').toLowerCase();
const contains = (a, b) => isInside(normalize(a), normalize(b));
const system = /^(?:bin|boot|dev|etc|proc|sys|run|sbin|lib(?:32|64)?|usr|snap|lost\+found|system|applications|library|windows|program files(?: \(x86\))?|programdata|system volume information|\$recycle\.bin|recovery|msocache|perflogs|documents and settings|pagefile\.sys|hiberfil\.sys|swapfile\.sys)$/i;
const inUse = new Set();

function validateName(name) {
  if (typeof name !== 'string' || !name.trim() || name.length > 255 || name === '.' || name === '..' ||
      /[\\/:*?"<>|\x00-\x1f]|[. ]$/.test(name) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:[ .]|$)/i.test(name))
    deny(400, '文件名无效。');
  if (protectedNames.test(name)) deny();
}

function scope(input, configs, browse = false) {
  if (typeof input !== 'string' || input.length > 4096 || !path.isAbsolute(input) ||
      /^[/\\]{2}/.test(input) || (process.platform === 'win32' && !/^[a-z]:[/\\]/i.test(input)))
    deny(400, '请输入共享主机的本地绝对路径。');
  const root = path.parse(input).root;
  const names = input.slice(root.length).split(process.platform === 'win32' ? /[\\/]/ : '/').filter(Boolean);
  for (const name of names) validateName(name);
  const file = path.join(root, ...names);
  const first = normalize(names[0] ?? '');
  if (contains(configs, file) || system.test(first) ||
      (['var', 'private'].includes(first) && names.length > 1 && !/^(?:www|tmp|sites)$/i.test(names[1])) ||
      (contains(homedir(), file) && /^library$/i.test(path.relative(homedir(), file).split(path.sep)[0]))) deny();
  if (!browse && (!names.length || contains(file, configs) || contains(file, homedir()) ||
      names.length === 1 && ['home', 'users', 'tmp', 'mnt', 'media', 'volumes', 'var', 'private', 'opt', 'srv', 'root'].includes(first) ||
      names.length === 2 && ['home', 'users', 'media', 'volumes', 'private', 'var'].includes(first)))
    deny(403, '不能操作磁盘根目录、用户根目录或 DevKit 配置目录的上级。');
  return file;
}

const stat = async file => lstat(file, { bigint: true }).catch(error => {
  if (error.code !== 'ENOENT') throw error;
});
function ordinary(info) {
  return info?.isDirectory() || (info?.isFile() && info.nlink === 1n);
}

// Do not resolve an untrusted path through a symlink, including an intermediate
// Windows junction. Reject shared writable parents except sticky scratch roots.
async function inspect(file, check) {
  const root = path.parse(file).root;
  let current = root, info;
  for (const part of file.slice(root.length).split(path.sep)) {
    check();
    current = path.join(current, part);
    info = await stat(current);
    if (!info) deny(404, '找不到共享主机上的路径。');
    if (!ordinary(info) || (current !== file && !info.isDirectory())) deny();
    if (process.platform !== 'win32' && info.isDirectory() && (info.mode & 0o002n) && !(info.mode & 0o1000n)) deny();
  }
  if (path.relative(file, await realpath(file))) deny();
  check();
  return info;
}

async function list(directory, configs, check, picker) {
  const parent = scope(!directory || directory === '.' ? homedir() : directory, configs, true);
  const before = await inspect(parent, check);
  if (!before.isDirectory()) deny(400, '请选择共享主机目录。');
  const entries = [];
  let hidden = 0;
  for await (const item of await opendir(parent)) {
    check();
    const file = path.join(parent, item.name);
    try {
      scope(file, configs, true);
      const info = await stat(file);
      if (!ordinary(info)) { hidden++; continue; }
      const directory = info.isDirectory();
      if (picker === 'directory' && !directory) continue;
      entries.push(picker ? { name: item.name, path: file, directory } : {
        name: item.name, path: file, kind: directory ? 'directory' : 'file',
        size: Number(info.size), modified: Number(info.mtimeMs),
      });
    } catch (error) {
      if (![400, 403].includes(error.status) && !['EPERM', 'EACCES'].includes(error.code)) throw error;
      hidden++;
    }
    if (entries.length > 25000) deny(413, '此目录超过 25,000 项，请输入下级目录。');
  }
  if (!same(before, await inspect(parent, check))) changed();
  entries.sort((a, b) => Number(b.directory ?? b.kind === 'directory') - Number(a.directory ?? a.kind === 'directory')
    || a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
  return { directory: parent, parent: path.dirname(parent), entries, hidden, truncated: false };
}
export { list as browseHostDisk };

// Preflight the entire tree. Never recursively remove files discovered only after confirmation.
async function tree(file, configs, check, rows = [], depth = 0) {
  if (depth > 64 || rows.length >= 25000) deny(413, '目录层级或项目过多，请分批操作。');
  scope(file, configs);
  const info = await inspect(file, check);
  if (info.isDirectory()) {
    for await (const entry of await opendir(file)) {
      await tree(path.join(file, entry.name), configs, check, rows, depth + 1);
    }
  }
  rows.push({ file, info });
  return rows;
}

async function mutate(action, input, configs, check) {
  const parent = scope(input.path, configs, true);
  const before = await inspect(parent, check);
  if (!before.isDirectory()) deny();
  validateName(input.name);
  const file = scope(localChild(parent, input.name), configs);
  const verifyParent = async () => {
    if (!same(before, await inspect(parent, check))) changed();
  };
  if (action === 'mkdir') {
    await verifyParent();
    try { await mkdir(file, { mode: 0o700 }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (input.merge !== true || !(await inspect(file, check)).isDirectory()) throw conflict();
    }
    return file;
  }
  if (input.confirmed !== true) deny(400, '请核对共享主机上的操作范围。');
  const items = await tree(file, configs, check);
  if (action === 'rename') {
    validateName(input.newName);
    const destination = scope(localChild(parent, input.newName), configs);
    await verifyParent();
    if (!same(items.at(-1).info, await inspect(file, check))) changed();
    if (await stat(destination)) throw conflict();
    check();
    await rename(file, destination);
  } else if (action === 'remove') {
    for (const item of items) {
      await verifyParent();
      if (!same(item.info, await inspect(item.file, check))) changed();
      if (item.info.isDirectory()) await rmdir(item.file);
      else await unlink(item.file);
    }
  } else deny(404, '未知文件操作。');
  return true;
}

async function transfer(action, input, configs, check, signal, request) {
  const parent = scope(input.localDirectory, configs, true);
  const before = await inspect(parent, check);
  if (!before.isDirectory()) deny();
  validateName(input.localName);
  const file = scope(localChild(parent, input.localName), configs);
  if (typeof input.transferId !== 'string' || !input.transferId || input.transferId.length > 128) deny(400, '传输编号无效。');
  const payload = { id: input.id, path: input.path, transferId: input.transferId, overwrite: input.overwrite === true };
  const properties = { signal, sharedSource: true };

  if (action === 'upload') {
    validateName(input.name);
    const source = await inspect(file, check);
    if (!source.isFile()) deny(400, '请选择普通文件。');
    if (source.size > webTransferLimit) tooLarge();
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const info = await handle.stat({ bigint: true });
      if (!same(info, source) || !same(info, await inspect(file, check)) || !ordinary(info) || info.size !== source.size) changed();
      const stream = handle.createReadStream({ autoClose: false });
      const reader = Readable.from((async function* () {
        let bytes = 0;
        for await (const chunk of stream) {
          check();
          bytes += chunk.length;
          if (bytes > webTransferLimit) tooLarge();
          yield chunk;
        }
        const latest = await inspect(file, check);
        if (!same(info, latest) || info.mtimeNs !== latest.mtimeNs || latest.size !== BigInt(bytes)) changed();
      })());
      try {
        return await request('file-upload', payload, { ...properties, input: reader, name: input.name });
      } finally {
        reader.destroy();
        stream.destroy();
      }
    } finally { await handle.close(); }
  }

  const target = await stat(file);
  if (target) {
    if (!(await inspect(file, check)).isFile()) deny(400, '目标不是普通文件。');
    if (!payload.overwrite) throw conflict();
  }
  const temporary = path.join(parent, '.devkit-' + randomUUID() + '.part');
  if (!same(before, await inspect(parent, check))) changed();
  const output = await open(temporary, 'wx', 0o600);
  let complete = false;
  try {
    const result = await request('file-download', payload, {
      ...properties,
      async download(_name, stream, transferSignal, progress) {
        let bytes = 0;
        const stopped = AbortSignal.any([signal, transferSignal].filter(Boolean));
        await pipeline(stream || Readable.from([]), async source => {
          for await (const chunk of source) {
            check();
            bytes += chunk.length;
            if (bytes > webTransferLimit) tooLarge();
            await output.writeFile(chunk, { signal: stopped });
            progress?.(bytes);
          }
        }, { signal: stopped });
        if (Number.isSafeInteger(input.size) && input.size !== bytes) changed();
        await output.sync();
        complete = true;
      },
    });
    // A driver can fail after draining the stream (e.g. FTP final reply).
    // Commit only after both the local flush and remote completion.
    const written = await output.stat({ bigint: true });
    await output.close();
    if (!complete || !same(before, await inspect(parent, check)) || !same(written, await inspect(temporary, check))) changed();
    if (target) {
      const latest = await inspect(file, check);
      if (!same(target, latest) || latest.ctimeNs !== target.ctimeNs) changed();
      await rename(temporary, file);
    } else {
      try {
        await link(temporary, file).catch(error => {
          if (!['ENOTSUP', 'EOPNOTSUPP', 'EPERM'].includes(error.code)) throw error;
          check();
          return copyFile(temporary, file, constants.COPYFILE_EXCL);
        });
      }
      catch (error) { if (error.code === 'EEXIST') throw conflict(); throw error; }
    }
    return result;
  } finally {
    await output.close().catch(() => {});
    await unlink(temporary).catch(() => {});
  }
}

async function manage(action, input, shares, configs, check) {
  if (!shares) deny(503, '本机文件共享暂不可用。');
  if (action === 'get') return shares.get(false);
  if (action === 'browse') {
    if (!['directory', 'file'].includes(input.kind)) deny(400, '请选择文件或目录。');
    return list(input.path, configs, check, input.kind);
  }
  if (action !== 'preview' && input.confirmed !== true) deny(400, '请核对共享范围及访问权限。');
  if (action === 'save' && !Array.isArray(input.reviewedRoots)) deny(400, '请先核对共享范围。');
  if (action === 'toggle' && typeof input.enabled !== 'boolean') deny(400, '请选择启动或停止共享。');
  const selected = action === 'toggle' && input.enabled ? shares.get(false).shares.find(item => item.id === input.id) : undefined;
  const paths = selected?.roots.map(root => root.path) || input.value?.paths;
  if (action === 'save' || action === 'preview' || selected) {
    if (!Array.isArray(paths) || !paths.length || paths.length > 32) deny(400, '请选择 1 到 32 个文件或文件夹。');
    for (const file of paths) await tree(file, configs, check);
  }
  check();
  return shares.request(action, input, check);
}

export function diskOperation(section, operation) {
  return section === 'file-shares' && /^manage-(get|browse|preview|save|toggle|remove)$/.test(operation) ||
    section === 'lan-hosts' && /^host-(list|mkdir|rename|remove|upload|download)$/.test(operation);
}

export async function hostDisk({ section, operation, remoteAdmin, services, signal, ensureCurrentSession, directory,
  read, shares, request, audit }) {
  const check = () => {
    signal.throwIfAborted();
    ensureCurrentSession();
  };
  if (!diskOperation(section, operation)) deny(404, '接口不存在。');
  const action = operation.slice(operation.indexOf('-') + 1);
  const fileShares = section === 'file-shares';
  const exclusive = !['get', 'list', 'browse'].includes(action);
  let lock;
  try {
    check();
    if (remoteAdmin !== true || services[section]?.enabled !== true ||
        (!fileShares && (services[section].terminal !== true || services[section].files !== true)))
      deny(403, '需要完整远程管理及对应栏目权限。');
    const input = await read();
    if (!input || typeof input !== 'object' || Array.isArray(input)) deny(400, '文件请求无效。');
    check();
    if (!fileShares) {
      const status = await request('file-status', { id: input.id, requireFileWorkbench: true });
      if (status.closed) deny(410, '文件会话已断开，请重新连接。');
    }
    const configs = await realpath(directory);
    check();
    if (exclusive) {
      if (inUse.has(configs)) deny(423, '共享主机正在处理文件操作，请稍后重试。');
      inUse.add(configs);
      lock = configs;
    }
    let result;
    if (fileShares) result = await manage(action, input, shares(), configs, check);
    else if (action === 'list') result = await list(input.path, configs, check);
    else if (action === 'upload' || action === 'download') result = await transfer(action, input, configs, check, signal, request);
    else result = await mutate(action, input, configs, check);
    check();
    audit('ok');
    return result;
  } catch (error) {
    audit([401, 403, 404].includes(error.status) ? 'denied' : 'failed');
    if (error.code === 'ENOSPC') deny(507, '共享主机磁盘空间不足。');
    if (['EPERM', 'EACCES', 'EROFS'].includes(error.code)) deny(403, '没有访问共享主机目录的权限。');
    throw error;
  } finally {
    if (lock) inUse.delete(lock);
  }
}
