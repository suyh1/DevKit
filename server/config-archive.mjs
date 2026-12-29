import path from 'node:path';
import { mediaIndex, selectedMediaRoot } from './config-plugin-media.mjs';
import { sameDriverFamily, mergePluginRecords } from '../shared/plugin-recovery.mjs';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath, stat } from 'node:fs/promises';
import { Readable, addAbortSignal } from 'node:stream';
import { encryptArchive } from './config-encryption.mjs';
import { atomicFile } from './atomic-file.mjs';
import { monitorSegment, monitorSegments, tailByteLimit } from './monitor-history.mjs';
import { projectProfile, projectSnapshot } from './config-layout.mjs';
import { profileFilename, projectSnapshotFiles } from './project-store.mjs';

const lockDirectories = new Set(['', 'http', 'jar', 'monitor', 'nginx']);
export const configRestoreDirectory = '.devkit-restore';
export const configArchiveEntryLimit = 100_000;
export const inventoryName = '.devkit-plugin-inventory.json';
// Installation reminders can span many catalog generations. Bound their
// independently validated data without blocking a backup of the actual work.
export const inventoryRows = 50_000;
export const inventoryLimit = inventoryRows * 320;
export const inventoryWarning = '备份中的插件清单不完整或格式无效，已忽略异常内容。请在插件管理中核对所需插件。';
export const historyWarning = '插件历史提醒超出容量，未能全部保留。工作台配置不受影响，请在原主机核对插件清单。';
const changed = () => Object.assign(new Error('打包期间配置文件发生变化，请稍后重新下载。'), { code: 'ESTALE' });

// This is a reminder for the user, never a catalog, download source or installation instruction.
export function inventoryFields(rows, warning = false, truncated = false) {
  if (!Array.isArray(rows)) return { pluginWarning: truncated ? historyWarning : inventoryWarning };
  if (rows.length > inventoryRows) return { pluginWarning: historyWarning };
  const seen = new Set(), pluginInventory = [];
  for (const item of rows) {
    const { id, version, enabled, sourceId } = item ?? {};
    const incompatible = item?.incompatible === true;
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(id) || seen.has(id) ||
        /^(catalog|catalog-v3|con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(id) ||
        !(incompatible && version === null) && (typeof version !== 'string' || !/^[1-9]\d{0,7}\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(version)) ||
        !(incompatible && enabled === null) && typeof enabled !== 'boolean') {
      warning = true;
      continue;
    }
    seen.add(id);
    if (version === null || enabled === null) warning = true;
    pluginInventory.push({ id, version, enabled, ...(incompatible && { incompatible }),
      ...(typeof sourceId==='string' && sourceId.length<=64 && sameDriverFamily(id,sourceId) && { sourceId }) });
  }
  return { ...((pluginInventory.length || !warning) && { pluginInventory }),
    ...(truncated || warning ? { pluginWarning: truncated ? historyWarning : inventoryWarning } : {}) };
}

export function parseInventory(bytes) {
  try {
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (data.schema === 1) return inventoryFields(data.plugins, data.warning === true, data.truncated === true);
  } catch { /* Invalid inventory must not prevent a configuration restore. */ }
  return { pluginWarning: inventoryWarning };
}

export async function readRestoredPlugins(directory) {
  const area = path.join(directory, configRestoreDirectory), file = path.join(area, inventoryName);
  try {
    if (!(await lstat(area)).isDirectory()) throw new Error();
    const stat = await lstat(file);
    if (!stat.isFile()) throw new Error();
    if (stat.size > inventoryLimit) return { pluginWarning: historyWarning };
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.ino !== stat.ino || info.dev !== stat.dev || info.size !== stat.size) throw new Error();
      const bytes = Buffer.alloc(info.size);
      if ((await handle.read(bytes)).bytesRead !== info.size) throw new Error();
      return parseInventory(bytes);
    } finally { await handle.close(); }
  } catch (error) {
    return error.code === 'ENOENT' ? {} : { pluginWarning: inventoryWarning };
  }
}

