import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import baseline from '../official-plugins.json' with { type: 'json' };
import { archiveLimit, catalogLimit, supportedPluginFor, validateCatalog } from '../server/plugin-catalog.mjs';
import { createOfficialPluginStore } from '../server/official-plugins.mjs';
import { createPluginRegistry } from '../shared/workspace-plugins.mjs';

const platform = process.platform + '-' + process.arch;
const validName = name => typeof name === 'string' && name.length <= 64 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name);
const official = new Map(validateCatalog(baseline).map(item => [item.id, item]));
const logical = new Map();
for (const item of official.values()) {
  const id = ['driver', 'runtime'].includes(item.kind) ? item.id.slice(0, -item.platforms[0].length - 1) : item.id;
  if (!logical.has(id)) logical.set(id, []);
  logical.get(id).push(item.id);
}

function selectPackages(ids, catalog) {
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length)
    throw new Error('请指定不重复的插件 ID。');
  const expected = new Set();
  for (const id of ids) {
    if (!validName(id) || id === 'core' || (official.has(id) && !logical.has(id)))
      throw new Error('请使用插件目录 ID，不要附加平台名：' + id);
    for (const target of logical.get(id) ?? [id]) expected.add(target);
  }
  if (catalog?.schema !== 1 || !Array.isArray(catalog.plugins) || Object.hasOwn(catalog, 'signature'))
    throw new Error('需要开发构建生成的 dev-plugins.json。');
  for (const item of catalog.plugins) {
    if (!expected.delete(item?.id)) throw new Error('开发清单包含重复或未选择的插件：' + item?.id);
    if (typeof item.version !== 'string' || item.filename !== item.id + '-' + item.version + '.devkit-plugin' ||
        !Number.isSafeInteger(item.size) || item.size < 1 || item.size > archiveLimit ||
        typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256) ||
        !['name', 'description', 'category', 'url'].every(key => typeof item[key] === 'string' && item[key].trim()))
      throw new Error('开发插件文件名或元数据无效：' + item.id);
  }
  if (expected.size) throw new Error('开发清单缺少插件：' + [...expected].join(', '));
  return catalog.plugins;
}

// A development catalog can add UI or worker slots, never change a native
// adapter or silently transfer another plugin's original slots to a new owner.
async function checkOwnership(items) {
  const owners = new Map();
  for (const item of official.values()) for (const [group, names] of Object.entries(item.contributes))
    for (const name of names) owners.set(group + '.' + name, item.id);
  const desktopPages = ['core', 'home', 'favorites', 'recent', 'settings', 'plugins', 'task'];
  for (const name of [...desktopPages, ...Object.keys(createPluginRegistry([]).workspaces)])
    owners.set('workspaces.' + name, 'core');
  let builtInTools;
  for (const item of items) {
    const before = official.get(item.id);
    const worker = item.kind === 'tool' && item.apiVersion === 3 && item.capability === 'tool-worker-v1';
    const panel = item.kind === 'workspace' && item.apiVersion === 4 && item.capability === 'workspace-ui-v1';
    const mutable = worker ? 'tools' : panel ? 'workspaces' : undefined;
    const target = before?.platforms[0] ?? 'all';
    if (!mutable) {
      if (!before || !supportedPluginFor(item, target)) throw new Error('宿主不支持此插件接口：' + item.id);
      continue;
    }
    if ((before && ['kind', 'capability', 'apiVersion'].some(key => before[key] !== item[key])) ||
        !isDeepStrictEqual(item.platforms, ['all']) || !item.contributes ||
        !isDeepStrictEqual(item.tools, worker ? item.contributes.tools : undefined))
      throw new Error('开发插件接口或工具声明不匹配：' + item.id);
    const fixed = slots => Object.fromEntries(Object.entries(slots).filter(([key]) => key !== mutable));
    if (!isDeepStrictEqual(fixed(before?.contributes ?? {}), fixed(item.contributes)))
      throw new Error('不能更改其他类型的扩展点：' + item.id);
    const names = item.contributes[mutable];
    if (!Array.isArray(names) || new Set(names).size !== names.length ||
        (!names.length && before?.contributes[mutable]?.length !== 0) || !names.every(validName))
      throw new Error('开发插件入口缺失、无效或重复：' + item.id);
    for (const name of names) {
      const key = mutable + '.' + name;
      if (worker && !owners.has(key)) {
        // Only new IDs need the full built-in tool registry. Loading it via
        // the README reader does not start a listener or execute any tools.
        if (!builtInTools) {
          const { readReadmeInputs } = await import('./update-readme.mjs');
          builtInTools = new Set((await readReadmeInputs()).tools.map(tool => tool.id));
        }
        if (builtInTools.has(name)) owners.set(key, 'core');
      }
      if (owners.has(key) && owners.get(key) !== item.id)
        throw new Error('入口 ' + key + ' 已由 ' + owners.get(key) + ' 提供，不能分配给 ' + item.id);
      owners.set(key, item.id);
    }
  }
}

