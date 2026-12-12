import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
import { isDeepStrictEqual } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, watch } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { atomicFile } from './atomic-file.mjs';
import { acquireProjectLock } from './project-lock.mjs';
import { downloadPluginLibrary } from './plugin-download.mjs';
import { createOfflineSource } from './offline-plugins.mjs';

import { workspaceIds, supportedPlugin, validateCatalog, compareVersion, archiveLimit, catalogLimit, catalogUrl, fetchBytes } from './plugin-catalog.mjs';

const appRoot = fileURLToPath(new URL('../', import.meta.url));
const searchAssets = ['worker.js', 'ort.mjs', 'ort.wasm', 'action-vectors.json',
  ...['config.json','tokenizer_config.json','tokenizer.json','onnx/model_quantized.onnx'].map(name => 'bge-small-zh-v1.5/' + name)];
const publicFiles = {
  ...Object.fromEntries([...workspaceIds].map(id => [id, ['documents','git'].includes(id) ? ['ui.js','ui.css'] : ['ui.js']])),
  'project-archive': ['ui.js','ui.css'],
  mermaid: ['mermaid.min.js'],
  'project-todos': ['ui.js', 'ui.css', 'todo-text.js'],
};

function requiredFiles(plugin) {
  if (workspaceIds.has(plugin.id)) return publicFiles[plugin.id];
  if (plugin.id === 'project-archive') return ['ui.js', 'ui.css', 'server/project-archive.mjs'];
  if (plugin.id === 'linux-manual') return ['manual.json'];
  if (plugin.id === 'mock-data') return ['tool.js', 'server/mock-service.mjs', 'package.json'];
  if (plugin.kind === 'driver') return ['server/driver.mjs', 'server/serial.cjs', 'server/binding.node',
    ...(plugin.id.includes('-linux-') ? ['server/binding-musl.node'] : [])];
  if (plugin.apiVersion === 4) return ['server/driver.mjs'];
  if (plugin.capability === 'tool-worker-v1') return ['tool.js'];
  if (plugin.apiVersion === 2) return searchAssets;
  if (plugin.kind === 'runtime') return ['runtime.gz'];
  if (plugin.id === 'project-todos') return ['ui.js', 'ui.css', 'server/todo-lists.mjs', 'shared/todo-text.mjs'];
  return publicFiles[plugin.id];
}

// A valid installation marker can outlive a damaged or missing package directory.
function checkFiles(directory, plugin) {
  if (!lstatSync(directory).isDirectory()) throw new Error('插件目录无效。');
  for (const name of ['plugin.json', ...requiredFiles(plugin)]) {
    const file = lstatSync(path.join(directory, name), { throwIfNoEntry: false });
    if (!file?.isFile() || !file.size) throw new Error('插件缺少必要文件。');
  }
  const manifest = JSON.parse(readFileSync(path.join(directory, 'plugin.json'), 'utf8'));
  if (['id', 'version', 'name', 'category', 'categoryName', 'kind', 'capability', 'apiVersion', 'platforms', 'tools', 'contributes']
    .some(key => !isDeepStrictEqual(manifest[key], plugin[key]))) throw new Error('插件清单与当前官方目录不匹配。');
}

function complete(directory, plugin) {
  try { checkFiles(directory, plugin); return true; }
  catch { return false; }
}

function safeMember(name) {
  return typeof name === 'string' && name.length <= 240 && name.split('/').every(part =>
    /^[a-zA-Z0-9_@-][a-zA-Z0-9_.@-]*$/.test(part) && !part.endsWith('.') &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}

async function unpack(bytes, destination, plugin) {
  const { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
  const names = new Set();
  let total = 0;
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      const name = entry.filename, key = name.toLowerCase();
      total += entry.uncompressedSize;
      if (!safeMember(name) || entry.directory || entry.encrypted || names.has(key) || names.size >= 150 ||
          total > 160 * 1024 * 1024 || (entry.unixMode & 0o170000) && (entry.unixMode & 0o170000) !== 0o100000)
        throw new Error('插件包含不支持的文件。');
      names.add(key);
      const file = path.join(destination, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, await entry.getData(new Uint8ArrayWriter(), { checkSignature: true }), { flag: 'wx', mode: 0o600 });
    }
  } finally { await reader.close(); }
  checkFiles(destination, plugin);
}

