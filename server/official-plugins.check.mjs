import { pluginManifest, publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { selectSshRuntime } from './ssh-workspace-deploy.mjs';
import { runPluginCommand } from './plugin-commands.mjs';
import { catalogUrl, supportedPlugin, validateCatalog } from './plugin-catalog.mjs';
import { runtimeInfo } from './ssh-node-runtimes.mjs';

test('signed catalogs allow only exact legacy and batch asset URLs in the official release repository', () => {
  const root = 'https://github.com/suyh1/DevKit-Plugins/releases/download/';
  assert.equal(catalogUrl, root + 'plugin-catalog/official-plugins.json');
  const filename = 'mermaid-1.1.0.devkit-plugin', tag = 'plugins-20261212-abcdef012345';
  const entry = { ...pluginManifest('mermaid', '1.1.0'), filename, size: 12, sha256: 'a'.repeat(64) };
  const validate = url => validateCatalog(JSON.parse(signedCatalog({ ...entry, url })), publicKey);
  const legacy = root + 'official-plugins/' + filename, batch = root + tag + '/' + filename;
  for (const url of [legacy, batch]) assert.equal(validate(url)[0].url, url);
  for (const url of [
    null, [batch], batch.replace('https:', 'http:'), batch.replace('github.com', 'example.org'),
    batch.replace('suyh1/', 'other/'), batch.replace('DevKit-Plugins/', 'DevKit/'),
    legacy + '?download=1', batch + '#file', batch + '/', batch + '/extra',
    batch.replace(filename, 'other.devkit-plugin'), batch.replace(filename, '../' + filename),
    batch.replace(tag, 'plugin-catalog'), batch.replace(tag, 'plugins-2026121-abcdef012345'),
    batch.replace(tag, 'plugins-20261212-ABCDEF012345'), batch.replace(tag, tag + 'a'),
    batch.replace(tag, tag.slice(0, -1)), batch.replace(tag, tag + '%2fextra'),
  ]) assert.throws(() => validate(url), /清单格式无效/, String(url));
});

test('official packages install online and offline, survive retries and protect in-flight work across stores', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'devkit-plugin-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const archive = new JSZip();
  const manifest = pluginManifest('mermaid', '1.1.0', { name: 'Mermaid' });
  archive.file('plugin.json', JSON.stringify(manifest));
  archive.file('mermaid.min.js', '/* fixture */');
  const packed = await archive.generateAsync({ type: 'nodebuffer' });
  const sha256 = createHash('sha256').update(packed).digest('hex'), filename = 'mermaid-1.1.0.devkit-plugin';
  const url = 'https://github.com/suyh1/DevKit-Plugins/releases/download/official-plugins/' + filename;
  const catalogFile = path.join(folder, 'official-plugins.json'), offline = path.join(folder, filename);
  await writeFile(catalogFile, signedCatalog({ ...manifest, size: packed.length, sha256, filename, url }));
  await writeFile(offline, packed);
  const directory = path.join(folder, 'plugins');
  let corrupt = true;
  const store = createOfficialPluginStore({ publicKey, catalogFile, directory, fetchPackage: async target => {
    assert.equal(target, url);
    return new Response(corrupt ? Buffer.alloc(packed.length) : packed);
  } });
  const host = createOfficialPluginStore({ publicKey, catalogFile, directory });
  await assert.rejects(store.install('mermaid'), /校验失败/);
  assert.equal(host.has('mermaid'), false);
  corrupt = false;
  await store.install('mermaid');
  assert.equal(await readFile(host.publicFile('mermaid', 'mermaid.min.js'), 'utf8'), '/* fixture */');
  assert.throws(() => host.publicFile('mermaid', 'plugin.json'));
  assert.throws(() => host.file('mermaid', '../plugin.json'));
  await host.withPlugin('mermaid', async () => {
    await assert.rejects(store.change('mermaid', 'uninstall'), /正在处理任务/);
  });
  await store.change('mermaid', 'disable');
  assert.equal(host.has('mermaid'), false);
  await store.change('mermaid', 'enable');
  await store.change('mermaid', 'uninstall');
  await store.importFile(offline);
  await writeFile(offline, Buffer.from('damaged'));
  await assert.rejects(store.importFile(offline), /校验失败/);
  assert.equal(host.has('mermaid'), true);
});

