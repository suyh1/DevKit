import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, watch } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { atomicFile } from './atomic-file.mjs';
import { acquireProjectLock } from './project-lock.mjs';

const appRoot = fileURLToPath(new URL('../', import.meta.url));
const archiveLimit = 80 * 1024 * 1024;
const publishBase = 'https://github.com/suyh1/DevKit/releases/download/official-plugins/';
const publicFiles = {
  mermaid: ['mermaid.min.js'],
  'project-todos': ['ui.js', 'ui.css'],
};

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
  const manifest = JSON.parse(await readFile(path.join(destination, 'plugin.json'), 'utf8'));
  if (manifest.id !== plugin.id || manifest.version !== plugin.version) throw new Error('插件清单与当前官方目录不匹配。');
}

// Only the catalogue delivered with this copy of DevKit can authorize executable bytes.
export function createOfficialPluginStore({ directory, catalogFile, devPackages, fetchPackage = fetch }) {
  directory = path.resolve(directory);
  let catalog, watcher;
  const listeners = new Set();
  function entries() {
    if (catalog) return catalog;
    const parsed = JSON.parse(readFileSync(catalogFile, 'utf8'));
    if (!Array.isArray(parsed.plugins) || !parsed.plugins.every(item =>
      /^[a-z][a-z0-9-]*$/.test(item.id) && /^[0-9a-f]{64}$/.test(item.sha256) &&
      /^[a-zA-Z0-9_.-]+\.devkit-plugin$/.test(item.filename) &&
      Number.isSafeInteger(item.size) && item.size > 0 && item.size <= archiveLimit &&
      item.url === publishBase + item.filename)) throw new Error('官方插件目录无效。');
    catalog = parsed.plugins;
    return catalog;
  }
  function entry(id) {
    const result = entries().find(item => item.id === id);
    if (!result) throw new Error('当前版本未收录此官方插件。');
    return result;
  }
  const marker = id => path.join(directory, id + '.json');
  function state(plugin) {
    try {
      const data = JSON.parse(readFileSync(marker(plugin.id), 'utf8'));
      if (!/^[0-9a-f]{64}$/.test(data.sha256) || !['enabled', 'disabled'].includes(data.status)) throw new Error('插件状态无效。');
      return data;
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  const status = (plugin, data) => !data ? 'available' : data.sha256 !== plugin.sha256 ? 'incompatible' : data.status;
  function list() {
    return entries().map(plugin => ({ ...plugin, status: status(plugin, state(plugin)) }));
  }
  function has(id) {
    if (!existsSync(catalogFile)) return false;
    const plugin = entry(id);
    return status(plugin, state(plugin)) === 'enabled';
  }
  function file(id, name) {
    const plugin = entry(id);
    if (!has(id)) throw new Error('请先安装并启用「' + plugin.name + '」。');
    if (!safeMember(name)) throw new Error('插件文件名无效。');
    return path.join(directory, id, plugin.sha256, name);
  }
  const notify = () => { for (const listener of listeners) listener(); };
  function onChange(listener) {
    listeners.add(listener);
    // Command-line management can run alongside the standalone host.
    if (!watcher) void mkdir(directory, { recursive: true }).then(() => {
      if (watcher || !listeners.size) return;
      watcher = watch(directory, { persistent: false }, (_event, name) => {
        if (name && name.endsWith('.json')) notify();
      });
      watcher.on('error', () => { watcher?.close(); watcher = undefined; });
    }).catch(() => {});
    return () => { listeners.delete(listener); if (!listeners.size) { watcher?.close(); watcher = undefined; } };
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
    entry(id);
    const lease = await locked(id, async control => {
      if (!has(id)) throw new Error('请先启用「' + entry(id).name + '」。');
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
  async function activate(bytes, plugin) {
    if (bytes.length !== plugin.size || createHash('sha256').update(bytes).digest('hex') !== plugin.sha256)
      throw new Error('插件校验失败，请重新下载与当前 DevKit 版本匹配的官方插件包。');
    return locked(plugin.id, async control => {
      const previous = state(plugin), dest = path.join(control, plugin.sha256);
      if (previous && previous.sha256 !== plugin.sha256) await ensureIdle(control);
      if (!existsSync(dest)) {
        const temp = await mkdtemp(path.join(control, '.install-'));
        try { await unpack(bytes, temp, plugin); await rename(temp, dest); }
        finally { await rm(temp, { recursive: true, force: true }); }
      }
      await atomicFile(marker(plugin.id), JSON.stringify({ sha256: plugin.sha256, status: 'enabled' }));
      if (previous && previous.sha256 !== plugin.sha256) await rm(path.join(control, previous.sha256), { recursive: true, force: true });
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
    const plugin = entries().find(item => item.sha256 === digest);
    if (!plugin) throw new Error('插件校验失败。请选择适用于当前 DevKit 版本的官方插件包。');
    return activate(bytes, plugin);
  }
  async function install(id) {
    const plugin = entry(id);
    if (devPackages) {
      const local = path.join(devPackages, plugin.filename);
      if (existsSync(local)) return activate(await readLocal(local), plugin);
    }
    const chunks = [];
    let length = 0;
    try {
      const result = await fetchPackage(plugin.url, { signal: AbortSignal.timeout(180000) });
      if (!result.ok || !result.body) throw new Error('HTTP ' + result.status);
      for await (const chunk of result.body) {
        length += chunk.byteLength;
        if (length > plugin.size) throw new Error('下载内容超过官方插件大小');
        chunks.push(chunk);
      }
    } catch (error) { throw new Error('下载「' + plugin.name + '」失败，请重试或离线导入。' + error.message); }
    return activate(Buffer.concat(chunks, length), plugin);
  }
  async function change(id, action) {
    const plugin = entry(id);
    if (!['enable', 'disable', 'uninstall'].includes(action)) throw new Error('未知插件操作。');
    return locked(id, async control => {
      const previous = state(plugin);
      if (!previous) throw new Error('插件尚未安装。');
      await ensureIdle(control);
      if (action === 'uninstall') {
        await unlink(marker(id));
        await rm(path.join(control, previous.sha256), { recursive: true, force: true });
      } else {
        if (previous.sha256 !== plugin.sha256) throw new Error('请安装与当前 DevKit 匹配的插件版本。');
        await atomicFile(marker(id), JSON.stringify({ ...previous, status: action === 'enable' ? 'enabled' : 'disabled' }));
      }
      notify();
      return id;
    });
  }
  function publicFile(id, name) {
    if (!Object.hasOwn(publicFiles, id) || !publicFiles[id].includes(name)) throw new Error('未知插件资源。');
    return file(id, name);
  }
  return { directory, list, has, file, publicFile, withPlugin, install, importFile, change, onChange };
}

export let officialPlugins;
export function configureOfficialPlugins(directory, options = {}) {
  const catalog = path.join(appRoot, 'official-plugins.json');
  const packagedCatalog = existsSync(catalog);
  const sourcePackages = !packagedCatalog && existsSync(path.join(appRoot, 'scripts', 'official-plugins.mjs'))
    ? path.join(appRoot, 'artifacts', 'release-' + JSON.parse(readFileSync(path.join(appRoot, 'package.json'), 'utf8')).version) : undefined;
  officialPlugins = createOfficialPluginStore({ directory,
    catalogFile: packagedCatalog ? catalog : path.join(appRoot, 'dist', '.vite', 'official-plugins.json'),
    devPackages: process.env.DEVKIT_DEV_PLUGIN_DIR || sourcePackages, ...options });
  return officialPlugins;
}
