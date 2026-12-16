import path from 'node:path';
import { openArchive } from './config-encryption.mjs';
import { lstat, mkdir, mkdtemp, open, readFile, readdir, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { acquireProjectLock } from './project-lock.mjs';

import { atomicFile } from './atomic-file.mjs';
import {
  configArchiveEntryLimit, configRestoreDirectory, inventoryFields, inventoryLimit, inventoryName,
  inventoryWarning, nestedPluginDirectory, parseInventory,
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
  if (entry.uncompressedSize > inventoryLimit) return { pluginWarning: inventoryWarning };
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

async function extract(source, destination, parent) {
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
      if (!entry.directory) {
        size += BigInt(entry.uncompressedSize);
        fileCount++;
        files.add(key);
      }
      entries.push({ entry, parts, key });
    }
    if (!fileCount || !names.has('')) throw new Error('请选择 DevKit 导出的 configs ZIP 备份。');
    if (size > disk.bavail * disk.bsize) throw new Error('配置目录所在磁盘空间不足，无法解压备份。');
    for (const { entry, parts, key } of entries) {
      const segments = key.split('/');
      if (segments.some((_, index) => index > 0 && files.has(segments.slice(0, index).join('/')))) {
        throw new Error('配置备份中的文件与目录同名：' + entry.filename);
      }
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
    return { files: fileCount, ...inventory };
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
    const { files, ...inventory } = await extract(await openArchive(source, password), path.join(temporary, 'configs'), paths.area);
    const backupName = `${paths.name}-before-restore-${localTimestamp()}-${randomUUID().slice(0, 8)}`;
    const metadata = { backupName, filename: path.basename(source), files, ...inventory };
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

async function readPending(paths) {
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
    ? inventoryFields(data.pluginInventory, data.pluginWarning !== undefined) : {};
  return { filename: data.filename, files: data.files, backup: path.join(paths.area, data.backupName), ...inventory };
}

export const pendingConfigRestore = directory => readPending(locations(directory));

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

async function moveConfigEntries(from, to, skip = new Set()) {
  for (const name of await readdir(from)) {
    if (skip.has(name.toLowerCase())) continue;
    const target = path.join(to, name);
    const existing = await lstat(target).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (existing) throw new Error('恢复位置已有同名内容：' + target);
    await rename(path.join(from, name), target);
  }
}

export async function applyConfigRestore(directory, plugins) {
  const paths = locations(directory);
  if (!await readPending(paths)) return undefined;
  await nestedPluginDirectory(paths.target, plugins, true);
  const release = await acquireProjectLock(paths.lock);
  try {
    const pending = await readPending(paths);
    if (!pending) return undefined;
    const releaseActive = await acquireProjectLock(paths.target);
    try {
      const next = path.join(paths.pending, 'configs');
      const installing = path.join(paths.pending, 'installing');
      if (!await directoryExists(next)) throw new Error('找不到待恢复的配置文件。');
      // Keep the root and its lock in place. DEB installs only grant the user
      // write access inside configs, and both phases can resume after a crash.
      if (!await directoryExists(installing)) {
        await mkdir(pending.backup, { recursive: true, mode: 0o700 });
        await directoryExists(pending.backup);
        await moveConfigEntries(paths.target, pending.backup, new Set([configRestoreDirectory, '.lock']));
        await mkdir(installing, { mode: 0o700 });
      }
      await moveConfigEntries(next, paths.target);
      // Save a local reminder only once the files have moved. Replacement is
      // idempotent if a crash leaves the queued restore ready for another try.
      const record = path.join(paths.area, inventoryName);
      const { files, ...result } = pending;
      try {
        if (pending.pluginInventory || pending.pluginWarning) {
          await atomicFile(record, JSON.stringify({
            schema: 1, plugins: pending.pluginInventory ?? [], warning: !!pending.pluginWarning,
          }), 0o600);
        } else await rm(record, { force: true });
      } catch {
        result.pluginWarning = '配置已恢复，但无法保存本次插件清单。请在插件管理中核对所需插件。';
      }
      const completed = path.join(paths.area, 'completed-' + randomUUID());
      await rename(paths.pending, completed);
      await rm(completed, { recursive: true }).catch(() => {});
      return result;
    } catch (error) {
      throw new Error(`${error.message}\n再次执行恢复时会从中断处继续。已有配置备份的位置：${pending.backup}`, { cause: error });
    } finally {
      await releaseActive();
    }
  } finally {
    await release();
  }
}