function inside(root, file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

// Resolve the parent of a not-yet-installed store as well, including through aliases.
async function canonicalDirectory(directory) {
  try { return await realpath(directory); }
  catch (error) {
    if (error.code !== 'ENOENT' || directory === path.dirname(directory)) throw error;
    return path.join(await canonicalDirectory(path.dirname(directory)), path.basename(directory));
  }
}

export async function nestedPluginDirectory(directory, plugins, restoring = false) {
  if (!plugins?.directory) return;
  const root = await realpath(directory), configured = path.resolve(plugins.directory);
  const installed = await canonicalDirectory(configured);
  // An in-tree link pointing outside the tree would itself be replaced by a restore.
  if (inside(installed, root) || restoring && (
    inside(directory, configured) || inside(root, configured) || inside(root, installed)
  )) {
    throw new Error('插件安装目录与配置目录重叠。请先将插件安装目录与 configs 分开放置，再重试。');
  }
  if (inside(root, installed)) return installed;
}

async function backupInventory(root, plugins) {
  const { pluginInventory = [], pluginWarning } = await readRestoredPlugins(root);
  const records = [...pluginInventory];
  const local = plugins.list();
  // An old marker from a different OS must never replace a current installation.
  for (const { id, installedVersion, status, preference, recordedVersion } of local) {
    if (status === 'incompatible') {
      records.push({ id, version: recordedVersion ?? installedVersion ?? null,
        enabled: preference ? preference === 'enabled' : null, incompatible: true });
    } else if (installedVersion && ['enabled', 'disabled'].includes(status)) {
      records.push({ id, version: installedVersion, enabled: status === 'enabled' });
    }
  }
  const merged = mergePluginRecords(records, local);
  const truncated = merged.length > inventoryRows || pluginWarning === historyWarning;
  if (merged.length > inventoryRows) {
    const installed = new Set(local.filter(p=>p.status !== 'available').map(p=>p.id));
    merged.sort((a,b)=>Number(installed.has(b.id))-Number(installed.has(a.id)));
    merged.length = inventoryRows;
  }
  const fields = inventoryFields(merged, !!pluginWarning, truncated);
  const data = { schema: 1, plugins: fields.pluginInventory ?? [], ...(fields.pluginWarning && { warning: true }),
    ...(truncated && {truncated:true}) };
  return { bytes: Buffer.from(JSON.stringify(data)), warning: fields.pluginWarning };
}

async function openChecked({ filename, stat }) {
  if (await realpath(filename) !== filename) throw changed();
  const handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  try {
    const info = await handle.stat({ bigint: true });
    const sameFile = info.dev === stat.dev && info.ino === stat.ino;
    const sameContent = info.mtimeNs === stat.mtimeNs && info.size === stat.size;
    if (!info.isFile() || !sameFile || !sameContent || await realpath(filename) !== filename) throw changed();
    return handle;
  } catch (error) { await handle.close(); throw error; }
}

async function openMember(file) {
  if (file.bytes) return Readable.from([file.bytes], { objectMode: false });
  const handle = file.handle || await openChecked(file);
  return handle.createReadStream({ start: 0 });
}

// Capture one generation per store. Keep replaceable files in memory to
// release Windows handles before streaming. Only immutable large files stay
// pinned, never more than 100 monitor checkpoints and 30 project snapshots.
async function storeSnapshot(folder, group) {
  for (let attempt = 0; ; attempt++) {
    const pinned = [];
    async function pin(name, bufferLimit) {
      const filename = path.join(folder, name);
      const stat = await lstat(filename, { bigint: true });
      if (!stat.isFile()) throw changed();
      const handle = await openChecked({ filename, stat });
      const item = { name: 'configs/' + group + '/' + name, filename, stat, handle };
      pinned.push(item);
      if (bufferLimit !== undefined) {
        if (stat.size > bufferLimit) throw new Error('配置文件过大，无法备份。');
        item.bytes = await handle.readFile();
        await handle.close();
        delete item.handle;
        if (BigInt(item.bytes.length) !== stat.size) throw changed();
      }
      return item;
    }
    const hasJournal = () => lstat(path.join(folder, '.projects-pending.json')).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    try {
      const pending = group === 'projects' && await hasJournal();
      const index = await pin(group === 'monitor' ? 'monitors.json' :
        pending ? '.projects-pending.json' : 'projects.json', 128_000_000);
      const data = JSON.parse(index.bytes.toString('utf8'));
      if (group === 'monitor') {
        if ([2, 3].includes(data?.schemaVersion)) {
          for (const name of monitorSegments(data).keys())
            await pin(name, name.startsWith('samples-v3-') ? tailByteLimit : undefined);
        }
      } else {
        for (const name of projectSnapshotFiles(data).keys()) await pin(name);
        // The pending journal contains all current profiles. During a save
        // none of the old index or partially updated profiles are needed.
        if (!pending && data.current?.schemaVersion === 2) {
          if (!Array.isArray(data.current.profiles) || data.current.profiles.length > 30) throw new Error('项目索引无效。');
          let remaining = 16_000_000;
          for (const { id } of data.current.profiles) {
            const item = await pin(profileFilename(id), remaining);
            remaining -= item.bytes.length;
          }
          if (await hasJournal()) throw changed();
          // If a save finished during collection, start over at the new index.
          await (await openChecked(index)).close();
        }
      }
      return pinned;
    } catch (error) {
      await Promise.allSettled(pinned.map(item => item.handle?.close()));
      // An unreadable legacy index must not prevent users from salvaging
      // their other settings. Fall back to regular file-by-file backup.
      if (error instanceof SyntaxError) return [];
      if (attempt >= 2 || !['ENOENT', 'ESTALE'].includes(error.code)) throw error;
    }
  }
}

export async function configArchive(directory, signal, plugins) {
  const { ZipFile } = await import('yazl');
  const root = await realpath(directory);
  const installed = await nestedPluginDirectory(directory, plugins);
  const offline = await selectedMediaRoot(root, plugins);
  const inventory = plugins && await backupInventory(root, plugins);
  const directories = [];
  let files = [];
  const pins = [];
  const closePins = () => Promise.allSettled(pins.map(item => item.handle?.close()));
  async function collect(relative) {
    signal?.throwIfAborted();
    const folder = path.join(root, relative);
    if (await realpath(folder) !== folder) throw changed();
    directories.push(path.posix.join('configs', relative));
    if (directories.length + files.length > configArchiveEntryLimit) throw new Error('配置文件和目录过多，无法导出。');
    const entries = await readdir(folder, { withFileTypes: true });
    const monitor = relative === 'monitor' && entries.some(entry => entry.isFile() && entry.name === 'monitors.json');
    const projects = relative === 'projects' && entries.some(entry => entry.isFile() &&
      (entry.name === 'projects.json' || entry.name === '.projects-pending.json'));
    const captured = monitor || projects ? await storeSnapshot(folder, relative) : [];
    if (captured.length) {
      pins.push(...captured);
      files.push(...captured);
      if (directories.length + files.length > configArchiveEntryLimit) throw new Error('配置文件和目录过多，无法导出。');
    }
    for (const entry of entries) {
      if (captured.length && entry.isFile() && (monitor
        ? entry.name === 'monitors.json' || monitorSegment.test(entry.name)
        : ['projects.json', '.projects-pending.json'].includes(entry.name) || projectSnapshot.test(entry.name) || projectProfile.test(entry.name))) continue;
      if (!entry.isDirectory() && !entry.isFile()) continue;
      if (!relative && [configRestoreDirectory, inventoryName].includes(entry.name.toLowerCase())) continue;
      if (relative === 'sharing' && entry.name === 'archive-products') continue;
      if (entry.name.toLowerCase() === '.lock' && lockDirectories.has(relative)) continue;
      if (/^\.devkit-[a-f0-9-]{36}\.tmp$/.test(entry.name)) continue;
      if (entry.name.includes('\\')) throw new Error('文件名包含反斜线，无法安全打包：' + entry.name);
      const member = path.posix.join(relative, entry.name);
      const filename = path.join(root, member);
      if (installed && path.relative(installed, filename) === '') continue;
      if (entry.isDirectory()) { await collect(member); continue; }
      const stat = await lstat(filename, { bigint: true });
      if (!stat.isFile()) throw changed();
      files.push({ name: 'configs/' + member, filename, stat });
      if (directories.length + files.length > configArchiveEntryLimit) throw new Error('配置文件和目录过多，无法导出。');
    }
    // An index may have been replaced between readdir and lstat, after a new
    // sibling was published. openMember detects later replacements, but it
    // cannot detect files omitted from the original directory listing.
    if (!captured.length && entries.some(entry => entry.isFile() && entry.name.endsWith('.json'))) {
      const listed = new Set(entries.filter(entry => entry.isFile()).map(entry => entry.name));
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        if (entry.isFile() && !listed.has(entry.name) && !/^\.devkit-[a-f0-9-]{36}\.tmp$/.test(entry.name)) throw changed();
      }
    }
  }
  try {
    await collect('');
    const { media } = mediaIndex(files.map(f=>f.name.slice('configs/'.length)), offline);
    files = files.filter(file => !media(file.name.slice('configs/'.length)));
    if (inventory && directories.length + files.length >= configArchiveEntryLimit) throw new Error('配置文件和目录过多，无法导出。');
  } catch (error) { await closePins(); throw error; }

  async function* compress() {
    signal?.throwIfAborted();
    const zip = new ZipFile();
    let current;
    zip.on('error', error => zip.outputStream.destroy(error));
    if (signal) addAbortSignal(signal, zip.outputStream);
    try {
      for (const name of directories) zip.addEmptyDirectory(name);
      if (inventory) zip.addBuffer(inventory.bytes, 'configs/' + inventoryName, { mode: 0o600 });
      for (const file of files) {
        const options = { mtime: file.stat.mtime, mode: Number(file.stat.mode), size: Number(file.stat.size) };
        zip.addReadStreamLazy(file.name, options, callback => {
          openMember(file).then(source => {
            if (zip.outputStream.destroyed) { source.destroy(); return; }
            current = source;
            source.once('error', error => zip.outputStream.destroy(error));
            callback(null, source);
          }, callback);
        });
      }
      zip.end();
      yield* zip.outputStream;
    } finally {
      current?.destroy();
      zip.outputStream.destroy();
    }
  }
  const stream = Readable.from(compress(), { objectMode: false });
  stream.pluginWarning = inventory?.warning;
  stream.once('close', closePins);
  return stream;
}