// All discovery paths require a verified catalog and a compatible host adapter.
export function createOfficialPluginStore({ directory, catalogFile, devPackages, publicKey, fetchPackage = fetch }) {
  directory = path.resolve(directory);
  let baseline, watcher, refreshTimer, lastCache, cached;
  const listeners = new Set();
  const cachePath = path.join(directory, 'catalog.json');
  const marker = id => path.join(directory, id + '.json');
  const entries = () => allEntries().filter(supportedPlugin);
  function readBaseline() {
    if (!baseline) {
      const source = JSON.parse(readFileSync(catalogFile, 'utf8'));
      validateCatalog(source, publicKey);
      baseline = source;
    }
    return baseline;
  }
  function allEntries() { return readBaseline().plugins; }
  function discovered(proof = readCache()) {
    const known = new Map(entries().map(p => [p.id, p]));
    for (const p of proof?.plugins || []) if (supportedPlugin(p) && !known.has(p.id)) known.set(p.id, p);
    // Keep offline installs manageable even after the cached catalog is removed or superseded.
    if (existsSync(directory)) for (const name of readdirSync(directory)) {
      const id = name.match(/^([a-z][a-z0-9-]{0,63})\.json$/)?.[1];
      if (!id || id === 'catalog' || known.has(id)) continue;
      try {
        const data = state({ id });
        const plugin = validateCatalog(data.proof, publicKey).find(p => supportedPlugin(p) && p.id === id && p.sha256 === data.sha256);
        if (plugin) known.set(id, plugin);
      } catch { /* An unverified marker cannot register a plugin. */ }
    }
    return known;
  }
  function baseEntry(id) {
    const item = entries().find(plugin => plugin.id === id) || discovered().get(id);
    if (!item) throw new Error('当前版本未收录此官方插件。');
    return item;
  }
  function readCache() {
    try {
      const text = readFileSync(cachePath, 'utf8');
      if (lastCache !== text) {
        const proof = JSON.parse(text);
        validateCatalog(proof, publicKey);
        lastCache = text;
        cached = proof;
      }
      return cached;
    } catch { return undefined; } // Missing or damaged local cache cannot authorize new code.
  }
  function state(plugin, writing = false) {
    try {
      const data = JSON.parse(readFileSync(marker(plugin.id), 'utf8'));
      if (typeof data?.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(data.sha256) ||
          !['enabled', 'disabled'].includes(data.status)) return { status: 'incompatible' };
      return data;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      if (writing && !(error instanceof SyntaxError)) throw error;
      return { status: 'incompatible' };
    }
  }
  function signedEntry(plugin, data) {
    if (!data?.sha256) return;
    if (plugin.sha256 === data.sha256) return plugin;
    if (data.proof) {
      try {
        return validateCatalog(data.proof, publicKey).find(item => supportedPlugin(item) && item.id === plugin.id && item.sha256 === data.sha256);
      } catch { return undefined; }
    }
  }
  function usable(entry) {
    return entry && complete(path.join(directory, entry.id, entry.sha256), entry) ? entry : undefined;
  }
  function resolve(plugin, proof = readCache()) {
    const data = state(plugin);
    const marked = signedEntry(plugin, data);
    const installed = usable(marked);
    const available = proof?.plugins.find(p => p.id === plugin.id && supportedPlugin(p));
    let latest = plugin;
    for (const item of [marked, available]) {
      if (item && (compareVersion(item.version, latest.version) > 0 || (item === available && item.sha256 === latest.sha256 && item.category))) latest = item;
    }
    const status = !data ? 'available' : installed ? data.status : 'incompatible';
    return { latest, installed, status, proof: latest === available ? proof : latest === marked ? data.proof : undefined };
  }
  function snapshot() {
    const activePackages = [];
    const cache = readCache();
    // list() also covers local installations, but the online view must follow
    // the last verified remote catalog, including removals.
    const online = new Map(cache?.plugins.filter(supportedPlugin).map(p => [p.id, p.sha256]));
    const plugins = [...discovered(cache).values()].map(plugin => {
      const { latest, installed, status } = resolve(plugin, cache);
      if (status === 'enabled') activePackages.push(installed);
      return { ...latest, online: online.get(latest.id) === latest.sha256, status, installedVersion: installed?.version, installedSha256: installed?.sha256,
        updateAvailable: !!installed && compareVersion(latest.version, installed.version) > 0 };
    });
    // Bind to the verified version in use, never the newer online listing.
    const revisions = Object.fromEntries(activePackages.map(p => [p.id, p.sha256]));
    const styles = activePackages.filter(p => publicFiles[p.id]?.includes('ui.css')).map(p => p.id);
    return { plugins, revisions, styles, registry: createPluginRegistry(activePackages) };
  }
  function list() { return snapshot().plugins; }
  function current(id) {
    if (!existsSync(catalogFile)) return;
    const base = baseEntry(id), data = state(base);
    return data?.status === 'enabled' ? usable(signedEntry(base, data)) : undefined;
  }
  function has(id) { return !!current(id); }
  function file(id, name) {
    const plugin = current(id);
    if (!plugin) throw new Error('请先安装并启用「' + baseEntry(id).name + '」。');
    if (!safeMember(name)) throw new Error('插件文件名无效。');
    return path.join(directory, id, plugin.sha256, name);
  }
  async function refreshCatalog() {
    try {
      const bytes = await fetchBytes(fetchPackage, catalogUrl, catalogLimit, 15000);
      const proof = JSON.parse(bytes.toString('utf8'));
      validateCatalog(proof, publicKey);
      await locked('catalog', async () => {
        const before = [...list(), ...allEntries(), ...(readCache()?.plugins ?? [])];
        for (const next of proof.plugins) {
          for (const old of before) {
            if (old.id !== next.id) continue;
            const order = compareVersion(next.version, old.version);
            if (order < 0 || (order === 0 && next.sha256 !== old.sha256)) throw new Error('发现过期或版本冲突的插件清单。');
          }
        }
        await atomicFile(cachePath, JSON.stringify(proof));
      });
      notify();
      return proof;
    } catch (error) { throw new Error('检查插件更新失败，已保留原有版本。' + error.message); }
  }
  async function check() {
    await refreshCatalog();
    return list();
  }
  async function downloadAll(destination, progress = () => {}) {
    if (typeof destination !== 'string' || !path.isAbsolute(destination)) throw new Error('请选择插件库保存位置。');
    return downloadPluginLibrary(destination, await refreshCatalog(), fetchPackage, progress);
  }
  const notify = () => { for (const listener of listeners) listener(); };
  function onChange(listener) {
    listeners.add(listener);
    // Command-line management can run alongside the standalone host.
    if (!watcher) void mkdir(directory, { recursive: true }).then(() => {
      if (watcher || !listeners.size) return;
      watcher = watch(directory, { persistent: false, recursive: true }, (_event, name) => {
        if (name && /^[^\\/]+\.json$/.test(name)) return notify();
        // A file can also disappear without a CLI change to its marker. Ignore
        // temporary extraction folders, leases and lock files.
        if (name && !/^[a-z0-9-]+(?:[\\/][a-f0-9]{64}(?:[\\/]|$)|$)/.test(name)) return;
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(notify, 100).unref();
      });
      watcher.on('error', () => { watcher?.close(); watcher = undefined; });
    }).catch(() => {});
    return () => { listeners.delete(listener); if (!listeners.size) { clearTimeout(refreshTimer); watcher?.close(); watcher = undefined; } };
  }
  async function locked(id, fn) {
    const control = path.join(directory, id);
    let release;
    for (let n = 0; !release; n++) {
      try { release = await acquireProjectLock(control); }
      catch (error) { if (n >= 100 || !/锁|另一实例/.test(error.message)) throw error; await delay(30); }
    }
    try { return await fn(control); } finally { await release(); }
  }
  async function withPlugin(id, fn) {
    baseEntry(id);
    const lease = await locked(id, async control => {
      if (!has(id)) throw new Error('请先启用「' + baseEntry(id).name + '」。');
      const name = path.join(control, 'use-' + process.pid + '-' + randomUUID());
      await writeFile(name, '', { flag: 'wx' });
      return name;
    });
    try { return await fn(); } finally { await unlink(lease); }
  }
  async function ensureIdle(control) {
    for (const name of await readdir(control)) {
      const pin = /^use-(\d+)-[a-f0-9-]+$/.exec(name);
      if (!pin) continue;
      try { process.kill(Number(pin[1]), 0); }
      catch (error) {
        if (error.code === 'ESRCH') { await rm(path.join(control, name), { force: true }); continue; }
      }
      throw new Error('插件正在处理任务，完成后可重试。');
    }
  }
  async function activate(bytes, plugin, proof, updating = false, source = 'online') {
    if (bytes.length !== plugin.size || createHash('sha256').update(bytes).digest('hex') !== plugin.sha256)
      throw new Error('插件校验失败，请重新下载与当前 DevKit 版本匹配的官方插件包。');
    return locked(plugin.id, async control => {
      const previous = state(plugin, true), dest = path.join(control, plugin.sha256);
      const installed = signedEntry(discovered().get(plugin.id) || plugin, previous);
      const intact = complete(dest, plugin);
      if (updating && !previous) throw new Error('插件已卸载。');
      // A second window or CLI may have installed (and disabled) this package since the scan.
      if ((source === 'folder' || source === 'lan') && installed?.sha256 === plugin.sha256 && intact) return plugin.id;
      if (installed && (compareVersion(plugin.version, installed.version) < 0 ||
          plugin.version === installed.version && plugin.sha256 !== installed.sha256)) throw new Error('不能覆盖已安装的同版或更新版本。');
      if (!intact || (previous && previous.sha256 !== plugin.sha256)) await ensureIdle(control);
      if (!intact) {
        const temp = await mkdtemp(path.join(control, '.install-'));
        try {
          await unpack(bytes, temp, plugin);
          // Only replace an incomplete extraction after its replacement passes all checks.
          if (existsSync(dest)) await rm(dest, { recursive: true, force: true, maxRetries: 3 });
          // Antivirus scanners can briefly hold the extracted files on Windows.
          for (let n = 0; ; n++) {
            try { await rename(temp, dest); break; }
            catch (error) {
              if (process.platform !== 'win32' || n >= 8 || !['EPERM','EBUSY','EACCES'].includes(error.code)) throw error;
              await delay(35 * (n + 1));
            }
          }
        }
        finally { await rm(temp, { recursive: true, force: true }); }
      }
      const repair = !intact && installed?.sha256 === plugin.sha256;
      const offlineUpdate = installed && source !== 'online' && installed.sha256 !== plugin.sha256;
      const disabled = previous?.status === 'disabled' && (updating || repair || offlineUpdate);
      await atomicFile(marker(plugin.id), JSON.stringify({ sha256: plugin.sha256, proof, status: disabled ? 'disabled' : 'enabled' }));
      if (previous?.sha256 && previous.sha256 !== plugin.sha256) await rm(path.join(control, previous.sha256), { recursive: true, force: true }).catch(() => {});
      notify();
      return plugin.id;
    });
  }
  async function readLocal(filename) {
    const info = await stat(filename);
    if (!info.isFile() || info.size > archiveLimit) throw new Error('选择的文件超过插件大小上限或不是普通文件。');
    return readFile(filename);
  }
  async function importFile(filename) {
    if (path.extname(filename).toLowerCase() !== '.devkit-plugin') throw new Error('请选择 .devkit-plugin 官方插件包。');
    const bytes = await readLocal(filename);
    const digest = createHash('sha256').update(bytes).digest('hex');
    const base = entries().find(item => item.sha256 === digest);
    if (base) return activate(bytes, base, undefined, false, 'import');
    const proof = readCache();
    const match = catalog => catalog?.plugins.find(item => supportedPlugin(item) && item.sha256 === digest);
    const cached = match(proof);
    if (cached) return activate(bytes, cached, proof, false, 'import');
    const sibling = path.join(path.dirname(filename), 'official-plugins.json');
    if (existsSync(sibling)) {
      if ((await stat(sibling)).size > catalogLimit) throw new Error('官方插件清单过大。');
      const offline = JSON.parse(await readFile(sibling, 'utf8'));
      validateCatalog(offline, publicKey);
      const found = match(offline);
      if (found) return activate(bytes, found, offline, false, 'import');
    }
    throw new Error('插件校验失败。离线更新请将匹配的 official-plugins.json 和插件包放在同一目录。');
  }
  async function install(id, updating = false, onlineOnly = false) {
    const { latest: plugin, proof, status, installed } = resolve(baseEntry(id));
    if (onlineOnly && !readCache()?.plugins.some(p => p.id === id && p.sha256 === plugin.sha256 && supportedPlugin(p)))
      throw new Error('在线库已变化，请重新检查更新。');
    if (updating && status === 'available') throw new Error('插件尚未安装。');
    if (updating && plugin.sha256 === installed?.sha256) return id;
    if (devPackages) {
      const local = path.join(devPackages, plugin.filename);
      if (existsSync(local)) return activate(await readLocal(local), plugin, proof, updating);
    }
    let bytes;
    try { bytes = await fetchBytes(fetchPackage, plugin.url, plugin.size, 180000); }
    catch (error) { throw new Error('下载「' + plugin.name + '」失败，请重试或离线导入。' + error.message); }
    return activate(bytes, plugin, proof, updating);
  }
  async function change(id, action) {
    const plugin = baseEntry(id);
    if (!['enable', 'disable', 'uninstall'].includes(action)) throw new Error('未知插件操作。');
    return locked(id, async control => {
      const previous = state(plugin, true);
      if (!previous) throw new Error('插件尚未安装。');
      await ensureIdle(control);
      if (action === 'uninstall') {
        await unlink(marker(id));
        if (previous.sha256) await rm(path.join(control, previous.sha256), { recursive: true, force: true });
      } else {
        if (!usable(signedEntry(plugin, previous))) throw new Error('请安装与当前 DevKit 匹配的插件版本。');
        await atomicFile(marker(id), JSON.stringify({ ...previous, status: action === 'enable' ? 'enabled' : 'disabled' }));
      }
      notify();
      return id;
    });
  }
  function searchProvider() {
    if (!existsSync(catalogFile)) return;
    for (const p of discovered().values()) {
      if (p.capability !== 'task-search-v1') continue;
      const plugin = current(p.id);
      if (plugin) return plugin;
    }
  }
  function publicFile(id, name) {
    if (name === 'tool.js' && current(id)?.capability === 'tool-worker-v1') return file(id, name);
    if (searchAssets.includes(name) && current(id)?.capability === 'task-search-v1') return file(id, name);
    if (!Object.hasOwn(publicFiles, id) || !publicFiles[id].includes(name)) throw new Error('未知插件资源。');
    return file(id, name === 'todo-text.js' ? 'shared/todo-text.mjs' : name);
  }
  const offline = createOfflineSource({ directory, readBaseline, readCache, publicKey, list, activate });
  return { directory, searchProvider, list, snapshot, current, check, downloadAll, has, file, publicFile, withPlugin, install, importFile, change, onChange, ...offline };
}

export let officialPlugins;
export function configureOfficialPlugins(directory, options = {}) {
  const catalog = path.join(appRoot, 'official-plugins.json');
  officialPlugins = createOfficialPluginStore({ directory, catalogFile: catalog,
    devPackages: process.env.DEVKIT_DEV_PLUGIN_DIR, ...options });
  return officialPlugins;
}
