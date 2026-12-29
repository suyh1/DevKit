import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, opendir, readFile, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';
import { createPluginLibraryServer, fetchLibraryIndex, fetchLibraryPackage } from './plugin-library-http.mjs';
import { libraryName } from '../shared/plugin-catalog-v3.mjs';
import { atomicFile } from './atomic-file.mjs';
import { archiveLimit, catalogLimit, catalogInventory, receiptFor, compareVersion, supportedPlugin, supportedPluginFor } from './plugin-catalog.mjs';

const folderError = '无法读取离线插件文件夹。请检查目录、连接和读取权限，或重新选择文件夹。';
const unknown = '插件校验失败。请检查下载是否完整，并将匹配的 plugin-catalog-v3.json 放在所选文件夹或其子文件夹内。';
const changed = '离线插件包已变化或不可用，请重新扫描后再安装。';
const packageName = name => typeof name === 'string' && /\.devkit-plugin$/i.test(name) &&
  !path.win32.isAbsolute(name) && !name.includes('\0') && (process.platform !== 'win32' || !name.includes(':')) &&
  name.split(/[\\/]/).every(part => part && part !== '.' && part !== '..');

// Only keep relative paths. Close each directory before descending so depth does not
// determine how many file descriptors are needed. Catalogs may be anywhere in the tree.
async function inventory(folder) {
  const pending = [''], names = [], catalogs = [];
  let unreadable = 0;
  while (pending.length) {
    const relative = pending.pop(), directory = path.join(folder, relative);
    try {
      if (!(await lstat(directory)).isDirectory() || await realpath(directory) !== directory) throw new Error(folderError);
      for await (const entry of await opendir(directory)) {
        const filename = relative ? relative + '/' + entry.name : entry.name;
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) pending.push(filename);
        else if (entry.isFile()) {
          if (entry.name.toLowerCase() === libraryName) catalogs.push(filename);
          else if (packageName(filename)) names.push(filename);
        }
      }
    } catch {
      if (!relative) throw new Error(folderError);
      unreadable++;
    }
  }
  // The root catalog takes precedence over nested ones for conflicting signed releases.
  catalogs.sort((a, b) => Number(a.includes('/')) - Number(b.includes('/')) || (a < b ? -1 : a > b ? 1 : 0));
  return { names, catalogs, unreadable };
}

// Only read regular files, with a fixed upper bound even if another process is writing a download.
export async function readSourceFile(file, limit, sizes) {
  const before = await lstat(file);
  if (!before.isFile() || await realpath(file) !== file) throw new Error(changed);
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
    const after = await lstat(file);
    if ((await handle.stat()).size !== bytes.length || !after.isFile() || after.dev !== info.dev ||
        after.ino !== info.ino || await realpath(file) !== file) throw new Error(changed);
    return bytes;
  } finally { await handle.close(); }
}

async function checkPath(folder, filename) {
  if (!packageName(filename)) throw new Error('离线插件文件名无效。');
  try {
    if (await realpath(folder) !== folder) throw new Error(changed);
    let parent = folder;
    for (const part of filename.split('/').slice(0, -1)) {
      parent = path.join(parent, part);
      if (!(await lstat(parent)).isDirectory()) throw new Error(changed);
    }
  } catch { throw new Error(changed); }
}

// Local and network libraries apply the same installation and version policy.
function offer(best, installed, filename, plugin, proof) {
  const current = installed.get(plugin.id);
  const { installedVersion, installedSha256, preference, recordedSha256, status = 'available' } = current || {};
  if (installedVersion && compareVersion(plugin.version, installedVersion) < 0)
    throw new Error('已安装更高版本 v' + installedVersion + '，无法降级。');
  if (installedVersion === plugin.version && installedSha256 !== plugin.sha256)
    throw new Error('插件包与已安装的同版本内容冲突。');
  const previous = best.get(plugin.id)?.plugin;
  if (!previous || compareVersion(plugin.version, previous.version) > 0 ||
      (plugin.version === previous.version && filename === plugin.filename)) {
    best.set(plugin.id, { filename, proof, plugin, display: { ...structuredClone(plugin), status, installedVersion, installedSha256, preference, recordedSha256,
      updateAvailable: !!installedVersion && compareVersion(plugin.version, installedVersion) > 0 } });
  }
}

