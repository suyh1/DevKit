import { constants } from 'node:fs';
import { copyFile, link, lstat, open, opendir, realpath, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { localFileTimestamp } from '../shared/file-timestamp.mjs';
import { checkProgram } from './backend-launch.mjs';

export const replacementActions = ['replace-begin', 'replace-chunk', 'replace-finish', 'replace-cancel', 'replace-backups', 'replace-restore',
  'replace-stage', 'replace-verify', 'replace-result', 'replace-start'];
const chunkLimit = 2 * 1024 * 1024;
function isBackup(target, name) {
  const prefix = path.basename(target) + '.';
  return typeof name === 'string' && name.startsWith(prefix) &&
    /^(?:\d{14}|\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)\.[a-f0-9]{8}\.bak$/.test(name.slice(prefix.length)) &&
    path.basename(name) === name && !/[\r\n]/.test(name);
}

async function listBackups(target) {
  const directory = path.dirname(target);
  const backups = [];
  for await (const entry of await opendir(directory)) {
    if (!entry.isFile() || !isBackup(target, entry.name)) continue;
    const info = await entryInfo(path.join(directory, entry.name));
    if (info?.isFile()) backups.push({ name: entry.name, modified: info.mtimeMs });
  }
  return backups.sort((a, b) => b.modified - a.modified || b.name.localeCompare(a.name)).map(item => item.name);
}

async function entryInfo(target) {
  try { return await lstat(target); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function openBackup(target, name) {
  if (!isBackup(target, name)) throw new Error('请选择当前服务的备份。');
  const filename = path.join(path.dirname(target), name);
  const info = await entryInfo(filename);
  if (!info) throw new Error('所选备份已不存在，请重新选择。');
  if (!info.isFile() || !info.size || await realpath(filename) !== filename) throw new Error('备份不是可恢复的普通文件。');
  const file = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  try {
    const source = await file.stat();
    if (!source.isFile() || source.ino !== info.ino || source.dev !== info.dev) throw new Error('备份已变化，请重新选择。');
    return { file, source };
  } catch (error) { await file.close(); throw error; }
}

function sameFile(left, right) {
  return !!left?.isFile() && !!right && ['dev', 'ino', 'size', 'ctimeMs'].every(key => left[key] === right[key]);
}

async function verifyFormat(item, upload) {
  if (item.kind === 'program') {
    const [check] = await checkProgram(upload.temp);
    if (!check.ok) throw new Error(check.text);
  } else if (item.kind !== 'script') {
    // Verify a nonempty ZIP directory without loading the JAR into memory.
    // A launcher script may precede the archive in an executable JAR.
    const file = await open(upload.temp, 'r');
    try {
      const tail = Buffer.alloc(Math.min(upload.bytes, 65557));
      await file.read(tail, 0, tail.length, upload.bytes - tail.length);
      const end = tail.lastIndexOf(Buffer.from([80, 75, 5, 6]));
      const invalid = () => new Error('文件不是完整的 JAR 压缩包，请重新选择。');
      if (end < 0 || end + 22 > tail.length || !tail.readUInt16LE(end + 10) ||
          end + 22 + tail.readUInt16LE(end + 20) !== tail.length) throw invalid();
      const size = tail.readUInt32LE(end + 12);
      const zip64 = end >= 20 && tail.readUInt32LE(end - 20) === 0x07064b50;
      // Standard ZIP central directory immediately precedes the end record.
      // ZIP64 uses its own 64-bit sizes and additional trailer records.
      if (!zip64) {
        const start = upload.bytes - tail.length + end - size;
        if (size < 46 || start < 30 || start < tail.readUInt32LE(end + 16)) throw invalid();
        const header = Buffer.alloc(4);
        await file.read(header, 0, header.length, start);
        if (header.readUInt32LE(0) !== 0x02014b50) throw invalid();
      }
    } finally { await file.close(); }
  }
}

// The manager serializes all calls, including expiry and service commands.
export function createReplacements({ enqueue, stop, status, start, targetFor }) {
  const active = new Map();
  const receipts = new Map();

  function forget(id) {
    clearTimeout(receipts.get(id)?.timer);
    receipts.delete(id);
  }
  async function discard(upload) {
    clearTimeout(upload.timer);
    active.delete(upload.id);
    try { await upload.file.close(); }
    finally { await unlink(upload.temp).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  }
  function touch(upload) {
    clearTimeout(upload.timer);
    const timer = setTimeout(() => {
      void enqueue(async () => {
        if (active.get(upload.id) === upload && upload.timer === timer) await discard(upload);
      }).catch(() => {});
    }, 15 * 60_000);
    upload.timer = timer.unref();
  }
  function requireStopped(current) {
    if (!['stopped', 'exited'].includes(current.state) || current.supervision?.active)
      throw new Error('尚未确认服务及守护已停止。' + current.detail);
  }
  async function checkOriginal(upload) {
    const info = await entryInfo(upload.target);
    if (!info && !upload.original && await realpath(path.dirname(upload.target)) === path.dirname(upload.target)) return null;
    if (!info?.isFile() || !upload.original || await realpath(upload.target) !== upload.target ||
        ['dev', 'ino', 'size', 'ctimeMs'].some(key => info[key] !== upload.original[key]))
      throw new Error('上传期间原文件已变化，请重新核对。');
    return info;
  }
  async function begin(item, expectedPath, session, allowMissing = false, staged = false) {
    const id = item.id;
    if (active.has(id)) throw new Error('此服务正在替换文件。');
    const target = targetFor(item);
    if (target !== expectedPath || await realpath(path.dirname(target)) !== path.dirname(target)) throw new Error('服务入口路径已变化，请刷新后重试。');
    const original = await entryInfo(target);
    if (original ? !original.isFile() : !allowMissing) throw new Error('服务入口必须是普通文件。');
    const token = randomUUID();
    const temp = path.join(path.dirname(target), '.devkit-upload-' + token + (staged && process.platform === 'win32' && item.kind === 'program' ? '.exe' : '.tmp'));
    const file = await open(temp, 'wx', 0o600);
    const upload = { id, session, token, target, original, file, temp, bytes: 0, staged };
    active.set(id, upload);
    try {
      if (staged) {
        upload.prior = await status(item);
        if (upload.prior.state !== 'running') requireStopped(upload.prior);
      } else requireStopped((await stop(item, false)).status);
      forget(id);
      touch(upload);
      return upload;
    } catch (error) { await discard(upload); throw error; }
  }
  async function verifyTarget(item, upload) {
    if (targetFor(item) !== upload.target) throw new Error('服务入口已变化，请重新核对。');
    await checkOriginal(upload);
    if (upload.source && !sameFile(await entryInfo(upload.source.path), upload.source.info))
      throw new Error('所选备份已变化，请重新核对。');
    if (upload.verified && !sameFile(await entryInfo(upload.temp), upload.verified))
      throw new Error('待替换文件已变化，请重新上传。');
    const current = await status(item);
    if (['state', 'pid', 'startedAt', 'businessPid'].some(key => current[key] !== upload.prior[key]) ||
        current.supervision?.pid !== upload.prior.supervision?.pid || current.supervision?.active !== upload.prior.supervision?.active)
      throw new Error('运行状态或进程身份已变化，请重新核对。');
  }
  async function verify(item, upload) {
    if (!upload.staged || !upload.bytes || upload.bytes !== upload.size || upload.verified)
      throw new Error('上传文件不完整或已核对，请重新选择。');
    await verifyTarget(item, upload);
    await prepareFile(upload, upload.original ?? upload.source?.info);
    const info = await entryInfo(upload.temp);
    if (!info?.isFile() || info.size !== upload.size) throw new Error('待替换文件不完整。');
    await verifyFormat(item, upload);
    upload.verified = info;
    return { size: info.size, running: upload.prior.state === 'running', missing: !upload.original };
  }
  async function receipt(item, value, session) {
    const saved = receipts.get(item.id);
    if (!saved || saved.token !== value.token || saved.session !== session || Date.now() - saved.at > 15 * 60_000)
      throw new Error('未找到本次操作的回执。请核对主机上的文件和服务状态，切勿重复替换。');
    const current = await status(item);
    const unchanged = saved.target === targetFor(item) && sameFile(await entryInfo(saved.target), saved.file);
    const canStart = unchanged && !active.has(item.id) && ['stopped', 'exited'].includes(current.state) &&
      !current.supervision?.active && (saved.result.installed || saved.wasRunning);
    return { ...saved.result, state: current.state, canStart, unchanged };
  }
  async function request(action, item, value, session) {
    if (action === 'replace-result') return receipt(item, value, session);
    if (action === 'replace-start') {
      const result = await receipt(item, value, session);
      if (!result.canStart) throw new Error('无法确认文件版本或服务已在运行，请重新核对。');
      const saved = receipts.get(item.id);
      await start(item);
      Object.assign(saved.result, { started: true, startError: undefined, ok: !saved.result.failure });
      return receipt(item, value, session);
    }
    if (action === 'replace-stage') {
      if (value.name !== undefined) return restore(item, value, session, true);
      if (!Number.isSafeInteger(value.size) || value.size <= 0 || typeof value.filename !== 'string' ||
          ((!item.kind || item.kind === 'jar') && !/\.jar$/i.test(value.filename)) ||
          (item.kind === 'script' && path.extname(value.filename).toLowerCase() !== path.extname(item.script).toLowerCase()))
        throw new Error('请选择非空且与服务入口格式一致的文件。');
      const upload = await begin(item, value.expectedPath, session, false, true);
      upload.size = value.size;
      return { token: upload.token };
    }
    if (action === 'replace-backups') return listBackups(targetFor(item));
    if (action === 'replace-restore') return restore(item, value, session);
    if (action === 'replace-begin') {
      const { token } = await begin(item, value.expectedPath, session);
      return { token };
    }
    const upload = active.get(item.id);
    if (!upload || upload.token !== value.token || upload.session !== session) throw new Error('文件替换会话已失效，请重新操作。');
    touch(upload);
    if (action === 'replace-cancel') { await discard(upload); return {}; }
    if (action === 'replace-verify') {
      try { return await verify(item, upload); }
      catch (error) { await discard(upload); throw error; }
    }
    if (action === 'replace-chunk') {
      if (upload.verified || value.offset !== upload.bytes || typeof value.data !== 'string' || value.data.length > 4 * Math.ceil(chunkLimit / 3))
        throw new Error('上传位置或分块大小无效。');
      const bytes = Buffer.from(value.data, 'base64');
      if (upload.staged && upload.bytes + bytes.length > upload.size) throw new Error('上传数据超过所选文件大小。');
      if (!bytes.length || bytes.length > chunkLimit || bytes.toString('base64') !== value.data) throw new Error('上传数据无效。');
      try { await upload.file.writeFile(bytes); }
      catch (error) { await discard(upload); throw error; }
      upload.bytes += bytes.length;
      return { bytes: upload.bytes };
    }
    if (!upload.staged) return finish(item, upload, value);
    if (!upload.verified || value.backup !== true || typeof value.start !== 'boolean' || value.size !== upload.bytes)
      throw new Error('请先完成文件核对并确认自动备份。');
    const saved = { token: upload.token, session, target: upload.target, wasRunning: upload.prior.state === 'running',
      at: Date.now(), file: upload.original, result: { installed: false, started: false, backup: '' } };
    saved.timer = setTimeout(() => receipts.delete(item.id), 15 * 60_000).unref();
    receipts.set(item.id, saved);
    try {
      const result = await finish(item, upload, value, undefined, saved);
      Object.assign(saved.result, result);
    } catch (error) {
      Object.assign(saved.result, { ok: false, failure: error.message });
    }
    return receipt(item, value, session);
  }
  async function restore(item, value, session, staged = false) {
    const target = targetFor(item);
    if (value.expectedPath !== target || (!staged && (typeof value.backup !== 'boolean' || typeof value.start !== 'boolean')))
      throw new Error('服务入口或恢复选项已变化，请重新核对。');
    const { file, source } = await openBackup(target, value.name);
    try {
      const upload = await begin(item, target, session, true, staged);
      try {
        const buffer = Buffer.allocUnsafe(Math.min(source.size, chunkLimit));
        while (upload.bytes < source.size) {
          const { bytesRead } = await file.read(buffer);
          if (!bytesRead) break;
          await upload.file.writeFile(buffer.subarray(0, bytesRead));
          upload.bytes += bytesRead;
        }
        if (upload.bytes !== source.size || (await file.stat()).ctimeMs !== source.ctimeMs)
          throw new Error('恢复期间备份文件已变化，请重新选择。');
        if (staged) {
          upload.source = { path: path.join(path.dirname(target), value.name), info: source };
          upload.size = source.size;
          return { token: upload.token };
        }
      } catch (error) { await discard(upload); throw error; }
      return await finish(item, upload, { ...value, size: source.size }, source);
    } finally { await file.close(); }
  }
  async function prepareFile(upload, owner) {
    if (process.platform !== 'win32') {
      const created = await upload.file.stat();
      if (owner.uid !== created.uid || owner.gid !== created.gid) await upload.file.chown(owner.uid, owner.gid);
      await upload.file.chmod(owner.mode & 0o777);
    }
    await upload.file.sync();
    await upload.file.close();
  }
  async function finish(item, upload, value, source, saved) {
    let backup = '';
    let backupInfo;
    try {
      if (!upload.bytes || upload.bytes !== value.size || typeof value.backup !== 'boolean' || typeof value.start !== 'boolean')
        throw new Error('上传文件不完整或替换选项无效。');
      if (upload.staged) await verifyTarget(item, upload);
      else requireStopped(await status(item));
      const target = targetFor(item);
      if (target !== upload.target) throw new Error('服务入口路径已变化，请刷新后重试。');
      const info = await checkOriginal(upload);
      if (!upload.staged) await prepareFile(upload, info ?? source);
      if (value.backup && info) {
        backup = target + '.' + localFileTimestamp(new Date(), value.timeZone) + '.' + randomUUID().slice(0, 8) + '.bak';
        await copyFile(target, backup, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
        if (saved) {
          backupInfo = await entryInfo(backup);
          if (!backupInfo?.isFile() || backupInfo.size !== info.size) throw new Error('未能核实备份，请检查原目录。');
          saved.result.backup = backup;
        }
      }
      if (upload.staged) {
        await verifyTarget(item, upload);
        if (saved.wasRunning) requireStopped((await stop(item, false)).status);
        else requireStopped(await status(item));
        if (!sameFile(await entryInfo(upload.temp), upload.verified)) throw new Error('待替换文件已变化。');
        if (backup && !sameFile(await entryInfo(backup), backupInfo)) {
          saved.result.backup = '';
          throw new Error('刚创建的备份已变化，未替换原文件。');
        }
      }
      await checkOriginal(upload);
      if (info) await rename(upload.temp, target);
      else await link(upload.temp, target);
      if (saved) saved.result.installed = true;
    } finally { await discard(upload); }
    if (saved) {
      const installed = await entryInfo(upload.target);
      if (!installed?.isFile() || ['dev', 'ino', 'size', 'mtimeMs'].some(key => installed[key] !== upload.verified[key]))
        throw new Error('替换后的文件已变化，请检查主机文件。');
      saved.file = installed;
    }
    if (value.start) {
      try { await start(item); }
      catch (error) { return { ok: false, backup, started: false, startError: error.message }; }
    }
    return { backup, started: value.start };
  }
  return {
    request, busy: id => active.has(id),
    async release(session) {
      for (const upload of active.values()) if (upload.session === session) await discard(upload);
      for (const [id, saved] of receipts) if (saved.session === session) forget(id);
    },
    async close() {
      for (const upload of active.values()) await discard(upload);
      for (const id of receipts.keys()) forget(id);
    },
  };
}
