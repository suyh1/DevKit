import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { sshCall } from './ssh-exec.mjs';
import { childName } from './sftp-local.mjs';

// A preview belongs to its live terminal object. Never trust paths or stats sent back by the renderer.
const sessions = new WeakMap();
const fold = (name) => name.normalize('NFC').toUpperCase();
const localIdentity = (s) => [s.dev, s.ino, s.birthtimeMs].join(':');
const localVersion = (s) => [localIdentity(s), s.size, s.mtimeMs, s.ctimeMs].join(':');
const remoteVersion = (s) => s && [s.size, s.mtime, s.mode, s.uid, s.gid].join(':');
const stale = () => {
  throw Error('预演后目录或文件已变化，本项已停止。请重新预演并确认。');
};
const expired = () => {
  throw Error('预演已过期或会话已更换，请重新预演。');
};
const maxEntries = 10000;
function capacity(n) {
  if (n > maxEntries) throw Error('两侧合计超过 10000 个目录项，请进入子目录后预演。');
}
async function localDirectory(dir) {
  const info = await lstat(dir);
  if (!info.isDirectory() || (await realpath(dir)) !== dir) stale();
  return localIdentity(info);
}
async function remoteDirectory(channel, dir) {
  if (!(await sshCall(channel, 'lstat', dir)).isDirectory() || (await sshCall(channel, 'realpath', dir)) !== dir)
    stale();
}
const remoteListing = async (channel, dir) =>
  (await sshCall(channel, 'readdir', dir)).filter((x) => !['.', '..'].includes(x.filename));
function validateName(name, windows) {
  childName(name, windows);
  if (Buffer.byteLength(name) > 255 || name.includes('\ufffd')) throw Error('文件名过长或编码无法识别。');
}
function usable(size, modified) {
  return Number.isSafeInteger(size) && size >= 0 && Number.isFinite(modified);
}

export async function previewSftp(session, channel, value, remoteRoot, windows, signal) {
  const root = value.localDirectory;
  if (!session || typeof root !== 'string' || !path.isAbsolute(root) || !path.posix.isAbsolute(remoteRoot))
    throw Error('请选择本机目录与远程目录。');
  // On retry inspect only the failed item's ancestor chain and direct siblings.
  const only = value.only === undefined ? undefined : String(value.only).split('/');
  if (only) for (const name of only) validateName(name, windows);
  const rows = [],
    items = new Map(),
    remoteDirs = new Set(),
    localDirs = new Map();
  let seen = 0,
    pathBytes = 0;
  function add(row) {
    pathBytes += Buffer.byteLength(row.relative);
    if (pathBytes > 2 * 1024 * 1024) throw Error('路径清单超过 2 MiB，请缩小预演范围。');
    rows.push(row);
  }
  async function visit(parts, hasLocal, hasRemote) {
    signal.throwIfAborted();
    if (parts.length > 32) throw Error('目录层级超过 32 层，请进入子目录后预演。');
    const from = path.join(root, ...parts),
      to = path.posix.join(remoteRoot, ...parts);
    if (hasLocal) localDirs.set(from, await localDirectory(from));
    if (hasRemote) {
      await remoteDirectory(channel, to);
      remoteDirs.add(to);
    }
    const local = hasLocal ? await readdir(from) : [];
    const remote = hasRemote ? await remoteListing(channel, to) : [];
    seen += local.length + remote.length;
    capacity(seen);
    const groups = new Map();
    function group(name) {
      const key = fold(name);
      if (!groups.has(key)) groups.set(key, { local: [], remote: [] });
      return groups.get(key);
    }
    for (const name of local) group(name).local.push(name);
    for (const item of remote) group(item.filename).remote.push(item.filename);
    const wanted = only?.[parts.length];
    for (const [key, pair] of groups) {
      signal.throwIfAborted();
      if (wanted !== undefined && key !== fold(wanted)) continue;
      const names = [...new Set([...pair.local, ...pair.remote])];
      if (
        names.length !== 1 ||
        pair.local.length > 1 ||
        pair.remote.length > 1 ||
        (wanted !== undefined && names[0] !== wanted)
      ) {
        for (const name of names)
          add({ relative: [...parts, name].join('/'), status: 'conflict', reason: '名称重复或大小写、字符规范冲突' });
        continue;
      }
      const name = names[0],
        relative = [...parts, name].join('/');
      const file = path.join(from, name),
        destination = path.posix.join(to, name);
      try {
        validateName(name, windows || process.platform === 'win32');
        if (file.length > 4096 || destination.length > 4096) throw Error('路径过长。');
      } catch (e) {
        add({ relative, status: 'conflict', reason: e.message });
        continue;
      }
      const a = pair.local.length ? await lstat(file) : null;
      const b = pair.remote.length ? await sshCall(channel, 'lstat', destination) : null;
      if ((a && !a.isFile() && !a.isDirectory()) || (b && !b.isFile() && !b.isDirectory())) {
        add({ relative, status: 'conflict', reason: '链接或特殊文件，不跟随' });
        continue;
      }
      if (a && b && a.isDirectory() !== b.isDirectory()) {
        add({ relative, status: 'conflict', reason: '文件和目录同名' });
        continue;
      }
      if (a?.isDirectory() || b?.isDirectory()) {
        if (only && parts.length === only.length - 1)
          add({ relative, status: 'conflict', reason: '已变为目录，请重新选择目录' });
        else await visit([...parts, name], !!a, !!b);
        continue;
      }
      if (only && parts.length !== only.length - 1) {
        add({ relative, status: 'conflict', reason: '上级目录已变为文件' });
        continue;
      }
      if ((a && !usable(a.size, a.mtimeMs)) || (b && !usable(b.size, b.mtime))) {
        add({ relative, status: 'conflict', reason: '大小或修改时间未知' });
        continue;
      }
      const status = !a
        ? 'target'
        : !b
          ? 'new'
          : a.size !== b.size || Math.floor(a.mtimeMs / 1000) !== b.mtime
            ? 'changed'
            : 'similar';
      const row = {
        relative,
        status,
        size: a?.size,
        modified: a?.mtimeMs,
        targetSize: b?.size,
        targetModified: b ? b.mtime * 1000 : undefined,
      };
      if (a) {
        const id = randomUUID();
        items.set(id, { parts, from, to, file, name, local: localVersion(a), remote: remoteVersion(b) });
        Object.assign(row, { id, from, to, file, name });
      }
      add(row);
    }
  }
  await visit([], true, true);
  signal.throwIfAborted();
  const plans = sessions.get(session) ?? new Map();
  sessions.set(session, plans);
  const plan = randomUUID(),
    expires = Date.now() + 30 * 60 * 1000;
  for (const [key, p] of plans) if (p.expires < Date.now()) plans.delete(key);
  if (plans.size >= 8) plans.delete(plans.keys().next().value);
  plans.set(plan, { items, root, remoteRoot, localDirs, remoteDirs, expires });
  return { plan, expires, rows };
}

