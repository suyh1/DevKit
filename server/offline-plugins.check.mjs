import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { runPluginCommand } from './plugin-commands.mjs';

async function pack(version, metadata = {}, content = version) {
  const id = metadata.id || 'mermaid', zip = new JSZip();
  zip.file('plugin.json', JSON.stringify({ id, version }));
  zip.file('mermaid.min.js', content);
  const bytes = await zip.generateAsync({ type: 'nodebuffer' });
  return { bytes, item: {
    id, name: id, version, filename: id + '-' + version + '.devkit-plugin',
    sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length, ...metadata,
  } };
}

async function fixture(t, ...items) {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-nested-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const folder = path.join(root, '离线目录'), catalogFile = path.join(root, 'base.json');
  await mkdir(folder);
  await writeFile(catalogFile, signedCatalog(...items));
  const store = createOfficialPluginStore({
    catalogFile, publicKey, directory: path.join(root, 'installed'),
    fetchPackage: () => assert.fail('an offline scan must not request a package'),
  });
  await store.setOfflineFolder(folder);
  async function put(relative, content) {
    const file = path.join(folder, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
    return file;
  }
  return { folder, root, store, put };
}

test('recursive discovery combines signed catalogs across branches and selects the latest compatible release by metadata', async t => {
  const base = await pack('1.0.0'), older = await pack('1.9.0'), latest = await pack('1.10.0');
  const future = await pack('2.0.0', { apiVersion: 99 });
  const { store, put, folder } = await fixture(t, base.item);
  const filename = 'x/'.repeat(40) + '与分类无关/另存为.DEVKIT-PLUGIN';
  await put('official-plugins.json', signedCatalog(older.item));
  await put('任意目录/旧包.devkit-plugin', older.bytes);
  await put('清单/另一个子目录/official-plugins.json', signedCatalog(future.item));
  await put('新版本.devkit-plugin', future.bytes);
  await put('损坏/official-plugins.json', signedCatalog(base.item).replace('test', 'invalid'));
  await put('损坏/未完成.devkit-plugin', 'partial download');
  const proof = await put('清单/正式/official-plugins.json', signedCatalog(latest.item));
  const file = await put(filename, latest.bytes);
  const { packages, warning } = await store.scanOffline();
  assert.match(warning, /official-plugins\.json/);
  assert.match(warning, /最高版本/);
  assert.deepEqual(packages.filter(p => p.plugin).map(p => [p.filename, p.plugin.id, p.plugin.version]),
    [[filename, 'mermaid', '1.10.0']]);
  assert.match(packages.find(p => p.filename === '新版本.devkit-plugin').problem, /不支持/);
  assert.match(packages.find(p => p.filename === '损坏/未完成.devkit-plugin').problem, /校验失败/);
  const install = () => store.installOffline(latest.item.id, latest.item.sha256, filename);
  await rm(proof);
  await assert.rejects(install(), /校验失败/);
  await writeFile(proof, signedCatalog(latest.item));
  await writeFile(file, Buffer.alloc(latest.bytes.length));
  await assert.rejects(install(), /校验失败/);
  assert.equal(store.has('mermaid'), false);
  await writeFile(file, latest.bytes);
  const output = await runPluginCommand(store, ['install', 'mermaid', '--offline'], 'devkit plugin');
  assert.ok(output.includes(path.join(await store.offlineFolder(), filename)));
  await rm(folder, { recursive: true });
  assert.equal(await readFile(store.publicFile('mermaid', 'mermaid.min.js'), 'utf8'), '1.10.0');
});

test('recursive scans skip directory links and installation rejects replacements and paths outside the selected folder', async t => {
  const { bytes, item } = await pack('1.0.0');
  const { root, folder, store, put } = await fixture(t, item);
  const filename = '子目录/更深一层/包.devkit-plugin';
  await put(filename, bytes);
  const outside = path.join(root, 'outside');
  await mkdir(outside);
  await writeFile(path.join(outside, 'other.devkit-plugin'), bytes);
  await symlink(outside, path.join(folder, 'external'), 'junction');
  await symlink(folder, path.join(folder, 'loop'), 'junction');
  if (process.platform !== 'win32') await symlink(path.join(outside, 'other.devkit-plugin'), path.join(folder, 'link.devkit-plugin'));
  const result = await store.scanOffline();
  assert.deepEqual(result.packages.map(p => p.filename), [filename]);
  assert.equal(result.warning, undefined);
  const install = name => store.installOffline(item.id, item.sha256, name);
  for (const name of ['../outside/other.devkit-plugin', '子目录/../../outside/other.devkit-plugin',
    '..\\outside\\other.devkit-plugin', path.join(outside, 'other.devkit-plugin')]) {
    await assert.rejects(install(name), /文件名/);
  }
  await assert.rejects(install('external/other.devkit-plugin'), /重新扫描/);
  const old = path.join(folder, '子目录'), moved = path.join(root, 'moved');
  await rename(old, moved);
  await symlink(moved, old, 'junction');
  assert.deepEqual((await store.scanOffline()).packages, []);
  await assert.rejects(install(filename), /重新扫描/);
  assert.equal(store.has('mermaid'), false);
});

test('root proof wins over a conflicting nested release and duplicate copies remain one install choice', async t => {
  const base = await pack('1.0.0'), update = await pack('1.1.0'), conflict = await pack('1.1.0', {}, 'other content');
  const { store, put } = await fixture(t, base.item);
  await put('a/official-plugins.json', signedCatalog(conflict.item));
  await put('a/other.devkit-plugin', conflict.bytes);
  await put('official-plugins.json', signedCatalog(update.item));
  await put('a/copy.devkit-plugin', update.bytes);
  await put(update.item.filename, update.bytes);
  const { packages, warning } = await store.scanOffline();
  assert.equal(packages.length, 2);
  assert.equal(packages[0].filename, update.item.filename);
  assert.equal(packages[0].plugin.sha256, update.item.sha256);
  assert.match(packages[1].problem, /冲突/);
  assert.match(warning, /最高版本/);
  await assert.rejects(store.installOffline('mermaid', conflict.item.sha256, 'a/other.devkit-plugin'), /冲突/);
  await store.installOffline('mermaid', update.item.sha256, 'a/copy.devkit-plugin');
  assert.equal(store.current('mermaid').sha256, update.item.sha256);
});

test('verified drivers for other platforms are counted separately from corrupt files and unsupported API versions', async t => {
  const platform = process.platform === 'win32' ? 'linux-x64' : 'win32-x64';
  const metadata = {
    id: 'serial-driver-' + platform, platforms: [platform], kind: 'driver', apiVersion: 4,
    category: 'network', categoryName: '网络', categoryEn: 'Network', nameEn: 'Serial', icon: 'serial', capability: 'serial-driver-v1',
  };
  const foreign = await pack('1.0.0', metadata), future = await pack('2.0.0', { ...metadata, apiVersion: 99 });
  const { store, put } = await fixture(t, foreign.item);
  const file = '其他平台/任意名称.devkit-plugin';
  await put(file, foreign.bytes);
  await put('官方/official-plugins.json', signedCatalog(future.item));
  await put('未来版本.devkit-plugin', future.bytes);
  await put('损坏包.devkit-plugin', Buffer.alloc(foreign.bytes.length));
  const { packages, warning } = await store.scanOffline();
  assert.match(warning, /忽略 1 个.*其他平台/);
  assert.doesNotMatch(warning, /最高版本/);
  assert.equal(packages.length, 2);
  assert.match(packages.find(p => p.filename === '损坏包.devkit-plugin').problem, /校验失败/);
  assert.match(packages.find(p => p.filename === '未来版本.devkit-plugin').problem, /不支持/);
  await assert.rejects(store.installOffline(foreign.item.id, foreign.item.sha256, file), /不适用于当前平台/);
});
