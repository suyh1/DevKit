import { createHash, randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { constants, lstatSync } from 'node:fs';
import { lstat, mkdir, open, opendir, readFile, readdir, realpath, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createPluginLibraryServer, fetchLibraryHead, fetchLibraryIndex, fetchLibraryPackage } from './plugin-library-http.mjs';
import { libraryName } from '../shared/plugin-catalog-v3.mjs';
import { atomicFile } from './atomic-file.mjs';
import { archiveLimit, catalogLimit, catalogInventory, orderCatalog, receiptFor, compareVersion, supportedPlugin, supportedPluginFor } from './plugin-catalog.mjs';

export const managedLibraryMarker = '.devkit-library-v3.json';
export const stagingName = '.staging';

// Catalog labels are display text. Only portable single directory names may become paths.
function categoryFolder(item) {
  const label = item.categoryName;
  if (typeof label === 'string' && /^[\p{L}\p{N} _-]{1,64}$/u.test(label) && label === label.trim() &&
      !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(label)) return label;
  return typeof item.category === 'string' && /^[a-z0-9._-]+$/i.test(item.category) ? '分类-' + item.category : '其他';
}

export const libraryPath = item => categoryFolder(item) + '/' + item.filename;

const folderError = '无法读取离线插件文件夹。请检查目录、连接和读取权限，或重新选择文件夹。';
const unknown = '插件校验失败。请检查下载是否完整，并将匹配的 plugin-catalog-v3.json 放在所选文件夹或其子文件夹内。';
const changed = '离线插件包已变化或不可用，请重新扫描后再安装。';
const withdrawn = '此插件已下架。若要使用已有的官方签名介质，请手动选择并确认导入单个插件包。';
const packageName = name => typeof name === 'string' && /\.devkit-plugin$/i.test(name) &&
  !path.win32.isAbsolute(name) && !name.includes('\0') && (process.platform !== 'win32' || !name.includes(':')) &&
  name.split(/[\\/]/).every(part => part && part !== '.' && part !== '..');

// Use the union of the old and new dependency graphs. A provider change can
// otherwise strand a previous consumer even if the new graph no longer uses it.
export function libraryGroups(before, after) {
  const parents = new Map();
  function root({ publisher, logicalId }) {
    let key = publisher + '/' + logicalId;
    while (parents.has(key)) {
      const parent = parents.get(key);
      if (parents.has(parent)) parents.set(key, parents.get(parent));
      key = parent;
    }
    return key;
  }
  for (const items of [before, after]) orderCatalog([...items], (consumer, provider) => {
    const a = root(consumer), b = root(provider);
    if (a !== b) parents.set(a, b);
  });
  const groups = new Map();
  for (const [key, rows] of [['before', before], ['after', after]]) for (const row of rows) {
    const id = root(row);
    if (!groups.has(id)) groups.set(id, { id, before: [], after: [] });
    groups.get(id)[key].push(row);
  }
  return [...groups.values()];
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const brokenLibrary = '离线插件库清单不完整或已变化，请重新下载整库后再试。';
async function marked(folder) {
  try { await lstat(path.join(folder, managedLibraryMarker)); return true; }
  catch (error) { if (error.code !== 'ENOENT') throw error; return false; }
}

function libraryStamp(folder) {
  return [managedLibraryMarker,libraryName].map(name => {
    const file = lstatSync(path.join(folder,name), { bigint:true, throwIfNoEntry:false });
    if (!file) return '';
    if (!file.isFile()) throw new Error(brokenLibrary);
    return [file.dev,file.ino,file.size,file.mtimeNs,file.ctimeNs].join(':');
  }).join('/');
}

// The root library is the commit point. While it is being replaced the
// marker can identify either generation, even after an interrupted rename.
export async function readManagedLibrary(folder, publicKey, cached) {
  if (!await marked(folder)) return;
  // Two signed snapshots can coexist during a switch, each with bounded
  // local hints for stale staged payloads and deferred cleanup.
  const data = await readSourceFile(path.join(folder, managedLibraryMarker), 2 * catalogLimit + 4 * 1024 * 1024);
  const bytes = await readSourceFile(path.join(folder, libraryName), catalogLimit).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  const hash = bytes && digest(bytes);
  const key = digest(data) + ':' + hash;
  if (cached?.key === key) return cached;
  const marker = JSON.parse(data);
  if (marker.schema !== 3 || marker.type !== 'managed-library') throw new Error(brokenLibrary);
  const state = [marker.pending, marker.current].find(item => item?.digest === hash);
  if (!state || state.snapshot?.type !== 'snapshot') throw new Error(brokenLibrary);
  const target = catalogInventory(state.snapshot, publicKey);
  const active = bytes && catalogInventory(JSON.parse(bytes), publicKey, { complete: true });
  if (active && active.source.type !== 'library') throw new Error(brokenLibrary);
  const authorized = new Map(target.plugins.map(item => [item.id, item]));
  for (const item of active?.plugins ?? []) {
    const next = authorized.get(item.id);
    if (!next || next.publisher !== item.publisher || next.logicalId !== item.logicalId ||
        compareVersion(item.version, next.version) > 0 || item.version === next.version && item.sha256 !== next.sha256)
      throw new Error(brokenLibrary);
  }
  return { key, state, active, target, pending: !!marker.pending };
}

// A publisher may run in a different process from the sharing listener.
// Pin the advertised files until refresh/stop. Stale local leases never
// prevent cleanup on the next successful synchronization.
const readers = new Set();
const readerPrefix = '.devkit-reader-';
async function pin(folder) {
  if (await realpath(folder) !== folder) throw new Error(changed);
  const reader = { folder, changed: false, retired:new Set() };
  readers.add(reader);
  const file = path.join(folder, readerPrefix + randomUUID());
  const identity = JSON.stringify({ pid: process.pid, host: hostname() });
  let saved = false;
  try {
    await writeFile(file, identity, { flag: 'wx', mode: 0o600 });
    saved = true;
  } catch (error) {
    if (!['EROFS','EACCES','EPERM'].includes(error.code)) { readers.delete(reader); throw error; }
  }
  return {
    needsRefresh: () => reader.changed,
    retired: reader.retired,
    async release() {
      readers.delete(reader);
      if (saved && (await readSourceFile(file, 1024).catch(() => null))?.toString() === identity)
        await unlink(file).catch(() => {});
    },
  };
}

export async function libraryInUse(folder, changed, retired = []) {
  let inUse = false;
  for (const reader of readers) if (reader.folder === folder) {
    if (changed) reader.changed = true;
    for (const id of retired) reader.retired.add(id);
    inUse = true;
  }
  if (inUse) return true;
  for (const name of await readdir(folder)) {
    if (!name.startsWith(readerPrefix)) continue;
    try {
      const lease = JSON.parse(await readSourceFile(path.join(folder, name), 1024));
      if (lease.host !== hostname() || !Number.isInteger(lease.pid) || lease.pid <= 0) return true;
      process.kill(lease.pid, 0);
      return true;
    } catch (error) { if (!['ESRCH','ENOENT'].includes(error.code)) return true; }
  }
  return false;
}

// Only keep relative paths. Close each directory before descending so depth does not
// determine how many file descriptors are needed. Catalogs may be anywhere in the tree.
async function inventory(folder, insideManaged = false) {
  const pending = [''], names = [], catalogs = [], managed = [];
  let unreadable = 0;
  while (pending.length) {
    const relative = pending.pop(), directory = path.join(folder, relative);
    try {
      if (!(await lstat(directory)).isDirectory() || await realpath(directory) !== directory) throw new Error(folderError);
      if ((!insideManaged || relative) && await marked(directory)) { managed.push(relative); continue; }
      for await (const entry of await opendir(directory)) {
        const filename = relative ? relative + '/' + entry.name : entry.name;
        if (entry.isSymbolicLink() || ['.catalogs',stagingName].includes(entry.name.toLowerCase())) continue;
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
  return { names, catalogs, unreadable, managed };
}

// Users can move files within the library. Keep the signed root as the
// sole list of members and prefer canonical paths, even if a file is
// damaged there. Only an absent path permits a verified substitute.
async function relocatedFiles(folder, plugins, selected) {
  const moved = new Map(), missing = new Map(), sizes = new Set();
  const relevant = selected && plugins.find(item => item.sha256 === selected);
  const check = relevant && !relevant.requires?.length && !relevant.provides?.length
    ? plugins.filter(item => item.logicalId === relevant.logicalId) : plugins;
  for (const item of check) {
    try { await lstat(path.join(folder,libraryPath(item))); }
    catch (error) {
      if (error.code !== 'ENOENT') continue;
      missing.set(item.sha256,item);
      sizes.add(item.size);
    }
  }
  if (!missing.size) return moved;
  const reserved = new Set(plugins.map(libraryPath));
  const { names } = await inventory(folder,true);
  for (const name of names.sort()) {
    if (reserved.has(name)) continue;
    const bytes = await readSourceFile(path.join(folder,name),archiveLimit,sizes).catch(() => null);
    if (!bytes) continue;
    const hash = digest(bytes);
    if (missing.get(hash)?.size !== bytes.length) continue;
    moved.set(hash,name);
    missing.delete(hash);
    if (!missing.size) break;
  }
  return moved;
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
  if (!packageName(filename) || filename.toLowerCase().split(/[\\/]/).some(part => [stagingName,'.catalogs'].includes(part)))
    throw new Error('离线插件文件名无效。');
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
function offer(best, installed, filename, plugin, proof, listing) {
  const current = installed.get(plugin.id);
  const { installedVersion, installedSha256, installedConsent, preference, recordedSha256, status = 'available' } = current || {};
  if (installedVersion && compareVersion(plugin.version, installedVersion) < 0)
    throw new Error('已安装更高版本 v' + installedVersion + '，无法降级。');
  if (installedVersion === plugin.version && installedSha256 !== plugin.sha256)
    throw new Error('插件包与已安装的同版本内容冲突。');
  const previous = best.get(plugin.id)?.plugin;
  if (!previous || compareVersion(plugin.version, previous.version) > 0 ||
      (plugin.version === previous.version && filename === plugin.filename)) {
    best.set(plugin.id, { filename, proof, plugin, display: { ...structuredClone(plugin), listing, status, installedVersion, installedSha256, installedConsent, preference, recordedSha256,
      updateAvailable: !!installedVersion && compareVersion(plugin.version, installedVersion) > 0 } });
  }
}

export function createOfflineSource({ directory, readBaseline, readCache, publicKey, list, activate, describeGroups, listing = () => 'unknown' }) {
  // A path preference only. Nothing from the source directory is loaded as installed code.
  const preference = path.join(directory, '.offline-source.json');
  // Re-read the proof file on every install. Repeated batch imports may reuse
  // the verified inventory only for byte-identical copies of the root library.
  let verifiedRoot;
  const indexed = new WeakMap();
  function member(inventory, plugin) {
    if (!inventory) return false;
    if (!indexed.has(inventory)) indexed.set(inventory, new Map(inventory.plugins.map(row => [row.id,row])));
    const row = indexed.get(inventory).get(plugin.id);
    return row && row.publisher === plugin.publisher && row.logicalId === plugin.logicalId;
  }
  // A complete signed library can be newer than the host's catalog. A
  // detached receipt alone has no sequence and never overrides a withdrawal.
  function availability(plugin, target, cache) {
    if (target) {
      const local = cache?.source?.head, mounted = target.source.head;
      if (!local || mounted.sequence > local.sequence) return 'listed';
      if (mounted.sequence === local.sequence && mounted.signature !== local.signature) throw new Error(brokenLibrary);
      if (!member(cache, plugin)) return 'withdrawn';
    }
    return listing(plugin,cache);
  }
  function checkListing(plugin, source, expected) {
    if (source && source.stamp !== libraryStamp(source.directory)) throw new Error(changed);
    if (availability(plugin,source?.target,readCache() ?? null) === 'withdrawn' &&
        (source || expected?.listing !== 'withdrawn')) throw new Error(withdrawn);
  }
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

  function catalogIndex(managed = false) {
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
    if (!managed) {
      const baseline = readBaseline();
      index(baseline.plugins, baseline);
      const cache = readCache();
      if (cache) index(cache.plugins, cache);
    }
    return { byHash, sizes, index };
  }

  async function source(folder, targetHash, targetFile, leases) {
    const root = await marked(folder);
    if (!root) for (let parent=path.dirname(folder); parent!==path.dirname(parent); parent=path.dirname(parent))
      if (await marked(parent)) throw new Error('请选择整库下载时生成的 DevKit-Plugins 根文件夹。');
    const warnings = [], { byHash, sizes, index } = catalogIndex(root);
    const names = [], members = new Map();
    async function addLibrary(relative) {
      const directory = path.join(folder,relative);
      const lease = await pin(directory);
      leases.push(lease);
      const stamp = libraryStamp(directory);
      const managed = await readManagedLibrary(directory, publicKey, verifiedRoot);
      if (!managed) throw new Error(changed);
      if (!relative) verifiedRoot = managed;
      const { active } = managed;
      if (!active) return;
      index(active.plugins, active);
      const moved = await relocatedFiles(directory, active.plugins, targetHash);
      for (const group of libraryGroups([], active.plugins)) {
        for (const plugin of group.after) {
          const filename = (relative ? relative+'/' : '') + (moved.get(plugin.sha256) ?? libraryPath(plugin));
          members.set(filename, { plugin, group, directory, moved, stamp, target: managed.target, retired: lease.retired,
            libraryDigest: managed.state.digest, proof: receiptFor(active,plugin) });
          names.push(filename);
        }
      }
    }
    if (root || targetFile) {
      let relative = '';
      for (const part of targetFile?.split('/').slice(0,-1) ?? []) {
        if (root) break;
        relative = relative ? relative+'/'+part : part;
        if (await marked(path.join(folder,relative))) break;
      }
      if (root || relative && await marked(path.join(folder,relative))) {
        await addLibrary(relative);
        if (targetFile && members.get(targetFile)?.plugin.sha256 !== targetHash) throw new Error(changed);
        return { names, members, byHash, sizes, warnings };
      }
    }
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
    const { names: files, catalogs, unreadable, managed } = await inventory(folder);
    names.push(...files);
    if (unreadable) warnings.push('无法读取 ' + unreadable + ' 个子文件夹，已跳过。请检查连接和读取权限后重新扫描。');
    let invalid = 0;
    for (const filename of catalogs) if (!await loadCatalog(filename)) invalid++;
    for (const relative of managed) {
      try { await addLibrary(relative); }
      catch { warnings.push(brokenLibrary); }
    }
    if (invalid) warnings.push('无法验证 ' + invalid + ' 份 plugin-catalog-v3.json，已忽略。请重新下载官方签名清单。');
    return { byHash, sizes, warnings, names, members };
  }

  async function inspect(folder, filename, catalog, allPlatforms = false) {
    let bytes;
    try { bytes = await readSourceFile(path.join(folder, filename), archiveLimit, catalog.sizes); }
    catch (error) {
      if (error.code) throw new Error('无法读取插件包，请检查文件和读取权限后重新扫描。');
      throw error;
    }
    const hash = digest(bytes);
    const match = catalog.members?.get(filename) ?? catalog.byHash.get(hash);
    if (!match || match.plugin.sha256 !== hash || match.plugin.size !== bytes.length) throw new Error(unknown);
    if (match.conflict) throw new Error('插件包与已有的同版本官方清单冲突。');
    if (!supportedPlugin(match.plugin)) {
      if (!match.plugin.platforms?.some(platform => platform !== 'all' && supportedPluginFor(match.plugin, platform)))
        throw new Error('当前 DevKit 不支持此插件版本。');
      if (!allPlatforms) return;
    }
    return { ...match, bytes };
  }

  async function scanFolder(folder, sharing, leases, collect = false) {
    if (!folder) return { folder, packages: [] };
    const catalog = await source(folder, undefined, undefined, leases);
    const cache = readCache() ?? null;
    const installed = new Map(sharing || collect ? [] : list().map(item => [item.id, item]));
    const best = new Map(), problems = [], incomplete = new Set();
    let otherPlatforms = 0, removed = 0;
    for (const filename of catalog.names.sort()) {
      let found;
      try {
        found = await inspect(folder, filename, catalog, sharing);
        if (!found) { otherPlatforms++; continue; }
        const { plugin } = found;
        const state = availability(plugin,found.target,cache);
        if (state === 'withdrawn' && (sharing || collect || found.target)) {
          if (found.group) incomplete.add(found.group);
          removed++;
          continue;
        }
        offer(best, installed, filename, plugin, sharing && found.proof, state);
      } catch (error) {
        problems.push({ filename, problem: error.message });
        const member = catalog.members.get(filename);
        if (member && !found) incomplete.add(member.group);
      }
    }
    for (const group of incomplete) for (const item of group.after) best.delete(item.id);
    if (collect) return { best, catalog };
    if (incomplete.size) catalog.warnings.push('有 ' + incomplete.size + ' 组插件不完整，请重新下载整库。');
    // Historical receipts for a replaced provider must not move the current
    // version behind its dependants. Rank the chosen bytes, not just the ID.
    const order = new Map([...catalog.byHash.keys()].map((hash, i) => [hash, i]));
    const verified = [...best.values()].sort((a, b) => order.get(a.plugin.sha256) - order.get(b.plugin.sha256));
    if (sharing) return {
      folder, ...sharingGuard(verified,catalog,cache), receipts: [...new Set(verified.map(item => item.proof))],
      packages: verified.map(({ filename, plugin }) => ({ filename, sha256: plugin.sha256 })),
    };
    describeGroups?.(verified.filter(row => row.display.listing !== 'withdrawn'));
    const packages = [...verified.map(({ filename, display }) => ({ filename, plugin: display })), ...problems];
    if (otherPlatforms) catalog.warnings.push('已忽略 ' + otherPlatforms + ' 个适用于其他平台的插件包。');
    if (removed) catalog.warnings.push('已忽略 ' + removed + ' 个已下架的插件包。');
    if (!incomplete.size && catalog.names.length > packages.length + otherPlatforms + removed) catalog.warnings.push('同一插件有多个可用包，仅显示最高版本。');
    return { folder, packages, warning: catalog.warnings.join(' ') || undefined };
  }

  const releaseAll = leases => Promise.all(leases.map(lease => lease.release()));
  async function scanOffline() {
    const leases = [];
    try { return await scanFolder(await offlineFolder(), false, leases); }
    finally { await releaseAll(leases); }
  }

  // Resolve peers from the same verified source, never from a renderer path,
  // another library or an implicit online fallback. The store only invokes
  // this for a linked change to an existing installation.
  async function folderGroup(folder, filename, selected, leases, catalog) {
    if (await offlineFolder() !== folder) throw new Error(changed);
    // The managed library already has an authenticated, complete membership
    // list. Only arbitrary media need a discovery pass for renamed archives.
    let best = new Map();
    if (catalog.members?.has(filename)) {
      const cache = readCache() ?? null;
      for (const [file, {plugin,target}] of catalog.members) {
        if (supportedPlugin(plugin) && availability(plugin,target,cache) !== 'withdrawn') best.set(plugin.id, { filename:file, plugin });
      }
    } else ({ best, catalog } = await scanFolder(folder, false, leases, true));
    if (best.get(selected.id)?.plugin.sha256 !== selected.sha256) throw new Error(changed);
    const used = new Map([[filename,selected]]);
    async function read(name, plugin, inventory) {
      await checkPath(folder, name);
      const found = await inspect(folder, name, inventory);
      if (found?.plugin.id !== plugin.id || found.plugin.sha256 !== plugin.sha256) throw new Error(changed);
      checkListing(plugin,inventory.members.get(name));
      return { bytes:found.bytes, plugin:found.plugin, proof:found.proof };
    }
    return {
      plugins: Array.from(best.values(), row => row.plugin),
      async load(item) {
        const row = best.get(item.id);
        if (!row || item.sha256 !== row.plugin.sha256 || await offlineFolder() !== folder) throw new Error(changed);
        const result = await read(row.filename, row.plugin, catalog);
        used.set(row.filename, row.plugin);
        return result;
      },
      async check() {
        if (await offlineFolder() !== folder) throw new Error(changed);
        const live = await source(folder, undefined, undefined, leases);
        const files = new Set(live.names);
        for (const [name, plugin] of used) {
          if (!files.has(name) || catalog.members.get(name)?.libraryDigest !== live.members.get(name)?.libraryDigest)
            throw new Error(changed);
          await read(name, plugin, live);
        }
        if (await offlineFolder() !== folder) throw new Error(changed);
      },
    };
  }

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
    const leases = [];
    try {
      const catalog = await source(folder, sha256, filename, leases);
      const found = await inspect(folder, filename, catalog);
      const selected = catalog.members?.get(filename);
      if (selected) for (const member of selected.group.after) {
        if (member.sha256 === sha256) continue;
        const bytes = await readSourceFile(path.join(selected.directory, selected.moved.get(member.sha256) ?? libraryPath(member)), member.size)
          .catch(() => { throw new Error(brokenLibrary); });
        if (bytes.length !== member.size || digest(bytes) !== member.sha256) throw new Error(brokenLibrary);
      }
      if (!found) throw new Error('此插件包不适用于当前平台。');
      const { bytes, plugin, proof } = found;
      if (plugin.id !== id || plugin.sha256 !== sha256 || await offlineFolder() !== folder) throw new Error(changed);
      const check = () => {
        checkListing(plugin,selected,expected);
        if (selected) {
          const cache = readCache() ?? null;
          if (selected.group.after.some(p => availability(p,selected.target,cache) === 'withdrawn'))
            throw new Error(withdrawn);
        }
      };
      check();
      const historical = !selected && listing(plugin,readCache() ?? null) === 'withdrawn';
      return await activate(bytes, plugin, proof, false, 'folder', expected,
        () => historical ? undefined : folderGroup(folder, filename, plugin, leases, catalog), check);
    } finally { await releaseAll(leases); }
  }

  // Upgrades keep the advertised files pinned until refresh. A withdrawal
  // invalidates the old index immediately, including requests from clients
  // that read the index before the synchronization in another process.
  function sharingGuard(rows, catalog, cache) {
    const roots = new Map(), denied = new Set();
    const advertised = rows.map(({filename,plugin}) => {
      const row = catalog.members.get(filename);
      if (row && !roots.has(row.directory)) roots.set(row.directory, { key:row.stamp, target:row.target, retired:row.retired });
      return { plugin, group:row?.group, root: row && roots.get(row.directory) };
    });
    let stale = false, invalid = false, checking;
    function restrict(current) {
      for (const { plugin, group, root } of advertised) {
        if (denied.has(plugin.sha256)) continue;
        if (root?.retired.has(plugin.id) || root?.active && !member(root.active,plugin) ||
            availability(plugin,root?.target,current) === 'withdrawn')
          for (const item of group?.after ?? [plugin]) denied.add(item.sha256);
      }
      cache = current;
    }
    async function refresh() {
      let changed = false;
      for (const [folder,root] of roots) {
        let key = libraryStamp(folder);
        if (key === root.key) continue;
        // A normal atomic publication can replace the marker and root while
        // this read is in flight. Retry only when the on-disk generation moved.
        let live;
        for (let attempt=0;attempt<3;attempt++) {
          try { live = await readManagedLibrary(folder,publicKey,verifiedRoot); }
          catch (error) { if (libraryStamp(folder) === key) throw error; }
          const after = libraryStamp(folder);
          if (after === key && live?.active) break;
          live = undefined;
          key = after;
        }
        if (!live) throw new Error(brokenLibrary);
        const before = root.target.source.head, after = live.target.source.head;
        // Across processes a listener may have missed an entire withdrawal
        // followed by a higher version. Require a new explicit share snapshot
        // whenever the intervening signed generations cannot be established.
        if (after.sequence > before.sequence + 1 || after.sequence < before.sequence ||
            after.sequence === before.sequence && after.signature !== before.signature)
          throw new Error(brokenLibrary);
        stale = true;
        Object.assign(root, { key, target:live.target, active:live.active });
        changed = true;
      }
      const current = readCache() ?? null;
      if (changed || current !== cache) restrict(current);
    }
    return {
      async authorize(hash) {
        if (invalid) return false;
        checking ??= refresh().finally(() => { checking = undefined; });
        try { await checking; }
        catch { invalid = true; return false; }
        return hash ? !denied.has(hash) : !denied.size;
      },
      needsRefresh() {
        const current = readCache() ?? null;
        try {
          if (current !== cache) restrict(current);
          for (const [folder,root] of roots) if (libraryStamp(folder) !== root.key) return true;
        }
        catch { invalid = true; }
        return invalid || stale || !!denied.size;
      },
    };
  }

  // Pin sharing to the folder explicitly confirmed by the owner. A separate CLI
  // process can change the preference, but cannot redirect a running listener.
  const folderChanged = '离线文件夹已变更，请停止共享并重新选择要共享的文件夹。';
  const server = createPluginLibraryServer({
    publicKey,
    async getIndex(folder) {
      if (!folder || folder !== await offlineFolder()) throw new Error(folderChanged);
      const leases = [];
      try {
        const result = await scanFolder(folder, true, leases);
        if (folder !== await offlineFolder()) throw new Error(folderChanged);
        return { ...result, release: () => releaseAll(leases),
          needsRefresh: () => leases.some(lease => lease.needsRefresh()) || result.needsRefresh() };
      } catch (error) { await releaseAll(leases); throw error; }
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
    const cache = readCache() ?? null;
    const installed = new Map(list().map(item => [item.id, item]));
    const best = new Map(), problems = [];
    let skipped = 0;
    for (const hash of index.hashes) {
      const { plugin, proof, conflict } = catalog.byHash.get(hash);
      const { filename } = plugin;
      if (!supportedPlugin(plugin)) { skipped++; continue; }
      try {
        if (conflict) throw new Error('插件包与已有的同版本官方清单冲突。');
        offer(best, installed, filename, plugin, proof, listing(plugin,cache));
      } catch (error) { problems.push({ filename, problem: error.message }); }
    }
    describeGroups?.([...best.values()].filter(row => row.display.listing !== 'withdrawn'));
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
    const changed = '共享插件库已变化，请重新读取后再安装。';
    const loaded = new Set();
    function check() {
      if (selection !== current) throw new Error(changed);
      const cache = readCache() ?? null;
      for (const plugin of loaded) if (listing(plugin,cache) === 'withdrawn') throw new Error(withdrawn);
    }
    async function load(plugin) {
      const row = current.best.get(plugin.id);
      if (selection !== current || !row || row.plugin.sha256 !== plugin.sha256) throw new Error(changed);
      checkListing(row.plugin);
      const bytes = await fetchLibraryPackage(address, plugin.sha256, row.plugin.size, current.snapshot, current.request.signal);
      if (selection !== current) throw new Error(changed);
      checkListing(row.plugin);
      loaded.add(row.plugin);
      return { bytes, plugin:row.plugin, proof:row.proof };
    }
    const { bytes } = await load(item.plugin);
    return activate(bytes, item.plugin, item.proof, false, 'lan', expected, async () => ({
      plugins: Array.from(current.best.values()).filter(row=>row.display.listing !== 'withdrawn').map(row=>row.plugin), load,
      async check() {
        if (selection !== current) throw new Error(changed);
        const live = await fetchLibraryHead(address, current.request.signal);
        if (selection !== current || live.address !== current.address || live.snapshot !== current.snapshot)
          throw new Error(changed);
        check();
      },
    }), check);
  }
  const library = { start, status: server.status, refresh: server.refresh, stop: server.stop, scan, install, disconnect };
  return { setOfflineFolder, clearOfflineFolder, offlineFolder, scanOffline, installOffline, library };
}