function verifyName(names, name, expected) {
  capacity(names.length);
  const key = fold(name);
  const matches = names.filter((n) => fold(n) === key);
  if (expected ? matches.length !== 1 || matches[0] !== name : matches.length !== 0) stale();
}

// Revalidate on each queue attempt, and again before installing the temporary upload.
export async function checkPreviewUpload(session, channel, value, localFile, target, signal) {
  const { plan, item } = value.preview;
  const p = sessions.get(session)?.get(plan);
  const entry = p?.items.get(item);
  if (!entry || p.expires < Date.now()) expired();
  if (localFile !== entry.file || target !== entry.to || value.name !== entry.name) stale();
  const { name, parts } = entry;
  async function check(create) {
    signal.throwIfAborted();
    let local = p.root,
      remote = p.remoteRoot;
    if ((await localDirectory(local)) !== p.localDirs.get(local)) stale();
    for (const part of [...parts, name]) {
      verifyName(await readdir(local), part, true);
      const child = path.join(local, part);
      if (child === localFile) break;
      local = child;
      if ((await localDirectory(child)) !== p.localDirs.get(child)) stale();
    }
    const info = await lstat(localFile);
    if (!info.isFile() || localVersion(info) !== entry.local) stale();
    await remoteDirectory(channel, remote);
    for (const part of parts) {
      const child = path.posix.join(remote, part);
      const exists = p.remoteDirs.has(child);
      verifyName(
        (await remoteListing(channel, remote)).map((x) => x.filename),
        part,
        exists,
      );
      if (!exists) {
        if (!create) stale();
        signal.throwIfAborted();
        await sshCall(channel, 'mkdir', child);
        p.remoteDirs.add(child);
      }
      await remoteDirectory(channel, child);
      remote = child;
    }
    verifyName(
      (await remoteListing(channel, remote)).map((x) => x.filename),
      name,
      !!entry.remote,
    );
    if (entry.remote) {
      const now = await sshCall(channel, 'lstat', path.posix.join(remote, name));
      if (!now.isFile() || remoteVersion(now) !== entry.remote) stale();
    }
    signal.throwIfAborted();
  }
  await check(true);
  return {
    exists: !!entry.remote,
    async stream() {
      const file = await open(
        localFile,
        constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK),
      );
      try {
        const info = await file.stat();
        if (!info.isFile() || localVersion(info) !== entry.local) stale();
        return file.createReadStream();
      } catch (e) {
        await file.close();
        throw e;
      }
    },
    verify: () => check(false),
  };
}
