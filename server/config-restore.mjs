import path from 'node:path';
import { openArchive } from './config-encryption.mjs';
import { lstat, mkdir, mkdtemp, open, readFile, readdir, rename, rm, rmdir, statfs, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { acquireProjectLock } from './project-lock.mjs';

import { atomicFile } from './atomic-file.mjs';
import { verifyMonitorRestore } from './monitor-history.mjs';
import { verifyProjectRestore } from './project-store.mjs';
import { verifyTransferRestore } from './transfer-index.mjs';
import { localMedia, mediaIndex, moveMedia, protectedMedia } from './config-plugin-media.mjs';
import {
  configArchiveEntryLimit, configRestoreDirectory, inventoryFields, inventoryLimit, inventoryName,
  historyWarning, inventoryWarning, nestedPluginDirectory, parseInventory,
} from './config-archive.mjs';
export { readRestoredPlugins } from './config-archive.mjs';

function locations(directory) {
  const target = path.resolve(directory);
  if (target === path.dirname(target)) throw new Error('配置目录不能是磁盘根目录。');
  const name = path.basename(target);
  const area = path.join(target, configRestoreDirectory);
  return { target, area, name, pending: path.join(area, 'pending'), lock: path.join(area, 'queue') };
}

async function directoryExists(directory) {
  const info = await lstat(directory).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (info && !info.isDirectory()) throw new Error('预期为目录：' + directory);
  return !!info;
}

function memberParts(name, directory) {
  const parts = name.replace(/\/$/, '').split('/');
  if (parts.shift() !== 'configs' || (!parts.length && !directory) ||
      [configRestoreDirectory, '.lock'].includes(parts[0]?.toLowerCase()) ||
      parts.some(part => !part || part === '.' || part === '..' || /[\\\x00-\x1f]/.test(part))) {
    throw new Error('选择的 ZIP 不是 DevKit 配置备份，或包含无效的文件路径。');
  }
  if (process.platform === 'win32' && parts.some(part =>
    /[:*?"<>|. ]$|[:*?"<>|]/.test(part) || /^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³])(?:\.|$)/i.test(part))) {
    throw new Error('备份中的文件名无法在 Windows 使用：' + name);
  }
  return parts;
}

async function extractInventory(entry) {
  if (entry.uncompressedSize > inventoryLimit) return { pluginWarning: historyWarning };
  try {
    const bytes = Buffer.alloc(entry.uncompressedSize);
    let offset = 0;
    await entry.getData(new WritableStream({
      write(chunk) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      },
    }), { checkCrc32: true });
    if (offset === bytes.length) return parseInventory(bytes);
  } catch { /* The inventory is optional. Other entries still undergo full verification. */ }
  return { pluginWarning: inventoryWarning };
}