test('remote management reuses the target environment and suggests only a matching optional runtime', async () => {
  for (const key of ['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-arm64']) {
    const target = { key, platform: key.split('-')[0] };
    const options = { exists: async () => false, version: async () => ['v26.0.0'], loadRuntime: () => assert.fail('already installed') };
    assert.equal((await selectSshRuntime(target, options)).runner, 'node');
    options.version = async () => ['v20.0.0'];
    options.loadRuntime = () => null;
    await assert.rejects(selectSshRuntime(target, options), error => error.message.includes('同一 SSH 账号') && error.message.includes('官方插件') === (target.platform !== 'darwin'));
    if (target.platform === 'darwin') continue;
    options.loadRuntime = () => ({ sha256: 'test' });
    assert.equal((await selectSshRuntime(target, options)).portable, true);
    options.exists = async () => true;
    options.version = async () => ['v' + runtimeInfo(key).version];
    assert.equal((await selectSshRuntime(target, options)).node, undefined);
  }
});

test('signed updates are independent, atomic, process-visible, compatible and verifiable offline', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-catalog-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const catalogFile = path.join(root, 'base.json'), directory = path.join(root, 'enabled');
  async function fixture(version, apiVersion = 1) {
    const zip = new JSZip();
    const manifest = pluginManifest('mermaid', version, { name: 'Mermaid', apiVersion });
    zip.file('plugin.json', JSON.stringify(manifest));
    zip.file('mermaid.min.js', '/* ' + version + ' */');
    const bytes = await zip.generateAsync({ type: 'nodebuffer' });
    const filename = 'mermaid-' + version + '.devkit-plugin';
    const item = { ...manifest, filename, size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex') };
    const archive = path.join(root, filename);
    await writeFile(archive, bytes);
    return { item, archive, bytes, catalog: signedCatalog(item) };
  }
  const first = await fixture('1.1.0'), next = await fixture('1.1.1'), future = await fixture('2.0.0', 2);
  await writeFile(catalogFile, first.catalog);
  let remote = next.catalog, payload = next.bytes;
  const options = { publicKey, catalogFile, directory, fetchPackage: async url => new Response(url === catalogUrl ? remote : payload) };
  const cli = createOfficialPluginStore(options), host = createOfficialPluginStore(options);
  await cli.importFile(first.archive);
  const checked = JSON.parse(await runPluginCommand(cli, ['check','--json']));
  assert.equal(checked[0].updateAvailable, true);
  assert.equal(host.current('mermaid').version, '1.1.0');
  remote = next.catalog.replace('1.1.1', '9.0.0');
  await assert.rejects(cli.check(), /签名/);
  assert.equal(host.list()[0].version, '1.1.1');
  remote = first.catalog;
  await assert.rejects(cli.check(), /过期/);
  remote = next.catalog;
  payload = Buffer.alloc(next.bytes.length);
  await assert.rejects(runPluginCommand(cli, ['update']), /校验/);
  assert.equal(await readFile(host.publicFile('mermaid','mermaid.min.js'),'utf8'), '/* 1.1.0 */');
  payload = next.bytes;
  await host.withPlugin('mermaid', () => assert.rejects(cli.install('mermaid', true), /正在处理任务/));
  await host.change('mermaid','disable');
  assert.match(await runPluginCommand(cli, ['update','mermaid']), /1.1.1/);
  assert.equal(host.list()[0].status,'disabled');
  await host.change('mermaid','enable');
  assert.equal(host.current('mermaid').version, '1.1.1');
  await assert.rejects(host.importFile(first.archive), /覆盖/);
  remote = future.catalog;
  assert.equal((await cli.check())[0].updateAvailable, false);
  assert.equal(createOfficialPluginStore(options).current('mermaid').version, '1.1.1');
  const offline = createOfficialPluginStore({ ...options, directory: path.join(root, 'offline') });
  await assert.rejects(offline.importFile(next.archive), /official-plugins.json/);
  await writeFile(path.join(root, 'official-plugins.json'), next.catalog);
  await offline.importFile(next.archive);
  assert.equal(offline.current('mermaid').version, '1.1.1');
  await writeFile(path.join(root, 'official-plugins.json'), future.catalog);
  await assert.rejects(offline.importFile(future.archive), /校验/);
  assert.equal(offline.current('mermaid').version, '1.1.1');
});