async function readRegular(file, limit) {
  const info = await lstat(file);
  if (!info.isFile() || info.size > limit) throw new Error('开发插件文件类型或大小无效：' + file);
  const bytes = await readFile(file);
  if (bytes.length !== info.size) throw new Error('读取期间开发插件发生变化：' + file);
  return bytes;
}

export async function prepareDevPlugins({ buildDir, sessionDir, ids, loadHost }) {
  const base = await realpath(tmpdir());
  const session = await realpath(sessionDir);
  const relative = path.relative(base, session);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) ||
      !(await lstat(sessionDir)).isDirectory())
    throw new Error('开发插件只能安装到独立的临时会话目录。');
  const packagesDir = path.join(session, 'packages'), userData = path.join(session, 'profile');
  const directory = path.join(userData, 'official-plugins');
  const catalogFile = path.join(packagesDir, 'official-plugins.json');
  const data = await readRegular(path.join(buildDir, 'dev-plugins.json'), catalogLimit);
  const allPackages = selectPackages(ids, JSON.parse(data.toString('utf8')));
  await checkOwnership(allPackages);
  const merged = new Map(official);
  for (const item of allPackages) merged.set(item.id, item);
  // Each invocation gets a fresh key pair. Never persist the private key.
  const { signedCatalog, publicKey } = await import('./plugin-fixture.mjs?' + randomUUID());
  const text = signedCatalog(...merged.values());
  validateCatalog(JSON.parse(text), publicKey);
  if (Buffer.byteLength(text) > catalogLimit) throw new Error('开发插件清单过大。');

  const filenames = new Set(allPackages.map(item => item.filename));
  for (const name of await readdir(buildDir)) {
    if (/\.devkit-plugin$/i.test(name) && !filenames.has(name)) throw new Error('开发目录中有多余的插件包：' + name);
  }
  await mkdir(packagesDir, { mode: 0o700 });
  await mkdir(userData, { mode: 0o700 });
  const write = (filename, bytes) => writeFile(filename, bytes, { flag: 'wx', mode: 0o600 });
  for (const item of allPackages) {
    const bytes = await readRegular(path.join(buildDir, item.filename), archiveLimit);
    if (bytes.length !== item.size || createHash('sha256').update(bytes).digest('hex') !== item.sha256)
      throw new Error('开发插件大小或 SHA-256 不匹配：' + item.filename);
    await write(path.join(packagesDir, item.filename), bytes);
  }
  await write(catalogFile, text);
  const host = loadHost ? await loadHost({ catalogFile, publicKey, packagesDir, allPackages })
    : { createOfficialPluginStore, supportedPluginFor };
  const plugins = [];
  for (const item of allPackages) {
    const target = item.platforms[0] === 'all' ? platform : item.platforms[0];
    if (!host.supportedPluginFor(item, target)) throw new Error('开发宿主不支持此插件契约：' + item.id);
    if (host.supportedPluginFor(item, platform)) plugins.push(item);
  }
  if (ids.includes('serial-driver') && !plugins.some(item => item.kind === 'driver'))
    throw new Error('当前平台没有可用的串口驱动：' + platform);
  const store = host.createOfficialPluginStore({
    directory, catalogFile, publicKey, devPackages: packagesDir,
    fetchPackage: async () => { throw new Error('开发插件测试不允许回退到网络下载。'); },
  });
  for (const item of plugins) await store.importFile(path.join(packagesDir, item.filename));
  const { revisions, registry } = store.snapshot();
  if (!isDeepStrictEqual(revisions, Object.fromEntries(plugins.map(item => [item.id, item.sha256]))))
    throw new Error('开发宿主实际启用的插件与本次构建不一致。');
  for (const item of plugins) for (const [group, names] of Object.entries(item.contributes)) {
    for (const name of names) {
      const owner = registry[group][name];
      // Remote Node.js packages share one capability and are picked by target.
      if (item.kind === 'runtime' && plugins.some(p => p.id === owner && p.capability === item.capability)) continue;
      if (owner !== item.id) throw new Error('开发宿主未注册入口：' + group + '.' + name);
    }
  }
  return { sessionDir: session, packagesDir, catalogFile, publicKey, userData, directory,
    plugins, allPackages, revisions, registry, staging: host.staging };
}