async function extract(source, destination, parent, protection) {
  const zip = await import('@zip.js/zip.js');
  const { BlobReader, ZipReader } = zip;
  const reader = new ZipReader(new BlobReader(source), { strictness: 'strict', useWebWorkers: false });
  const entries = [], names = new Set(), files = new Set();
  const disk = await statfs(parent, { bigint: true });
  let size = 0n, fileCount = 0, entryCount = 0, inventory;
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      if (++entryCount > configArchiveEntryLimit) throw new Error('配置备份中的文件和目录过多。');
      const parts = memberParts(entry.filename, entry.directory);
      const mode = (entry.unixMode ?? 0) & 0o170000;
      const unsupported = entry.encrypted || (mode && mode !== (entry.directory ? 0o040000 : 0o100000)) ||
        !Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize < 0;
      if (parts[0]?.toLowerCase() === inventoryName) {
        inventory = inventory || unsupported || entry.directory || parts.length !== 1
          ? { pluginWarning: inventoryWarning } : await extractInventory(entry);
        continue;
      }
      if (unsupported) {
        throw new Error('配置备份包含加密条目或不支持的文件类型。');
      }
      const normalized = parts.join('/').normalize('NFC');
      const key = process.platform === 'linux' ? normalized : normalized.toLowerCase();
      if (names.has(key)) throw new Error('配置备份中存在重名文件或目录：' + entry.filename);
      names.add(key);
      if (!entry.directory) files.add(key);
      entries.push({ entry, parts, key });
    }
    if (!files.size || !names.has('')) throw new Error('请选择 DevKit 导出的 configs ZIP 备份。');
    const { media } = mediaIndex(files);
    const protectedPath = protectedMedia(protection.paths);
    const offlineConflicts = [], included = [];
    for (const { entry, parts, key } of entries) {
      const segments = key.split('/');
      if (segments.some((_, index) => index > 0 && files.has(segments.slice(0, index).join('/')))) {
        throw new Error('配置备份中的文件与目录同名：' + entry.filename);
      }
      if (protectedPath(key, entry.directory) || (!entry.directory && media(key))) {
        if (!entry.directory) offlineConflicts.push(parts.join('/'));
        continue;
      }
      if (!entry.directory) {
        size += BigInt(entry.uncompressedSize);
        fileCount++;
      }
      included.push({entry,parts});
    }
    if (!fileCount) throw Error('此备份仅含离线插件或与本机离线库冲突的文件，未替换配置。请另选配置备份。');
    if (size > disk.bavail * disk.bsize) throw new Error('配置目录所在磁盘空间不足，无法解压备份。');
    for (const {entry,parts} of included) {
      const filename = path.join(destination, ...parts);
      if (entry.directory) {
        await mkdir(filename, { recursive: true, mode: 0o700 });
        continue;
      }
      await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
      const handle = await open(filename, 'wx', 0o600);
      try {
        let written = 0;
        await entry.getData(new WritableStream({
          async write(chunk) {
            written += chunk.byteLength;
            if (written > entry.uncompressedSize) throw new Error('配置备份条目的解压大小无效。');
            await handle.writeFile(chunk);
          },
        }), { checkCrc32: true });
        if (written !== entry.uncompressedSize) throw new Error('配置备份条目的解压大小不完整。');
        await handle.sync();
      } finally {
        await handle.close();
      }
    }
    // Restoring a nested library must work even if its parent folder is not
    // in the incoming backup. Include that parent in the resumable root set.
    for (const relative of protection.paths) {
      await mkdir(path.dirname(path.join(destination,relative)), {recursive:true,mode:0o700});
    }
    return { files: fileCount, ...inventory, ...(offlineConflicts.length && {offlineConflicts}) };
  } catch (error) {
    if (!error.code && Object.entries(zip).some(([key, message]) => key.startsWith('ERR_') && typeof message === 'string' && error.message.startsWith(message)))
      throw new Error('无法读取配置备份。请重新下载完整的 DevKit configs ZIP 后重试。');
    throw error;
  } finally {
    await reader.close();
  }
}