test('new signed search providers use the existing API online and offline, including after a cache reset', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-provider-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const catalogFile = path.join(root, 'base.json');
  const id = 'alternate-search', version = '1.1.0', filename = id + '-' + version + '.devkit-plugin';
  const archive = new JSZip();
  for (const file of ['worker.js', 'ort.wasm', 'ort.mjs','action-vectors.json',
    ...['config.json','tokenizer.json','tokenizer_config.json','onnx/model_quantized.onnx'].map(f => 'bge-small-zh-v1.5/' + f)])
    archive.file(file, 'fixture', { createFolders: false });
  const manifest = pluginManifest('task-search', version, { id, name: '新搜索', nameEn: 'New search' });
  archive.file('plugin.json', JSON.stringify(manifest));
  const bytes = await archive.generateAsync({ type: 'nodebuffer' });
  const item = { ...manifest, filename, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  const other = { ...pluginManifest('mermaid', version), size: 1, sha256: '0'.repeat(64), filename: 'mermaid-1.1.0.devkit-plugin' };
  await writeFile(catalogFile, signedCatalog(other));
  const catalog = signedCatalog(other, item, { ...item, id: 'future', filename: 'future-1.1.0.devkit-plugin', capability: 'unknown-v1' });
  const options = { catalogFile, publicKey, directory: path.join(root, 'online'), fetchPackage: async url => new Response(url === catalogUrl ? catalog : bytes) };
  const store = createOfficialPluginStore(options);
  assert.equal(store.list().length, 1);
  assert.match(await runPluginCommand(store, ['check']), /【智能增强】/);
  assert.equal(store.list().length, 2);
  await store.install(id);
  await rm(path.join(options.directory, 'catalog.json'));
  assert.equal(createOfficialPluginStore(options).searchProvider().id, id);
  assert.throws(() => store.publicFile(id, 'plugin.json'));
  const offline = createOfficialPluginStore({ ...options, directory: path.join(root, 'offline') });
  await writeFile(path.join(root, filename), bytes);
  await writeFile(path.join(root, 'official-plugins.json'), catalog);
  const fromFolder = createOfficialPluginStore({ ...options, directory: path.join(root, 'folder-installed') });
  await fromFolder.setOfflineFolder(root);
  const local = await fromFolder.scanOffline();
  assert.equal(local.packages[0].plugin.id, id);
  assert.equal(fromFolder.list().length, 1);
  await fromFolder.installOffline(id, item.sha256, filename);
  assert.equal(fromFolder.searchProvider().id, id);
  // The online source follows only the latest verified remote listing.
  const onlyRemote = createOfficialPluginStore({ ...options, directory: fromFolder.directory, fetchPackage: async () => new Response(signedCatalog(other)) });
  assert.deepEqual((await onlyRemote.check()).filter(p => p.online).map(p => p.id), ['mermaid']);
  assert.deepEqual((await onlyRemote.scanOffline()).packages.map(p => p.plugin.id), [id]);
  assert.equal(onlyRemote.has(id), true);
  await assert.rejects(runPluginCommand(onlyRemote, ['install', id]), /在线库/);
  assert.deepEqual((await fromFolder.check()).filter(p => p.online).map(p => p.id).sort(), [id, 'mermaid']);
  assert.equal((await onlyRemote.check()).find(p => p.id === id).online, false);
  await offline.importFile(path.join(root, filename));
  assert.equal(offline.searchProvider().id, id);
  await offline.change(id, 'disable');
  assert.equal(offline.searchProvider(), undefined);
  assert.match(await runPluginCommand(offline, ['uninstall', id]), /新搜索.*已卸载/);
  assert.equal(offline.list().length, 1);
});