// Only the desktop receives a native file or directory selection. Restore and
// command-line callers already have an exact filename.
export async function saveSelectedConfigArchive(directory, selection, plugins, { folder = false, password, onWarning } = {}) {
  if (typeof selection !== 'string' || !path.isAbsolute(selection))
    throw new Error('系统未返回有效的保存位置，请重新选择。');
  const encrypted = password !== undefined;
  const info = await stat(selection).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (folder && !info?.isDirectory()) throw new Error('保存文件夹不存在，请重新选择。');
  let destination = selection;
  if (info?.isDirectory()) {
    destination = path.join(selection, encrypted ? 'DevKit-configs.dkcfg' : 'DevKit-configs.zip');
  } else if (!path.extname(selection)) {
    destination += encrypted ? '.dkcfg' : '.zip';
  }
  if (!encrypted && /\.dkcfg$/i.test(destination)) throw new Error('请开启口令保护再保存 .dkcfg 文件。');
  if (encrypted && !/\.dkcfg$/i.test(destination)) throw new Error('加密配置备份请使用 .dkcfg 扩展名。');
  // The user confirmed only the exact filename returned by Save As.
  return saveConfigArchive(directory, destination, plugins, password, { unique: destination !== selection, onWarning });
}

export async function saveConfigArchive(directory, destination, plugins, password, { unique = false, onWarning } = {}) {
  const root = await realpath(directory);
  const parent = await realpath(path.dirname(destination));
  const relative = path.relative(root, parent);
  if (!(relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))) {
    throw new Error('请将备份保存到 configs 目录以外的位置。');
  }
  const archive = await configArchive(root, undefined, plugins);
  try {
    const saved = await atomicFile(destination, password === undefined ? archive : encryptArchive(archive, password), 0o600, { unique });
    if (archive.pluginWarning) onWarning?.(archive.pluginWarning);
    return saved ?? destination;
  }
  finally { archive.destroy(); }
}