export function createOfflineSource({ directory, readBaseline, readCache, publicKey, list, activate }) {
  // A path preference only. Nothing from the source directory is loaded as installed code.
  const preference = path.join(directory, '.offline-source.json');
  // Re-read the proof file on every install. Repeated batch imports may reuse
  // the verified inventory only for byte-identical copies of the root library.
  let verifiedRoot;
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
    ensureStopped();
    if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error('请选择离线插件文件夹的完整路径。');
    let folder;
    try {
      folder = await realpath(value);
      await (await opendir(folder)).close();
    } catch { throw new Error(folderError); }
    await mkdir(directory, { recursive: true });
    ensureStopped();
    await atomicFile(preference, JSON.stringify({ folder }));
    verifiedRoot = undefined;
    return folder;
  }
  async function clearOfflineFolder() {
    ensureStopped();
    verifiedRoot = undefined;
    try { await unlink(preference); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    return '';
  }

  function catalogIndex() {
    const byHash = new Map(), byName = new Map(), sizes = new Set();
    const index = (items, proof) => {
      for (const plugin of items) {
        if (byHash.has(plugin.sha256)) continue;
        const conflict = byName.has(plugin.filename);
        const receipt = proof.proofs?.get(plugin.sha256) ?? receiptFor(proof, plugin);
        byHash.set(plugin.sha256, { plugin, proof: receipt, conflict });
        if (!conflict) byName.set(plugin.filename, plugin);
        sizes.add(plugin.size);
      }
    };
    const baseline = readBaseline();
    index(baseline.plugins, baseline);
    const cache = readCache();
    if (cache) index(cache.plugins, cache);
    return { byHash, sizes, index };
  }

  async function source(folder, targetHash) {
    const warnings = [], { byHash, sizes, index } = catalogIndex();
    async function loadCatalog(filename) {
      try {
        const bytes = await readSourceFile(path.join(folder, filename), catalogLimit);
        const digest = filename === libraryName && createHash('sha256').update(bytes).digest('hex');
        const proof = digest && digest === verifiedRoot?.digest ? verifiedRoot.proof
          : catalogInventory(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), publicKey);
        if (digest) verifiedRoot = { digest, proof };
        index(proof.plugins, proof);
        return true;
      } catch { return false; }
    }
    // Batch installs normally have a signed baseline, cached or root catalog.
    // Only walk the tree again if the requested digest still needs a nested proof.
    if (targetHash) {
      if (!byHash.has(targetHash)) await loadCatalog(libraryName);
      if (byHash.has(targetHash)) return { byHash, sizes };
    }
    const { names, catalogs, unreadable } = await inventory(folder);
    if (unreadable) warnings.push('无法读取 ' + unreadable + ' 个子文件夹，已跳过。请检查连接和读取权限后重新扫描。');
    let invalid = 0;
    for (const filename of catalogs) if (!await loadCatalog(filename)) invalid++;
    if (invalid) warnings.push('无法验证 ' + invalid + ' 份 plugin-catalog-v3.json，已忽略。请重新下载官方签名清单。');
    return { byHash, sizes, warnings, names };
  }

  async function inspect(folder, filename, catalog, allPlatforms = false) {
    let bytes;
    try { bytes = await readSourceFile(path.join(folder, filename), archiveLimit, catalog.sizes); }
    catch (error) {
      if (error.code) throw new Error('无法读取插件包，请检查文件和读取权限后重新扫描。');
      throw error;
    }
    const match = catalog.byHash.get(createHash('sha256').update(bytes).digest('hex'));
    if (!match || match.plugin.size !== bytes.length) throw new Error(unknown);
    if (match.conflict) throw new Error('插件包与已有的同版本官方清单冲突。');
    if (!supportedPlugin(match.plugin)) {
      if (!match.plugin.platforms?.some(platform => platform !== 'all' && supportedPluginFor(match.plugin, platform)))
        throw new Error('当前 DevKit 不支持此插件版本。');
      if (!allPlatforms) return;
    }
    return { ...match, bytes };
  }

  async function scanFolder(folder, sharing = false) {
    if (!folder) return { folder, packages: [] };
    const catalog = await source(folder);
    const installed = new Map(sharing ? [] : list().map(item => [item.id, item]));
    const best = new Map(), problems = [];
    let otherPlatforms = 0;
    for (const filename of catalog.names.sort()) {
      try {
        const found = await inspect(folder, filename, catalog, sharing);
        if (!found) { otherPlatforms++; continue; }
        const { plugin } = found;
        offer(best, installed, filename, plugin, sharing && found.proof);
      } catch (error) { problems.push({ filename, problem: error.message }); }
    }
    // Historical receipts for a replaced provider must not move the current
    // version behind its dependants. Rank the chosen bytes, not just the ID.
    const order = new Map([...catalog.byHash.keys()].map((hash, i) => [hash, i]));
    const verified = [...best.values()].sort((a, b) => order.get(a.plugin.sha256) - order.get(b.plugin.sha256));
    if (sharing) return {
      folder, receipts: [...new Set(verified.map(item => item.proof))],
      packages: verified.map(({ filename, plugin }) => ({ filename, sha256: plugin.sha256 })),
    };
    const packages = [...verified.map(({ filename, display }) => ({ filename, plugin: display })), ...problems];
    if (otherPlatforms) catalog.warnings.push('已忽略 ' + otherPlatforms + ' 个适用于其他平台的插件包。');
    if (catalog.names.length > packages.length + otherPlatforms) catalog.warnings.push('同一插件有多个可用包，仅显示最高版本。');
    return { folder, packages, warning: catalog.warnings.join(' ') || undefined };
  }

  async function scanOffline() { return scanFolder(await offlineFolder()); }

  async function installOffline(id, sha256, filename, expected) {
    const folder = await offlineFolder();
    if (!folder) throw new Error('请先选择离线插件文件夹。');
    if (filename === undefined) {
      const result = await scanOffline();
      filename = result.packages.find(p => p.plugin?.id === id && p.plugin?.sha256 === sha256)?.filename;
      if (!filename || result.folder !== folder) throw new Error(changed);
    }
    // Do not trust scan results or renderer metadata. Verify the current bytes and their proof again.
    if (process.platform === 'win32' && typeof filename === 'string') filename = filename.replaceAll('\\', '/');
    await checkPath(folder, filename);
    const found = await inspect(folder, filename, await source(folder, sha256));
    if (!found) throw new Error('此插件包不适用于当前平台。');
    const { bytes, plugin, proof } = found;
    if (plugin.id !== id || plugin.sha256 !== sha256 || await offlineFolder() !== folder) throw new Error(changed);
    return activate(bytes, plugin, proof, false, 'folder', expected);
  }

  // Pin sharing to the folder explicitly confirmed by the owner. A separate CLI
  // process can change the preference, but cannot redirect a running listener.
  const folderChanged = '离线文件夹已变更，请停止共享并重新选择要共享的文件夹。';
  const server = createPluginLibraryServer({
    publicKey,
    async getIndex(folder) {
      if (!folder || folder !== await offlineFolder()) throw new Error(folderChanged);
      const result = await scanFolder(folder, true);
      if (folder !== await offlineFolder()) throw new Error(folderChanged);
      return result;
    },
    async readPackage(folder, { filename }) {
      if (folder !== await offlineFolder()) throw new Error(folderChanged);
      await checkPath(folder, filename);
      // The transport verifies the snapshot digest again before sending any bytes.
      return readSourceFile(path.join(folder, filename), archiveLimit);
    },
  });
  let starting = false;
  function ensureStopped() {
    if (starting || server.status().running) throw new Error('请先停止共享插件库，再更改离线文件夹。');
  }
  async function start(options) {
    ensureStopped();
    starting = true;
    try { return await server.start(options); }
    finally { starting = false; }
  }

  // Never merge this transient index into the local online catalog. The remote
  // peer only selects which signed digests are available for direct download.
  let selection, pending;
  function disconnect() {
    pending?.abort();
    selection?.request.abort();
    pending = undefined;
    selection = undefined;
  }
  async function scan(address) {
    disconnect();
    const request = new AbortController();
    pending = request;
    let index;
    try { index = await fetchLibraryIndex(address, request.signal, publicKey); }
    finally { if (pending === request) pending = undefined; }
    if (request.signal.aborted) throw new Error('已取消读取共享插件库。');
    const catalog = catalogIndex();
    catalog.index(index.inventory.plugins, index.inventory);
    const installed = new Map(list().map(item => [item.id, item]));
    const best = new Map(), problems = [];
    let skipped = 0;
    for (const hash of index.hashes) {
      const { plugin, proof, conflict } = catalog.byHash.get(hash);
      const { filename } = plugin;
      if (!supportedPlugin(plugin)) { skipped++; continue; }
      try {
        if (conflict) throw new Error('插件包与已有的同版本官方清单冲突。');
        offer(best, installed, filename, plugin, proof);
      } catch (error) { problems.push({ filename, problem: error.message }); }
    }
    selection = { address: index.address, snapshot: index.snapshot, best, request };
    return {
      address: index.address, packages: [...Array.from(best.values(), ({ filename, display }) => ({ filename, plugin: display })), ...problems],
      warning: skipped ? '已忽略 ' + skipped + ' 个不适用于本机或当前 DevKit 版本的插件包。' : undefined,
    };
  }
  async function install({ address, id, sha256, expected } = {}) {
    const item = selection?.best.get(id);
    if (!item || address !== selection.address || item.plugin.sha256 !== sha256)
      throw new Error('请重新读取局域网插件库后选择插件。');
    const current = selection;
    const bytes = await fetchLibraryPackage(address, sha256, item.plugin.size, current.snapshot, current.request.signal);
    if (selection !== current) throw new Error('请重新读取局域网插件库后选择插件。');
    return activate(bytes, item.plugin, item.proof, false, 'lan', expected);
  }
  const library = { start, status: server.status, refresh: server.refresh, stop: server.stop, scan, install, disconnect };
  return { setOfflineFolder, clearOfflineFolder, offlineFolder, scanOffline, installOffline, library };
}
