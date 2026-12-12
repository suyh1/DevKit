import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, opendir, readFile, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';
import { atomicFile } from './atomic-file.mjs';
import { archiveLimit, catalogLimit, compareVersion, supportedPlugin, validateCatalog } from './plugin-catalog.mjs';

const packageLimit = 512;
const folderError = '无法读取离线插件文件夹。请检查目录、连接和读取权限，或重新选择文件夹。';
const unknown = '插件校验失败。请检查下载是否完整，并将匹配的 official-plugins.json 放在同一文件夹。';
const changed = '离线插件包已变化或不可用，请重新扫描后再安装。';
const packageName = name => typeof name === 'string' && /^[^/\\:\0]+\.devkit-plugin$/i.test(name);

// Only read regular files, with a fixed upper bound even if another process is writing a download.
async function readSourceFile(file, limit, sizes) {
  const before = await lstat(file);
  if (!before.isFile()) throw new Error(changed);
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.dev !== before.dev || info.ino !== before.ino) throw new Error(changed);
    if (info.size > limit) throw new Error('文件超过大小上限。');
    if (sizes && !sizes.has(info.size)) throw new Error(unknown);
    const bytes = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error(changed);
      offset += bytesRead;
    }
    if ((await handle.stat()).size !== bytes.length) throw new Error(changed);
    return bytes;
  } finally { await handle.close(); }
}

export function createOfflineSource({ directory, entries, readCache, publicKey, list, activate }) {
  // A path preference only. Nothing from the source directory is loaded as installed code.
  const preference = path.join(directory, '.offline-source.json');
  async function offlineFolder() {
    try {
      const { folder } = JSON.parse(await readFile(preference, 'utf8'));
      if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error();
      return folder;
    } catch (error) {
      if (error.code === 'ENOENT') return '';
      throw new Error('无法读取离线插件文件夹设置，请重新选择文件夹。');
    }
  }
  async function setOfflineFolder(value) {
    if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error('请选择离线插件文件夹的完整路径。');
    let folder;
    try {
      folder = await realpath(value);
      await (await opendir(folder)).close();
    } catch { throw new Error(folderError); }
    await mkdir(directory, { recursive: true });
    await atomicFile(preference, JSON.stringify({ folder }));
    return folder;
  }
  async function clearOfflineFolder() {
    try { await unlink(preference); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    return '';
  }

  async function source(folder) {
    try {
      if (await realpath(folder) !== folder || !(await lstat(folder)).isDirectory()) throw new Error();
    } catch { throw new Error(folderError); }
    const warnings = [], byHash = new Map(), byName = new Map(), sizes = new Set();
    const index = (items, proof) => {
      for (const plugin of items) {
        if (byHash.has(plugin.sha256)) continue;
        const conflict = byName.has(plugin.filename);
        byHash.set(plugin.sha256, { plugin, proof, conflict });
        if (!conflict) byName.set(plugin.filename, plugin);
        sizes.add(plugin.size);
      }
    };
    index(entries());
    const cache = readCache();
    if (cache) index(cache.plugins, cache);
    try {
      const bytes = await readSourceFile(path.join(folder, 'official-plugins.json'), catalogLimit);
      const proof = JSON.parse(bytes.toString('utf8'));
      index(validateCatalog(proof, publicKey), proof);
    } catch (error) {
      if (error.code !== 'ENOENT') warnings.push('无法验证 official-plugins.json，已忽略该清单。请重新下载官方签名清单。');
    }
    return { byHash, sizes, warnings };
  }

  async function inspect(folder, filename, catalog) {
    if (!packageName(filename)) throw new Error('离线插件文件名无效。');
    let bytes;
    try { bytes = await readSourceFile(path.join(folder, filename), archiveLimit, catalog.sizes); }
    catch (error) {
      if (error.code) throw new Error('无法读取插件包，请检查文件和读取权限后重新扫描。');
      throw error;
    }
    const match = catalog.byHash.get(createHash('sha256').update(bytes).digest('hex'));
    if (!match || match.plugin.size !== bytes.length) throw new Error(unknown);
    if (match.conflict) throw new Error('插件包与已有的同版本官方清单冲突。');
    if (!supportedPlugin(match.plugin)) throw new Error('当前 DevKit 不支持此插件版本。');
    return { ...match, bytes };
  }

  async function scanOffline() {
    const folder = await offlineFolder();
    if (!folder) return { folder, packages: [] };
    const catalog = await source(folder), names = [];
    try {
      for await (const entry of await opendir(folder)) {
        if (!entry.isFile() || !packageName(entry.name)) continue;
        if (names.length === packageLimit) {
          catalog.warnings.push('仅扫描前 ' + packageLimit + ' 个插件包，请分开放置后重试。');
          break;
        }
        names.push(entry.name);
      }
    } catch { throw new Error(folderError); }
    const installed = new Map(list().map(item => [item.id, item]));
    const best = new Map(), problems = [];
    for (const filename of names.sort()) {
      try {
        const { plugin } = await inspect(folder, filename, catalog);
        const current = installed.get(plugin.id);
        const { installedVersion, installedSha256, status = 'available' } = current || {};
        if (installedVersion && compareVersion(plugin.version, installedVersion) < 0)
          throw new Error('已安装更高版本 v' + installedVersion + '，无法降级。');
        if (installedVersion === plugin.version && installedSha256 !== plugin.sha256)
          throw new Error('插件包与已安装的同版本内容冲突。');
        const previous = best.get(plugin.id)?.plugin;
        if (!previous || compareVersion(plugin.version, previous.version) > 0 ||
            (plugin.version === previous.version && filename === plugin.filename)) {
          best.set(plugin.id, { filename, plugin: { ...plugin, status, installedVersion, installedSha256,
            updateAvailable: !!installedVersion && compareVersion(plugin.version, installedVersion) > 0 } });
        }
      } catch (error) { problems.push({ filename, problem: error.message }); }
    }
    const packages = [...best.values(), ...problems];
    if (names.length > packages.length) catalog.warnings.push('同一插件有多个可用包，仅显示最高版本。');
    return { folder, packages, warning: catalog.warnings.join(' ') || undefined };
  }

  async function installOffline(id, sha256, filename) {
    const folder = await offlineFolder();
    if (!folder) throw new Error('请先选择离线插件文件夹。');
    if (filename === undefined) {
      const result = await scanOffline();
      filename = result.packages.find(p => p.plugin?.id === id && p.plugin?.sha256 === sha256)?.filename;
      if (!filename || result.folder !== folder) throw new Error(changed);
    }
    // Do not trust scan results or renderer metadata. Verify the current bytes and their proof again.
    const { bytes, plugin, proof } = await inspect(folder, filename, await source(folder));
    if (plugin.id !== id || plugin.sha256 !== sha256 || await offlineFolder() !== folder) throw new Error(changed);
    return activate(bytes, plugin, proof, false, 'folder');
  }
  return { setOfflineFolder, clearOfflineFolder, offlineFolder, scanOffline, installOffline };
}