for (const [id, tool] of [['excel', 'excel-inspect'], ['code-format', 'code-format']]) {
  test(`${id} binds only its own tool and exposes the worker only while enabled`, t => checkToolPlugin(t, id, tool));
}

async function checkToolPlugin(t, id, tool) {
  const folder = await mkdtemp(path.join(tmpdir(), 'devkit-tool-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const catalog = JSON.parse(await readFile(new URL('../official-plugins.json', import.meta.url), 'utf8'));
  const descriptor = catalog.plugins.find(p => p.id === id);
  assert.deepEqual(descriptor.tools, [tool]);
  const archive = new JSZip();
  archive.file('plugin.json', JSON.stringify(pluginManifest(id, descriptor.version)));
  archive.file('tool.js', '/* tool worker */');
  const bytes = await archive.generateAsync({ type: 'nodebuffer' });
  const item = { ...descriptor, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  assert.ok(supportedPlugin(item));
  for (const changes of [{tools:['sqlite-inspect']}, {tools:[tool,'json']}, {tools:['text']}, {tools:[]}, {id:'other'}, {apiVersion:2}, {platforms:['linux-x64']}])
    assert.equal(supportedPlugin({ ...item, ...changes }), false);
  const catalogFile = path.join(folder, 'official-plugins.json'), offline = path.join(folder, item.filename);
  const proof = signedCatalog(item);
  await writeFile(catalogFile, proof);
  const store = createOfficialPluginStore({ publicKey, catalogFile, directory:path.join(folder,'plugins'),
    fetchPackage: async url => new Response(url === catalogUrl ? proof : bytes) });
  await store.setOfflineFolder(folder);
  assert.deepEqual((await store.scanOffline()).packages, []);
  assert.ok(store.list().every(p => !p.online));
  await writeFile(offline, bytes);
  assert.deepEqual((await store.scanOffline()).packages.map(p => p.plugin.id), [id]);
  await store.installOffline(id, item.sha256, item.filename);
  assert.ok(store.has(id));
  assert.ok(store.list().every(p => !p.online));
  await store.change(id, 'uninstall');
  await rm(offline);
  assert.deepEqual((await store.check()).filter(p => p.online).map(p => p.id), [id]);
  assert.deepEqual((await store.scanOffline()).packages, []);
  await writeFile(offline, bytes);
  for (const install of [() => store.install(id, false, true), () => store.importFile(offline)]) {
    await install();
    assert.equal(await readFile(store.publicFile(item.id, 'tool.js'), 'utf8'), '/* tool worker */');
    assert.throws(() => store.publicFile(item.id, 'plugin.json'));
    await store.change(item.id,'disable');
    assert.throws(() => store.publicFile(item.id, 'tool.js'));
    await store.change(item.id,'enable');
    assert.ok(store.publicFile(item.id, 'tool.js'));
    await store.change(item.id,'uninstall');
    assert.throws(() => store.publicFile(item.id, 'tool.js'));
  }
}

async function offlineFixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-offline-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = path.join(root, '插件 包'), catalogFile = path.join(root, 'base.json'), directory = path.join(root, 'installed');
  await mkdir(folder);
  async function pack(version, script = version) {
    const zip = new JSZip(), id = 'mermaid';
    const manifest = pluginManifest(id, version, { name: '绘图' });
    zip.file('plugin.json', JSON.stringify(manifest));
    zip.file('mermaid.min.js', script);
    const bytes = await zip.generateAsync({ type:'nodebuffer' });
    const item = { ...manifest, filename:id + '-' + version + '.devkit-plugin', size:bytes.length,
      sha256:createHash('sha256').update(bytes).digest('hex') };
    return { item, bytes, archive:path.join(folder, item.filename) };
  }
  const first = await pack('1.1.0');
  await writeFile(catalogFile, signedCatalog(first.item));
  let requests = 0;
  const create = () => createOfficialPluginStore({ directory, catalogFile, publicKey,
    fetchPackage: async () => { requests++; throw new Error('offline'); } });
  t.after(() => assert.equal(requests, 0));
  return { folder, directory, proof:path.join(folder,'official-plugins.json'), pack, first, create, store:create() };
}

test('an old signed marker cannot register tools until a compatible package replaces it', async t => {
  const { directory, first, store } = await offlineFixture(t);
  const legacy = { ...first.item, version: '1.0.1', filename: 'mermaid-1.0.1.devkit-plugin',
    sha256: '9'.repeat(64), contributes: undefined };
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'mermaid.json'), JSON.stringify({
    status: 'enabled', sha256: legacy.sha256, proof: JSON.parse(signedCatalog(legacy)),
  }));
  assert.equal(store.list()[0].status, 'incompatible');
  assert.equal(store.has('mermaid'), false);
  assert.deepEqual(store.snapshot().registry.tools, {});
  await assert.rejects(store.change('mermaid', 'enable'), /匹配/);
  await writeFile(first.archive, first.bytes);
  await store.importFile(first.archive);
  assert.equal(store.snapshot().registry.tools['mermaid-diagram'], 'mermaid');
  await store.change('mermaid', 'disable');
  assert.deepEqual(store.snapshot().registry.tools, {});
});

