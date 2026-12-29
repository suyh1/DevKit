import { entryKey } from '../shared/plugin-contract-v2.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { archiveLimit, catalogLimit, supportedPluginFor, validateCatalog } from '../server/plugin-catalog.mjs';
import { createOfficialPluginStore } from '../server/official-plugins.mjs';
import { desktopOwner } from '../shared/workspace-plugins.mjs';

const platform = process.platform + '-' + process.arch;
const validName = name => typeof name === 'string' && name.length <= 64 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name);
function selectPackages(ids, catalog, official) {
  if (catalog?.schema !== 3 || catalog.type !== 'development' || !Array.isArray(catalog.plugins) || Object.hasOwn(catalog, 'signature'))
    throw new Error('需要开发构建生成的 dev-plugins.json。');
  const logical = new Map();
  const requiredTargets = [...official.values()].filter(item => !item.platforms.includes('all'));
  for (const item of [...requiredTargets, ...catalog.plugins]) {
    if (item?.format !== 2) throw Error('旧版开发插件需要更新。');
    if (!logical.has(item.logicalId)) logical.set(item.logicalId, new Set());
    logical.get(item.logicalId).add(item.id);
  }
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length)
    throw new Error('请指定不重复的插件 ID。');
  const expected = new Set();
  for (const id of ids) {
    if (!validName(id) || id === 'core' || (official.has(id) && official.get(id).logicalId !== id))
      throw new Error('请使用插件目录 ID，不要附加平台名：' + id);
    for (const target of logical.get(id) ?? [id]) expected.add(target);
  }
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

// A reference is optional. No package can take a built-in route or another
// logical identity. A shared local name alone is not an ownership claim.
function checkOwnership(items, official) {
  for (const item of items) {
    const previous = official.get(item.id);
    if (previous && ['publisher','logicalId','kind','capability','apiVersion'].some(key => item[key] !== previous[key]))
      throw Error('宿主不支持此插件接口或身份变更：' + item.id);
    for (const group of ['tools','workspaces']) for (const slot of item.contributes?.[group] ?? []) {
      if (desktopOwner(group,slot)) throw Error('入口已由 core 提供：' + group + '/' + slot);
    }
    if (!supportedPluginFor(item,item.platforms?.[0])) throw Error('宿主不支持此插件接口或扩展点无效、重复：' + item.id);
  }
}

async function readRegular(file, limit) {
  const info = await lstat(file);
  if (!info.isFile() || info.size > limit) throw new Error('开发插件文件类型或大小无效：' + file);
  const bytes = await readFile(file);
  if (bytes.length !== info.size) throw new Error('读取期间开发插件发生变化：' + file);
  return bytes;
}

export async function prepareDevPlugins({ buildDir, sessionDir, ids, loadHost, reference, referenceKey }) {
  const official = new Map((reference ? validateCatalog(reference,referenceKey) : []).map(item=>[item.id,item]));
  const base = await realpath(tmpdir());
  const session = await realpath(sessionDir);
  const relative = path.relative(base, session);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) ||
      !(await lstat(sessionDir)).isDirectory())
    throw new Error('开发插件只能安装到独立的临时会话目录。');
  const packagesDir = path.join(session, 'packages'), userData = path.join(session, 'profile');
  const directory = path.join(userData, 'official-plugins');
  const catalogFile = path.join(packagesDir, 'plugin-catalog-v3.json');
  const data = await readRegular(path.join(buildDir, 'dev-plugins.json'), catalogLimit);
  const allPackages = selectPackages(ids, JSON.parse(data.toString('utf8')),official);
  checkOwnership(allPackages,official);
  const merged = new Map(official);
  for (const item of allPackages) merged.set(item.id, item);
  // Each invocation gets a fresh key pair. Never persist the private key.
  const { signedCatalog, onlineFixture, publicKey } = await import('./sign-fixture.mjs?' + randomUUID());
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
  await write(catalogFile + '.snapshot', JSON.stringify(onlineFixture([...merged.values()]).snapshot));
  const host = loadHost ? await loadHost({ catalogFile, publicKey, packagesDir, allPackages })
    : { createOfficialPluginStore, supportedPluginFor };
  const plugins = [];
  for (const item of allPackages) {
    const target = item.platforms[0] === 'all' ? platform : item.platforms[0];
    if (!host.supportedPluginFor(item, target)) throw new Error('开发宿主不支持此插件契约：' + item.id);
    if (host.supportedPluginFor(item, platform)) plugins.push(item);
  }
  if (allPackages.some(p=>p.kind==='driver' && !plugins.some(item=>item.kind==='driver' && item.logicalId===p.logicalId)))
    throw new Error('当前平台没有可用的驱动：' + platform);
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
      const key = entryKey(item,group,name.id ?? name);
      const owner = registry.entries?.[key]?.provider;
      // Remote Node.js packages share one capability and are picked by target.
      if (item.kind === 'runtime' && plugins.some(p => p.id === owner && p.logicalId === item.logicalId && p.publisher === item.publisher && p.capability === item.capability)) continue;
      if (owner !== item.id) throw new Error('开发宿主未注册入口：' + key);
    }
  }
  return { sessionDir: session, packagesDir, catalogFile, publicKey, userData, directory,
    plugins, allPackages, revisions, registry, staging: host.staging };
}