function localTimestamp(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export async function prepareConfigRestore(directory, source, plugins, password) {
  const paths = locations(directory);
  await mkdir(paths.target, { recursive: true, mode: 0o700 });
  await directoryExists(paths.target);
  await nestedPluginDirectory(paths.target, plugins, true);
  await mkdir(paths.area, { recursive: true, mode: 0o700 });
  await directoryExists(paths.area);
  if (await directoryExists(paths.pending)) throw new Error('已有配置备份等待恢复，请先取消或继续恢复。');
  const temporary = await mkdtemp(path.join(paths.area, 'stage-'));
  const discard = async () => {
    if (path.dirname(temporary) !== paths.area || !path.basename(temporary).startsWith('stage-')) {
      throw new Error('无法清理无效的恢复暂存目录。');
    }
    await rm(temporary, { recursive: true, force: true });
  };
  try {
    const protection = await localMedia(paths.target, plugins, configRestoreDirectory);
    const { files, ...inventory } = await extract(await openArchive(source, password), path.join(temporary, 'configs'), paths.area, protection);
    if (protection.libraries.length) inventory.offlineLibraries = protection.libraries.map(name=>path.join(paths.target,name));
    await verifyMonitorRestore(path.join(temporary, 'configs'));
    await verifyProjectRestore(path.join(temporary, 'configs'));
    await verifyTransferRestore(path.join(temporary, 'configs'));
    const backupName = `${paths.name}-before-restore-${localTimestamp()}-${randomUUID().slice(0, 8)}`;
    const roots = await readdir(path.join(temporary, 'configs'));
    const metadata = { backupName, filename: path.basename(source), files, roots, preserved:protection.paths, ...inventory };
    await writeFile(path.join(temporary, 'restore.json'), JSON.stringify(metadata), { flag: 'wx', mode: 0o600 });
    return {
      filename: metadata.filename, files, destination: paths.target, backup: path.join(paths.area, backupName), ...inventory,
      async queue() {
        const release = await acquireProjectLock(paths.lock);
        try {
          if (await directoryExists(paths.pending)) throw new Error('已有配置备份等待恢复。');
          await rename(temporary, paths.pending);
          return await readPending(paths);
        } finally {
          await release();
        }
      },
      discard,
    };
  } catch (error) {
    await discard();
    throw error;
  }
}

async function readPending(paths, internal = false) {
  if (!await directoryExists(paths.area)) return undefined;
  if (!await directoryExists(paths.pending)) return undefined;
  await directoryExists(paths.target);
  const data = JSON.parse(await readFile(path.join(paths.pending, 'restore.json'), 'utf8'));
  const suffix = typeof data?.backupName === 'string' && data.backupName.slice(paths.name.length);
  if (!suffix || !data.backupName.startsWith(paths.name) || !/^-before-restore-\d{8}-\d{6}-[a-f0-9]{8}$/.test(suffix) ||
      typeof data.filename !== 'string' || !Number.isSafeInteger(data.files) || data.files < 1) {
    throw new Error('待恢复的配置备份信息无效。');
  }
  const inventory = Object.hasOwn(data, 'pluginInventory') || Object.hasOwn(data, 'pluginWarning')
    ? inventoryFields(data.pluginInventory, data.pluginWarning !== undefined, data.pluginWarning === historyWarning) : {};
  for (const field of ['offlineLibraries','offlineConflicts']) {
    if (Array.isArray(data[field]) && data[field].every(name=>typeof name==='string')) inventory[field]=data[field];
  }
  const preserved = data.preserved ?? [];
  if (!Array.isArray(preserved) || !preserved.every(name => typeof name === 'string' && name &&
    memberParts('configs/'+name,false).join('/') === name)) throw Error('离线库保护路径无效。');
  const roots = internal ? { preserved, ...(Array.isArray(data.roots) && { roots: new Set(data.roots) }) } : {};
  return { filename: data.filename, files: data.files, backup: path.join(paths.area, data.backupName), ...inventory, ...roots };
}

export const pendingConfigRestore = directory => readPending(locations(directory));

export async function scheduleRestoreRestart(relaunch, askRetry) {
  for (;;) {
    try {
      await relaunch();
      return true;
    } catch {
      if (!await askRetry({
        title: '无法自动重新打开 DevKit',
        detail: '当前配置仍在使用。\n待恢复的备份已保留，重试只会再次请求重启。',
        confirm: '重试自动重启', cancel: '保留备份并退出',
      })) return false;
    }
  }
}

export async function cancelConfigRestore(directory, expectedBackup) {
  const paths = locations(directory);
  if (!await readPending(paths)) return;
  const release = await acquireProjectLock(paths.lock);
  try {
    const pending = await readPending(paths);
    if (!pending || (expectedBackup && pending.backup !== expectedBackup)) return;
    if (await directoryExists(pending.backup)) throw new Error('恢复已经开始，请继续恢复。');
    await rm(paths.pending, { recursive: true });
  } finally {
    await release();
  }
}

const activeEntry = name => ![configRestoreDirectory, '.lock'].includes(name.toLowerCase());

async function moveConfigEntries(from, to, include = activeEntry, moved) {
  for (const name of await readdir(from)) {
    if (!include(name)) continue;
    const target = path.join(to, name);
    const existing = await lstat(target).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (existing) throw new Error('恢复位置已有同名内容：' + target);
    await rename(path.join(from, name), target);
    moved?.add(name);
  }
}

async function switchConfigs(paths, pending) {
  const next = path.join(paths.pending, 'configs');
  const installing = path.join(paths.pending, 'installing');
  const returningMedia = path.join(paths.pending, 'returning-media');
  if (!await directoryExists(next)) throw new Error('找不到待恢复的配置文件。');
  const resuming = await directoryExists(installing);
  const installed = new Set();
  const remaining = new Set(await readdir(next));
  if (resuming) {
    if (!await directoryExists(pending.backup)) throw new Error('找不到原配置备份，已停止恢复。');
    for (const name of await readdir(paths.target)) {
      if (activeEntry(name) && pending.roots?.has(name) && !remaining.has(name)) installed.add(name);
    }
  }
  // Keep the root and its lock in place. DEB installs only grant the user
  // write access inside configs. Both directions can resume after a crash.
  try {
    if (pending.roots && (remaining.size + installed.size !== pending.roots.size ||
        [...remaining].some(name => !pending.roots.has(name)))) {
      throw new Error('待恢复的文件清单已变化，请取消本次恢复并重新选择备份。');
    }
    if (pending.roots?.has('monitor')) await verifyMonitorRestore(installed.has('monitor') ? paths.target : next);
    if (pending.roots?.has('collaboration')) await verifyTransferRestore(installed.has('collaboration') ? paths.target : next);
    if (!resuming || pending.roots) await verifyProjectRestore(next, installed, paths.target);
    if (!resuming) {
      await mkdir(pending.backup, { recursive: true, mode: 0o700 });
      await directoryExists(pending.backup);
      await moveConfigEntries(paths.target, pending.backup);
      await mkdir(installing, { mode: 0o700 });
    }
    await moveConfigEntries(next, paths.target, activeEntry, installed);
    if (pending.preserved.length) {
      await mkdir(returningMedia, {recursive:true,mode:0o700});
      await moveMedia(pending.backup,paths.target,pending.preserved);
    }
    if (resuming && !pending.roots) await verifyProjectRestore(paths.target);
    const completed = path.join(paths.area, 'completed-' + randomUUID());
    await rename(paths.pending, completed);
    return completed;
  } catch (error) {
    try {
      if (await directoryExists(installing)) {
        // Legacy interrupted restores have no manifest. Never guess which
        // existing files belong to them, or discard the original backup.
        if (resuming && !pending.roots) throw new Error('旧版备份已部分安装，请继续恢复。');
        if (await directoryExists(returningMedia)) {
          await moveMedia(paths.target,pending.backup,pending.preserved);
          await rmdir(returningMedia);
        }
        await moveConfigEntries(paths.target, next, name => installed.has(name));
        await rmdir(installing);
      }
      if (await directoryExists(pending.backup)) {
        await moveConfigEntries(pending.backup, paths.target);
        await rmdir(pending.backup);
      }
    } catch (rollback) {
      throw new Error(`恢复中断，未能完整还原原配置。请解除占用或检查磁盘后继续恢复。原配置保留在 ${paths.target} 和 ${pending.backup}。\n${error.message}\n${rollback.message}`, { cause: error });
    }
    const failure = new Error(`恢复失败，已保留原配置。可以重试或取消待恢复备份。\n${error.message}`, { cause: error });
    failure.rolledBack = true;
    throw failure;
  }
}

export async function applyConfigRestore(directory, plugins) {
  const paths = locations(directory);
  if (!await readPending(paths)) return undefined;
  await nestedPluginDirectory(paths.target, plugins, true);
  const release = await acquireProjectLock(paths.lock);
  try {
    const pending = await readPending(paths, true);
    if (!pending) return undefined;
    const releaseActive = await acquireProjectLock(paths.target);
    try {
      if (!await directoryExists(pending.backup)) {
        const current = await localMedia(paths.target,plugins,configRestoreDirectory);
        if (JSON.stringify(current.paths) !== JSON.stringify(pending.preserved))
          throw Error('离线库位置在预览后发生变化，原配置已保留。请取消待恢复备份并重新预览。');
      }
      const completed = await switchConfigs(paths, pending);
      // The reminder is optional and must not change before the switch commits.
      const record = path.join(paths.area, inventoryName);
      const { files, roots, preserved, ...result } = pending;
      try {
        if (pending.pluginInventory || pending.pluginWarning) {
          await atomicFile(record, JSON.stringify({
            schema: 1, plugins: pending.pluginInventory ?? [], warning: !!pending.pluginWarning,
            ...(pending.pluginWarning === historyWarning && {truncated:true}),
          }), 0o600);
        } else await rm(record, { force: true });
      } catch {
        result.pluginWarning = '配置已恢复，但无法保存本次插件清单。请在插件管理中核对所需插件。';
      }
      await rm(completed, { recursive: true }).catch(() => {});
      return result;
    } finally {
      await releaseActive();
    }
  } finally {
    await release();
  }
}