test('a signed digest cannot activate an archive whose manifest omits the declared contributions', async t => {
  const { first, store, proof } = await offlineFixture(t);
  const archive = new JSZip();
  archive.file('plugin.json', JSON.stringify({ ...first.item, contributes: undefined }));
  archive.file('mermaid.min.js', 'fixture');
  const bytes = await archive.generateAsync({ type: 'nodebuffer' });
  await writeFile(first.archive, bytes);
  await writeFile(proof, signedCatalog({ ...first.item, size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex') }));
  await assert.rejects(store.importFile(first.archive), /清单.*不匹配/);
  assert.deepEqual(store.snapshot().registry.tools, {});
});

test('offline folder selection is persistent, recursive and read-only, even when it disappears', async t => {
  const { folder, first, create, store } = await offlineFixture(t);
  assert.deepEqual(await store.scanOffline(), { folder:'', packages:[] });
  await assert.rejects(store.setOfflineFolder('relative'), /完整路径/);
  await store.setOfflineFolder(folder);
  const reopened = create();
  assert.equal(await reopened.offlineFolder(), await realpath(folder));
  const nested = path.join(folder, 'nested.devkit-plugin');
  await mkdir(nested);
  await writeFile(path.join(nested, first.item.filename), first.bytes);
  await writeFile(path.join(folder, 'plugin.txt'), first.bytes);
  if (process.platform !== 'win32')
    await symlink(path.join(folder, 'plugin.txt'), path.join(folder, 'link.devkit-plugin'));
  assert.deepEqual((await reopened.scanOffline()).packages.map(item => item.filename), ['nested.devkit-plugin/' + first.item.filename]);
  await writeFile(first.archive, first.bytes);
  await assert.rejects(store.setOfflineFolder(first.archive), /重新选择/);
  assert.equal((await reopened.scanOffline()).packages.length, 1);
  assert.equal(store.has('mermaid'), false);
  await reopened.clearOfflineFolder();
  await assert.rejects(store.installOffline('mermaid', first.item.sha256, first.item.filename), /先选择/);
  assert.deepEqual(await readFile(first.archive), first.bytes);
  await store.setOfflineFolder(folder);
  await rm(folder, { recursive:true });
  await assert.rejects(reopened.scanOffline(), /重新选择文件夹/);
  await mkdir(folder);
  assert.deepEqual((await reopened.scanOffline()).packages, []);
});

test('offline installation checks changed bytes, path, plugin ID and signed catalogs again after scanning', async t => {
  const { store, folder, first, proof, pack } = await offlineFixture(t);
  await store.setOfflineFolder(folder);
  await writeFile(first.archive, first.bytes);
  await writeFile(path.join(folder, '损坏.devkit-plugin'), Buffer.alloc(first.bytes.length));
  await writeFile(proof, signedCatalog(first.item).replace('绘图','替换'));
  const result = await store.scanOffline();
  assert.match(result.warning, /official-plugins.json/);
  assert.equal(result.packages.length, 2);
  assert.match(result.packages.find(p => p.filename === '损坏.devkit-plugin').problem, /校验失败/);
  const { id, sha256, filename } = result.packages[0].plugin;
  await assert.rejects(store.installOffline('excel', sha256, filename), /重新扫描/);
  await assert.rejects(store.installOffline(id, sha256, '../' + filename), /文件名/);
  await assert.rejects(store.installOffline(id, sha256, first.archive), /文件名/);
  await writeFile(first.archive, Buffer.alloc(first.bytes.length));
  await assert.rejects(store.installOffline(id, sha256, filename), /校验失败/);
  const conflict = await pack('1.1.0', 'conflicting content');
  await writeFile(first.archive, conflict.bytes);
  await writeFile(proof, signedCatalog(conflict.item));
  await assert.rejects(store.installOffline(id, conflict.item.sha256, filename), /冲突/);
  const next = await pack('2.0.0');
  await writeFile(next.archive, next.bytes);
  await writeFile(proof, signedCatalog({ ...next.item, apiVersion:33 }));
  assert.match((await store.scanOffline()).packages.find(p => p.filename === next.item.filename).problem, /不支持/);
  await writeFile(proof, signedCatalog(next.item));
  assert.equal((await store.scanOffline()).packages[0].plugin.version, '2.0.0');
  await rm(proof);
  await assert.rejects(store.installOffline(id, next.item.sha256, next.item.filename), /校验失败/);
  assert.equal(store.has(id), false);
});

test('large directories scan every package and do not install unverified files', async t => {
  const { store, folder } = await offlineFixture(t);
  await store.setOfflineFolder(folder);
  for (let i = 0; i < 513; i++) await writeFile(path.join(folder, i + '.devkit-plugin'), 'unverified');
  const result = await store.scanOffline();
  assert.equal(result.packages.length, 513);
  assert.equal(result.warning, undefined);
  assert.ok(result.packages.every(p => p.problem && !p.plugin));
  assert.equal(store.has('mermaid'), false);
});

test('offline updates choose the highest valid package, keep disabled state and do not downgrade', async t => {
  const { store, folder, first, directory, proof, pack, create } = await offlineFixture(t);
  await store.setOfflineFolder(folder);
  const id = first.item.id;
  await writeFile(first.archive, first.bytes);
  await writeFile(path.join(folder, '另存为.devkit-plugin'), first.bytes);
  const result = await store.scanOffline();
  assert.equal(result.packages.length, 1);
  assert.equal(result.packages[0].filename, first.item.filename);
  await store.installOffline(id, first.item.sha256);
  await store.change(id, 'disable');
  await store.installOffline(id, first.item.sha256, first.item.filename);
  assert.equal(store.list()[0].status, 'disabled');
  const next = await pack('1.1.1'), newest = await pack('1.1.2');
  await writeFile(next.archive, next.bytes);
  await writeFile(path.join(directory,'catalog.json'), signedCatalog(next.item));
  assert.equal((await store.scanOffline()).packages[0].plugin.version, '1.1.1');
  await writeFile(newest.archive, newest.bytes);
  await writeFile(proof, signedCatalog(newest.item));
  const { packages } = await store.scanOffline();
  assert.equal(packages.length, 1);
  assert.equal(packages[0].plugin.updateAvailable, true);
  assert.equal(packages[0].plugin.installedVersion, '1.1.0');
  assert.equal(packages[0].plugin.version, '1.1.2');
  await store.installOffline(id, newest.item.sha256, packages[0].filename);
  assert.equal(store.list()[0].status, 'disabled');
  assert.equal(store.list()[0].installedVersion, '1.1.2');
  await assert.rejects(store.installOffline(id, first.item.sha256, first.item.filename), /覆盖/);
  assert.match((await store.scanOffline()).packages.find(p => p.filename === first.item.filename).problem, /降级/);
  await store.clearOfflineFolder();
  await rm(folder, { recursive:true });
  await store.change(id, 'enable');
  assert.equal(await readFile(create().publicFile(id, 'mermaid.min.js'), 'utf8'), '1.1.2');
});
