import { fixtureCatalog, pluginManifest, publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
import { onlineFixture } from '../scripts/sign-fixture.mjs';
import { libraryName, sealCatalog } from '../shared/plugin-catalog-v3.mjs';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { selectSshRuntime } from './ssh-workspace-deploy.mjs';
import { runPluginCommand } from './plugin-commands.mjs';
import { catalogUrl, pluginBase, supportedPlugin, supportedPluginFor, validateCatalog } from './plugin-catalog.mjs';
import { runtimeInfo } from './ssh-node-runtimes.mjs';
import { adapterTypes } from '../shared/plugin-contract-v2.mjs';

const receipt = item => JSON.parse(signedCatalog(item)).receipts[0];

test('only authenticated V3 receipts can authorize preview, import and CLI installation', async t => {
  const { first, proof, directory } = await offlineFixture(t);
  const open = () => createOfficialPluginStore({ directory, publicKey, fetchPackage: () => assert.fail('unexpected network access') });
  const trusted = receipt(first.item);
  const forged = structuredClone(trusted);
  forged.plugins[0].name = 'Do not accept';
  assert.throws(() => validateCatalog(forged, publicKey), /签名/);
  for (const platform of ['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-arm64']) {
    assert.equal(supportedPluginFor({ ...first.item, format: 0 }, platform), false);
    assert.equal(supportedPluginFor(first.item, platform), true);
  }
  await writeFile(first.archive, first.bytes);
  await writeFile(proof, JSON.stringify(forged));
  const store = open();
  await assert.rejects(store.previewImport(first.archive), /签名/);
  await assert.rejects(store.importFile(first.archive), /签名/);
  await assert.rejects(runPluginCommand(store, ['import', first.archive]), /签名/);
  assert.deepEqual(store.snapshot().registry.tools, {});
  await writeFile(proof, JSON.stringify(trusted));
  const selected = await store.previewImport(first.archive);
  assert.equal(selected.sha256, first.item.sha256);
  await store.importFile(first.archive, selected);
  assert.deepEqual(JSON.parse(await readFile(path.join(directory, 'sketch.json'))).proof, trusted);
  await rm(proof);
  assert.equal(open().current('sketch').sha256, first.item.sha256);
});

test('online discovery verifies each page before atomically replacing a large cached snapshot', async t => {
  const { directory, first } = await offlineFixture(t);
  const rows = Array.from({ length: 64 }, (_, i) => {
    const id = 'sample-' + i;
    return {
      ...first.item, id, logicalId: id, filename: id + '-1.1.0.devkit-plugin',
      description: '示例'.repeat(800), sha256: createHash('sha256').update(id).digest('hex'),
    };
  });
  const cached = onlineFixture([first.item], 7);
  const next = onlineFixture([first.item, ...rows], 8, cached.snapshot);
  const cacheFile = path.join(directory, 'catalog-v3.json');
  assert.ok(Buffer.byteLength(JSON.stringify(next.snapshot)) > 256 * 1024);
  assert.equal(next.snapshot.head.root.type, 'index');
  let files = cached.files;
  const requests = [];
  const open = () => createOfficialPluginStore({ directory, publicKey, fetchPackage: async url => {
    requests.push(url);
    assert.ok(files.has(url), url);
    return new Response(files.get(url));
  } });
  const store = open();
  await store.check();
  const preserved = await readFile(cacheFile);
  assert.deepEqual(JSON.parse(preserved), JSON.parse(JSON.stringify(cached.snapshot)));
  const page = [...next.files].find(([, body]) => JSON.parse(body).type === 'page');
  assert.ok(page);
  files = new Map(next.files);
  files.set(page[0], Buffer.alloc(page[1].length));
  await assert.rejects(store.check(), /分片|签名/);
  assert.deepEqual(await readFile(cacheFile), preserved);
  assert.deepEqual(open().list().map(row => row.id), ['sketch']);
  files = next.files;
  requests.length = 0;
  assert.equal((await store.check()).length, rows.length + 1);
  assert.equal(requests[0], catalogUrl);
  assert.ok(requests.includes(page[0]));
  assert.deepEqual(JSON.parse(await readFile(cacheFile)), JSON.parse(JSON.stringify(next.snapshot)));
  assert.equal(open().list().length, rows.length + 1);

  // Deduplicate concurrent checks, and fetch only the head when nothing changed.
  requests.length = 0;
  await Promise.all([store.check(), store.check()]);
  assert.deepEqual(requests, [catalogUrl]);

  // A single metadata update changes one bucket. All remaining page bytes
  // should come from the authenticated cache, even after reopening the store.
  const updated = { ...rows[0], version: '1.1.1', filename: 'sample-0-1.1.1.devkit-plugin',
    sha256: createHash('sha256').update('updated').digest('hex') };
  const delta = onlineFixture([first.item, updated, ...rows.slice(1)], 9, next.snapshot);
  const changed = [...delta.files.keys()].filter(url => url === catalogUrl || !next.files.has(url));
  assert.ok(changed.length > 1 && changed.length < delta.files.size);
  files = delta.files;
  requests.length = 0;
  assert.equal((await open().check()).find(item => item.id === updated.id).version, updated.version);
  assert.deepEqual(requests.sort(), changed.sort());

  const current = await readFile(cacheFile);
  files = onlineFixture([first.item], 9).files;
  await assert.rejects(store.check(), /过期|冲突/);
  assert.deepEqual(await readFile(cacheFile), current);
  files = cached.files;
  await assert.rejects(store.check(), /过期/);
  assert.equal(open().list().length, rows.length + 1);
  // Evicting the snapshot must not erase the last accepted signed sequence.
  await rm(cacheFile);
  await assert.rejects(open().check(), /过期/);
  assert.deepEqual(open().list(), []);
  files = delta.files;
  assert.equal((await open().check()).length, rows.length + 1);
});

test('an offline library or receipt cannot masquerade as a cached snapshot or online head', async t => {
  const { directory, first } = await offlineFixture(t);
  await mkdir(directory);
  for (const data of [receipt(first.item), JSON.parse(signedCatalog(first.item))]) {
    const bytes = JSON.stringify(data);
    await writeFile(path.join(directory, 'catalog-v3.json'), bytes);
    const store = createOfficialPluginStore({ directory, publicKey, fetchPackage: async url => {
      assert.equal(url, catalogUrl);
      return new Response(bytes);
    } });
    assert.deepEqual(store.list(), []);
    await assert.rejects(store.check(), /目录|清单/);
    await assert.rejects(store.install(first.item.id), /未收录/);
    assert.deepEqual(store.snapshot().revisions, {});
  }
});

test('old catalogs signed by the same key cannot authorize discovery or installation even when relabelled', async t => {
  const { folder, directory, first, proof } = await offlineFixture(t);
  const keys = generateKeyPairSync('ed25519');
  const plugins = [{...first.item, url:pluginBase+first.item.filename}];
  await writeFile(first.archive, first.bytes);
  let body;
  const open = () => createOfficialPluginStore({ directory, publicKey:keys.publicKey, fetchPackage:async url=>{
    assert.equal(url,catalogUrl);
    return new Response(body);
  } });
  const store = open();
  await store.setOfflineFolder(folder);
  const legacy = [];
  for (const schema of [1,2]) {
    const old = {schema, plugins};
    old.signature = sign(null, Buffer.from(JSON.stringify(old)), keys.privateKey).toString('base64');
    legacy.push(old);
    await writeFile(path.join(folder, 'official-plugins.json'), JSON.stringify(old));
    await writeFile(path.join(directory, 'catalog.json'), JSON.stringify(old));
    await rm(proof, {force:true});
    await assert.rejects(store.previewImport(first.archive), /校验失败/);
    for (const disguised of [old, {...old, schema:3, type:'receipt'}, {schema:3, type:'library', receipts:[old]}]) {
      body = JSON.stringify(disguised);
      await writeFile(proof, body);
      await writeFile(path.join(directory,'catalog-v3.json'), body);
      assert.deepEqual(store.list(), []);
      await assert.rejects(store.check(), /目录|清单/);
      await assert.rejects(runPluginCommand(store, ['import',first.archive]), /目录|清单/);
      const scan = await store.scanOffline();
      assert.match(scan.warning, /无法验证/);
      assert.equal(scan.packages.length, 1);
      assert.ok(scan.packages[0].problem);
      await assert.rejects(runPluginCommand(store, ['install',first.item.id,'--offline']), /没有找到/);
      assert.deepEqual(open().snapshot().revisions, {});
    }
  }
  const [valid] = sealCatalog(plugins, keys.privateKey).receipts;
  await writeFile(proof, JSON.stringify(valid));
  await runPluginCommand(store, ['install',first.item.id,'--offline']);
  assert.equal(open().current(first.item.id).sha256, first.item.sha256);
  // Keep the real extracted files and digest. A pre-V3 marker must not enable them.
  const marker = path.join(directory, first.item.id+'.json');
  const record = JSON.parse(await readFile(marker));
  for (const old of legacy) {
    await writeFile(marker, JSON.stringify({...record,proof:old}));
    const reopened = open();
    assert.equal(reopened.current(first.item.id), undefined);
    assert.equal(reopened.list()[0].status, 'incompatible');
    await assert.rejects(reopened.change(first.item.id,'enable'), /未收录|请安装/);
  }
});

test('a damaged receipt cannot authorize a complete extraction or a rollback after repair', async t => {
  const { store, first, directory, pack, proof, create } = await offlineFixture(t);
  const { id } = first.item;
  const marker = path.join(directory, id + '.json');
  await writeFile(first.archive, first.bytes);
  await store.importFile(first.archive);
  const damaged = JSON.parse(await readFile(marker));
  damaged.proof.plugins[0].description = 'tampered';
  damaged.themeAccess = { sample: ['portal'] };
  await writeFile(marker, JSON.stringify(damaged));
  const host = create();
  assert.equal(host.has(id), false);
  assert.equal(host.list()[0].status, 'incompatible');
  await assert.rejects(host.change(id, 'enable'));
  await assert.rejects(host.withPlugin(id, assert.fail));
  await assert.rejects(host.invoke(id, 'run', {}, {}, assert.fail));
  assert.throws(() => host.publicFile(id, 'sketch.min.js'));
  const next = await pack('1.1.1');
  await writeFile(next.archive, next.bytes);
  await writeFile(proof, signedCatalog(next.item));
  await host.importFile(next.archive);
  const current = JSON.parse(await readFile(marker));
  assert.equal(current.themeAccess, undefined);
  assert.equal(current.rollback, undefined);
  assert.deepEqual(current.proof, receipt(next.item));
  await writeFile(marker, JSON.stringify({ ...current, rollback: damaged }));
  assert.equal(host.list()[0].rollbackVersion, undefined);
  await assert.rejects(host.change(id, 'rollback'), /回退/);
  assert.equal(create().current(id).sha256, next.item.sha256);
  await host.change(id, 'uninstall');
  assert.equal(create().has(id), false);
});

test('signed catalogs allow only exact batch asset URLs in the official release repository', () => {
  const root = 'https://github.com/suyh1/DevKit-Plugins/releases/download/';
  assert.equal(catalogUrl, root + 'plugin-catalog-v3/catalog-head.json');
  const filename = 'sketch-1.1.0.devkit-plugin', tag = 'plugins-20261212-abcdef012345';
  const entry = { ...pluginManifest('sketch', '1.1.0'), filename, size: 12, sha256: 'a'.repeat(64) };
  const validate = url => validateCatalog(JSON.parse(signedCatalog({ ...entry, url })), publicKey);
  const batch = root + tag + '/' + filename;
  assert.equal(validate(batch)[0].url, batch);
  for (const url of [
    null, [batch], batch.replace('https:', 'http:'), batch.replace('github.com', 'example.org'),
    batch.replace('suyh1/', 'other/'), batch.replace('DevKit-Plugins/', 'DevKit/'),
    root + 'official-plugins/' + filename, batch + '?download=1', batch + '#file', batch + '/', batch + '/extra',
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
  const manifest = pluginManifest('sketch', '1.1.0', { name: 'Sketch' });
  archive.file('plugin.json', JSON.stringify(manifest));
  archive.file('sketch.min.js', '/* fixture */');
  const packed = await archive.generateAsync({ type: 'nodebuffer' });
  const sha256 = createHash('sha256').update(packed).digest('hex'), filename = 'sketch-1.1.0.devkit-plugin';
  const url = pluginBase + filename;
  const catalogFile = path.join(folder, libraryName), offline = path.join(folder, filename);
  await writeFile(catalogFile, signedCatalog({ ...manifest, size: packed.length, sha256, filename, url }));
  await writeFile(offline, packed);
  const directory = path.join(folder, 'plugins');
  let corrupt = true;
  const store = createOfficialPluginStore({ publicKey, catalogFile, directory, fetchPackage: async target => {
    assert.equal(target, url);
    return new Response(corrupt ? Buffer.alloc(packed.length) : packed);
  } });
  const host = createOfficialPluginStore({ publicKey, catalogFile, directory });
  await assert.rejects(store.install('sketch'), /校验失败/);
  assert.equal(host.has('sketch'), false);
  corrupt = false;
  await store.install('sketch');
  assert.equal(await readFile(host.publicFile('sketch', 'sketch.min.js'), 'utf8'), '/* fixture */');
  assert.throws(() => host.publicFile('sketch', 'plugin.json'));
  assert.throws(() => host.file('sketch', '../plugin.json'));
  await host.withPlugin('sketch', async () => {
    await assert.rejects(store.change('sketch', 'uninstall'), /正在处理任务/);
  });
  await store.change('sketch', 'disable');
  assert.equal(host.has('sketch'), false);
  await store.change('sketch', 'enable');
  await store.change('sketch', 'uninstall');
  await store.importFile(offline);
  await writeFile(offline, Buffer.from('damaged'));
  await assert.rejects(store.importFile(offline), /校验失败/);
  assert.equal(host.has('sketch'), true);
});

test('remote management reuses the target environment and suggests only a matching optional runtime', async () => {
  const packages = validateCatalog(fixtureCatalog(),publicKey);
  const lookup = key=>runtimeInfo(key,{list:()=>packages});
  for (const key of ['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-arm64']) {
    const target = { key, platform: key.split('-')[0] };
    const options = { lookup, exists: async () => false, version: async () => ['v26.0.0'], loadRuntime: () => assert.fail('already installed') };
    assert.equal((await selectSshRuntime(target, options)).runner, 'node');
    options.version = async () => ['v24.0.0'];
    assert.equal((await selectSshRuntime(target, options)).runner, 'node');
    options.version = async () => ['v22.8.0'];
    options.loadRuntime = () => null;
    await assert.rejects(selectSshRuntime(target, options), error => error.message.includes('同一 SSH 账号') && error.message.includes('官方插件') === (target.platform !== 'darwin'));
    if (target.platform === 'darwin') continue;
    options.loadRuntime = () => ({ sha256: 'test' });
    assert.equal((await selectSshRuntime(target, options)).portable, true);
    options.exists = async () => true;
    options.version = async () => ['v' + lookup(key).version];
    assert.equal((await selectSshRuntime(target, options)).node, undefined);
  }
});

test('signed updates are independent, atomic, process-visible, compatible and verifiable offline', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-catalog-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const catalogFile = path.join(root, 'base.json'), directory = path.join(root, 'enabled');
  async function fixture(version, apiVersion = 1) {
    const zip = new JSZip();
    const manifest = pluginManifest('sketch', version, { name: 'Sketch', apiVersion });
    zip.file('plugin.json', JSON.stringify(manifest));
    zip.file('sketch.min.js', '/* ' + version + ' */');
    const bytes = await zip.generateAsync({ type: 'nodebuffer' });
    const filename = 'sketch-' + version + '.devkit-plugin';
    const item = { ...manifest, filename, size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex') };
    const archive = path.join(root, filename);
    await writeFile(archive, bytes);
    return { item, archive, bytes, catalog: signedCatalog(item) };
  }
  const first = await fixture('1.1.0'), next = await fixture('1.1.1'), future = await fixture('2.0.0', 2);
  await writeFile(catalogFile, first.catalog);
  const published = onlineFixture([next.item], 2);
  let remote = published.files, payload = next.bytes;
  const options = { publicKey, catalogFile, directory, fetchPackage: async url => {
    if (remote.has(url)) return new Response(remote.get(url));
    assert.equal(url, pluginBase + next.item.filename);
    return new Response(payload);
  } };
  const cli = createOfficialPluginStore(options), host = createOfficialPluginStore(options);
  await cli.importFile(first.archive);
  const checked = JSON.parse(await runPluginCommand(cli, ['check','--json']));
  assert.equal(checked[0].updateAvailable, true);
  assert.equal(host.current('sketch').version, '1.1.0');
  remote = new Map(published.files);
  remote.set(catalogUrl, JSON.stringify({ ...published.snapshot.head, sequence: 9 }));
  await assert.rejects(cli.check(), /签名/);
  assert.equal(host.list()[0].version, '1.1.1');
  remote = onlineFixture([first.item], 3).files;
  await assert.rejects(cli.check(), /过期/);
  remote = published.files;
  payload = Buffer.alloc(next.bytes.length);
  await assert.rejects(runPluginCommand(cli, ['update']), /校验/);
  assert.equal(await readFile(host.publicFile('sketch','sketch.min.js'),'utf8'), '/* 1.1.0 */');
  payload = next.bytes;
  await host.withPlugin('sketch', () => assert.rejects(cli.install('sketch', true), /正在处理任务/));
  await host.change('sketch','disable');
  assert.match(await runPluginCommand(cli, ['update','sketch']), /1.1.1/);
  assert.equal(host.list()[0].status,'disabled');
  await host.change('sketch','enable');
  assert.equal(host.current('sketch').version, '1.1.1');
  await assert.rejects(host.importFile(first.archive), /覆盖/);
  const record = JSON.parse(await readFile(path.join(directory, 'sketch.json')));
  assert.deepEqual(record.proof, receipt(next.item));
  assert.deepEqual(record.rollback.proof, receipt(first.item));
  assert.match(await runPluginCommand(cli,['rollback','sketch']),/回退至 v1.1.0.*跳过 v1.1.1/);
  await cli.importFile(first.archive,await cli.previewImport(first.archive));
  assert.equal(host.list()[0].skipVersion,'1.1.1');
  assert.match(await runPluginCommand(host,['update']),/跳过 sketch v1.1.1/);
  assert.equal(host.current('sketch').version,'1.1.0');
  assert.match(await runPluginCommand(cli,['update','sketch']),/1.1.1/);
  assert.equal(host.list()[0].skipVersion,undefined);
  remote = onlineFixture([future.item], 3).files;
  assert.equal((await cli.check())[0].updateAvailable, false);
  assert.equal(createOfficialPluginStore(options).current('sketch').version, '1.1.1');
  const offline = createOfficialPluginStore({ ...options, directory: path.join(root, 'offline') });
  await assert.rejects(offline.importFile(next.archive), /plugin-catalog-v3\.json/);
  await writeFile(path.join(root, libraryName), next.catalog);
  await offline.importFile(next.archive);
  assert.equal(offline.current('sketch').version, '1.1.1');
  await writeFile(path.join(root, libraryName), future.catalog);
  const unsupported = error => /兼容性校验失败/.test(error.message) &&
    error.message.includes('插件接口 v' + future.item.apiVersion) && !error.message.includes(libraryName);
  await assert.rejects(offline.previewImport(future.archive), unsupported);
  await assert.rejects(offline.importFile(future.archive), unsupported);
  assert.equal(offline.current('sketch').version, '1.1.1');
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
  const manifest = pluginManifest('matcher', version, { id, name: '新搜索', nameEn: 'New search',category:'sample.enhancement',categoryName:'智能增强' });
  manifest.assets = { files:Object.keys(archive.files), web:Object.keys(archive.files) };
  archive.file('plugin.json', JSON.stringify(manifest));
  const bytes = await archive.generateAsync({ type: 'nodebuffer' });
  const item = { ...manifest, filename, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  const other = { ...pluginManifest('sketch', version), size: 1, sha256: '0'.repeat(64), filename: 'sketch-1.1.0.devkit-plugin' };
  await writeFile(catalogFile, signedCatalog(other));
  const items = [other, item, { ...item, id: 'future', logicalId: 'future', sha256: 'b'.repeat(64),
    filename: 'future-1.1.0.devkit-plugin', capability: 'unknown-v1' }];
  const catalog = signedCatalog(...items);
  let remote = onlineFixture(items).files;
  const options = { catalogFile, publicKey, directory: path.join(root, 'online'), fetchPackage: async url => {
    if (remote.has(url)) return new Response(remote.get(url));
    assert.equal(url, pluginBase + filename);
    return new Response(bytes);
  } };
  const store = createOfficialPluginStore(options);
  assert.equal(store.list().length, 1);
  assert.match(await runPluginCommand(store, ['check']), /【智能增强】/);
  assert.equal(store.list().length, 2);
  await store.install(id);
  await rm(path.join(options.directory, 'catalog-v3.json'));
  assert.equal(createOfficialPluginStore(options).searchProvider().id, id);
  assert.throws(() => store.publicFile(id, 'plugin.json'));
  const offline = createOfficialPluginStore({ ...options, directory: path.join(root, 'offline') });
  await writeFile(path.join(root, filename), bytes);
  await writeFile(path.join(root, libraryName), catalog);
  const fromFolder = createOfficialPluginStore({ ...options, directory: path.join(root, 'folder-installed') });
  await fromFolder.setOfflineFolder(root);
  const local = await fromFolder.scanOffline();
  assert.equal(local.packages[0].plugin.id, id);
  assert.equal(fromFolder.list().length, 1);
  await fromFolder.installOffline(id, item.sha256, filename);
  assert.equal(fromFolder.searchProvider().id, id);
  // The online source follows only the latest verified remote listing.
  remote = onlineFixture([other], 2).files;
  const onlyRemote = createOfficialPluginStore({ ...options, directory: fromFolder.directory });
  assert.deepEqual((await onlyRemote.check()).filter(p => p.online).map(p => p.id), ['sketch']);
  assert.deepEqual((await onlyRemote.scanOffline()).packages.map(p => p.plugin.id), [id]);
  assert.equal(onlyRemote.has(id), true);
  await assert.rejects(runPluginCommand(onlyRemote, ['install', id]), /在线库/);
  remote = onlineFixture(items, 3).files;
  assert.deepEqual((await fromFolder.check()).filter(p => p.online).map(p => p.id).sort(), [id, 'sketch']);
  remote = onlineFixture([other], 4).files;
  assert.equal((await onlyRemote.check()).find(p => p.id === id).online, false);
  await offline.importFile(path.join(root, filename));
  assert.equal(offline.searchProvider().id, id);
  await offline.change(id, 'disable');
  assert.equal(offline.searchProvider(), undefined);
  assert.match(await runPluginCommand(offline, ['uninstall', id]), /新搜索.*已卸载/);
  assert.equal(offline.list().length, 1);
});

for (const [id, tool] of [['echo', 'echo-inspect'], ['cleaner', 'cleaner']]) {
  test(`${id} binds only its own tool and exposes the worker only while enabled`, t => checkToolPlugin(t, id, tool));
}

async function checkToolPlugin(t, id, tool) {
  const folder = await mkdtemp(path.join(tmpdir(), 'devkit-tool-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const catalog = validateCatalog(fixtureCatalog(), publicKey);
  const descriptor = catalog.find(p => p.id === id);
  assert.deepEqual(descriptor.tools, [tool]);
  const archive = new JSZip();
  archive.file('plugin.json', JSON.stringify(pluginManifest(id, descriptor.version)));
  archive.file('tool.js', '/* tool worker */');
  const bytes = await archive.generateAsync({ type: 'nodebuffer' });
  const item = { ...descriptor, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  assert.ok(supportedPlugin(item));
  for (const changes of [{tools:['undeclared-fixture-tool']}, {tools:[tool,'json']}, {tools:['text']}, {tools:[]}, {id:'other'}, {apiVersion:2}, {platforms:['linux-x64']}])
    assert.equal(supportedPlugin({ ...item, ...changes }), false);
  const catalogFile = path.join(folder, libraryName), offline = path.join(folder, item.filename);
  const proof = signedCatalog(item);
  await writeFile(catalogFile, proof);
  const { files } = onlineFixture([item]);
  const store = createOfficialPluginStore({ publicKey, catalogFile, directory:path.join(folder,'plugins'),
    fetchPackage: async url => new Response(files.get(url) ?? bytes) });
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
    const zip = new JSZip(), id = 'sketch';
    const manifest = pluginManifest(id, version, { name: '绘图' });
    zip.file('plugin.json', JSON.stringify(manifest));
    zip.file('sketch.min.js', script);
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
  return { folder, directory, proof:path.join(folder,libraryName), pack, first, create, store:create() };
}

test('a signed marker for an unsupported API cannot register tools until a compatible package replaces it', async t => {
  const { directory, first, store } = await offlineFixture(t);
  const unsupported = { ...first.item, version: '1.0.1', filename: 'sketch-1.0.1.devkit-plugin',
    sha256: '9'.repeat(64), apiVersion: 42 };
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'sketch.json'), JSON.stringify({
    status: 'enabled', sha256: unsupported.sha256, proof: receipt(unsupported),
  }));
  assert.equal(store.list()[0].status, 'incompatible');
  assert.equal(store.has('sketch'), false);
  assert.deepEqual(store.snapshot().registry.tools, {});
  await assert.rejects(store.change('sketch', 'enable'), /匹配/);
  await writeFile(first.archive, first.bytes);
  await store.importFile(first.archive);
  assert.equal(store.snapshot().registry.tools['sketch-diagram'], 'sketch');
  await store.change('sketch', 'disable');
  assert.deepEqual(store.snapshot().registry.tools, {});
});

test('a signed digest cannot activate an archive whose manifest omits the declared contributions', async t => {
  const { first, store, proof } = await offlineFixture(t);
  const archive = new JSZip();
  archive.file('plugin.json', JSON.stringify({ ...first.item, contributes: undefined }));
  archive.file('sketch.min.js', 'fixture');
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
  assert.equal(store.has('sketch'), false);
  await reopened.clearOfflineFolder();
  await assert.rejects(store.installOffline('sketch', first.item.sha256, first.item.filename), /先选择/);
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
  assert.match(result.warning, /plugin-catalog-v3\.json/);
  assert.equal(result.packages.length, 2);
  assert.match(result.packages.find(p => p.filename === '损坏.devkit-plugin').problem, /校验失败/);
  const { id, sha256, filename } = result.packages[0].plugin;
  await assert.rejects(store.installOffline('echo', sha256, filename), /重新扫描/);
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
  assert.equal(store.has('sketch'), false);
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
  const saved = onlineFixture([next.item]).snapshot;
  await writeFile(path.join(directory,'catalog-v3.json'), JSON.stringify(saved));
  await writeFile(path.join(directory,'.catalog-head.json'), JSON.stringify(saved.head));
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
  assert.equal(await readFile(create().publicFile(id, 'sketch.min.js'), 'utf8'), '1.1.2');
});

test('startup inventory defers disabled files without presenting an installed revision or authorizing them', async t => {
  const { first, store, create, directory } = await offlineFixture(t);
  const { id, sha256 } = first.item;
  await writeFile(first.archive, first.bytes);
  await store.importFile(first.archive);
  await store.change(id,'disable');
  const host = create();
  const { prepareProjectConfigs } = await import('./project-configs.mjs');
  const requested = [], assetRoot = path.join(directory,id,sha256);
  const stat = fs.lstatSync;
  const observer = t.mock.method(fs, 'lstatSync', (name, options) => {
    if (name === assetRoot || String(name).startsWith(assetRoot + path.sep)) requested.push(name);
    return stat(name, options);
  });
  let initial;
  try {
    syncBuiltinESMExports();
    await prepareProjectConfigs(path.join(path.dirname(directory),'startup-configs'), [], host);
    await host.warm();
    initial = host.snapshot({deferDisabled:true});
    assert.deepEqual(requested, []);
  } finally {
    observer.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(initial.plugins[0].verificationPending,true);
  assert.equal(initial.plugins[0].installedSha256,undefined);
  assert.equal(initial.revisions[id],undefined);
  assert.throws(()=>host.publicFile(id,'sketch.min.js'));
  await host.warm('disabled');
  assert.equal(host.list()[0].installedSha256,sha256);
  const asset = path.join(directory,id,sha256,'sketch.min.js');
  await writeFile(asset, 'corrupt');
  assert.equal(host.snapshot({deferDisabled:true}).revisions[id],undefined);
  assert.equal(host.list()[0].status,'incompatible');
  await assert.rejects(host.change(id,'enable'));
  await writeFile(asset, first.item.version);
  await host.change(id,'enable');
  assert.equal(host.snapshot({deferDisabled:true}).revisions[id],sha256);
});

test('warm runtime projections isolate callers and recheck signed markers, CLI changes and asset identities', async t => {
  const { first, store, create, directory } = await offlineFixture(t);
  const {id,sha256} = first.item;
  await writeFile(first.archive, first.bytes);
  await store.importFile(first.archive);
  const host = create();
  const warming = host.warm();
  assert.equal(host.warm(),warming);
  await warming;
  const cached = host.runtime();
  assert.equal(cached.plugins,undefined);
  assert.equal(cached.revisions[id],sha256);
  cached.revisions[id] = 'tampered';
  host.current(id).assets.web.length = 0;
  const publicFile = host.publicFile(id, 'sketch.min.js');
  assert.equal(host.runtime().revisions[id],sha256);
  await store.change(id,'disable');
  assert.equal(host.runtime().revisions[id],undefined);
  await store.change(id,'enable');
  assert.equal(host.runtime().revisions[id],sha256);
  const marker = path.join(directory, id + '.json');
  const json = await readFile(marker,'utf8');
  const record = JSON.parse(json);
  record.proof.signature = (record.proof.signature.startsWith('a') ? 'b' : 'a') + record.proof.signature.slice(1);
  assert.equal(JSON.stringify(record).length,json.length);
  await writeFile(marker,JSON.stringify(record));
  assert.equal(host.runtime().revisions[id],undefined);
  await writeFile(marker,json);
  assert.equal(host.runtime().revisions[id],sha256);
  const bytes = await readFile(publicFile);
  await writeFile(publicFile,Buffer.alloc(bytes.length));
  assert.equal(host.runtime().revisions[id],undefined);
  assert.throws(()=>host.publicFile(id,'sketch.min.js'));
  await writeFile(publicFile,bytes);
  assert.equal(host.runtime().revisions[id],sha256);
});

test('a rejected marker is rechecked after an equal-size repair in one filesystem tick', async t => {
  const { first, store, create, directory } = await offlineFixture(t);
  const { id, sha256 } = first.item;
  await writeFile(first.archive, first.bytes);
  await store.importFile(first.archive);
  const file = path.join(directory, id + '.json');
  const original = await readFile(file, 'utf8');
  const record = JSON.parse(original);
  record.proof.signature = (record.proof.signature[0] === 'a' ? 'b' : 'a') + record.proof.signature.slice(1);
  const damaged = JSON.stringify(record);
  assert.equal(Buffer.byteLength(damaged), Buffer.byteLength(original));
  await writeFile(file, damaged);
  const host = create();
  const stat = fs.lstatSync;
  const fixed = stat(file, { bigint: true });
  // Simulate two writes in the same timestamp tick. Keep all real disk reads
  // and verification intact and restore the named import before yielding.
  const stub = t.mock.method(fs, 'lstatSync', (name, options) =>
    name === file && options?.bigint ? fixed : stat(name, options));
  // The pinned descriptor and the path see the same filesystem clock.
  // Keep inode, link count, length and all other file attributes real.
  const fstat = fs.fstatSync;
  const clock = t.mock.method(fs,'fstatSync',(fd,options)=>{
    const current=fstat(fd,options);
    if (current.dev===fixed.dev && current.ino===fixed.ino) {
      current.ctimeNs=fixed.ctimeNs;
      current.mtimeNs=fixed.mtimeNs;
    }
    return current;
  });
  try {
    syncBuiltinESMExports();
    assert.equal(host.runtime().revisions[id], undefined);
    fs.writeFileSync(file, original);
    assert.equal(host.runtime().revisions[id], sha256);
  } finally {
    clock.mock.restore();
    stub.mock.restore();
    syncBuiltinESMExports();
  }
});

test('entry digests revoke non-empty, same-size and missing files and a verified reinstall repairs them', async t => {
  const { first, store, create, directory } = await offlineFixture(t);
  const id = first.item.id;
  await writeFile(first.archive, first.bytes);
  await store.importFile(first.archive);
  const file = store.publicFile(id, 'sketch.min.js');
  await store.withPlugin(id, () => assert.rejects(store.importFile(first.archive), /正在处理任务/));
  assert.equal(await readFile(file, 'utf8'), first.item.version);
  for (const value of ['x', '9.9.9', null]) {
    if (value === null) await rm(file);
    else await writeFile(file, value);
    assert.equal(store.has(id), false);
    assert.equal(create().has(id), false);
    assert.equal(store.list()[0].status, 'incompatible');
    assert.deepEqual(store.snapshot().registry.tools, {});
    await store.importFile(first.archive);
    assert.equal(store.has(id), true);
    assert.equal(await readFile(file, 'utf8'), first.item.version);
  }
  await store.change(id, 'disable');
  await writeFile(file, 'broken');
  await store.importFile(first.archive);
  assert.equal(store.list()[0].status, 'disabled');
  assert.equal(await readFile(file, 'utf8'), first.item.version);

  // Re-import must restore a missing file inventory before activation.
  const marker = path.join(directory, id + '.json');
  const incomplete = JSON.parse(await readFile(marker));
  delete incomplete.files;
  await writeFile(marker, JSON.stringify(incomplete));
  await writeFile(file, 'x');
  await store.importFile(first.archive);
  assert.equal(await readFile(file, 'utf8'), first.item.version);
  assert.ok(JSON.parse(await readFile(marker)).files['sketch.min.js'].sha256);
});

for (const method of ['import', 'folder']) {
  test(method + ' keeps the signed bundled installation across host catalog changes without an online cache', async t => {
    const { first, folder, store, create, directory, pack } = await offlineFixture(t);
    const { id, sha256, filename } = first.item;
    await writeFile(first.archive, first.bytes);
    if (method === 'import') await store.importFile(first.archive);
    else {
      await store.setOfflineFolder(folder);
      await store.installOffline(id, sha256, filename);
      await store.change(id, 'disable');
    }
    const next = await pack('1.1.1');
    await writeFile(path.join(directory, '..', 'base.json'), signedCatalog(next.item));
    await rm(folder, { recursive: true });
    const reopened = create();
    const row = reopened.list()[0];
    assert.equal(row.installedVersion, first.item.version);
    assert.equal(row.updateAvailable, true);
    assert.equal(row.status, method === 'import' ? 'enabled' : 'disabled');
    const marker = path.join(directory, id + '.json');
    const saved = JSON.parse(await readFile(marker));
    saved.proof.plugins[0].description = 'changed';
    await writeFile(marker, JSON.stringify(saved));
    assert.equal(create().list()[0].status, 'incompatible');
    assert.equal(create().has(id), false);
  });
}


test('a failed marker commit restores the exact previous extraction and leaves it usable', {
  skip: process.platform === 'win32' || process.getuid?.() === 0,
}, async t => {
  const { first, store, directory } = await offlineFixture(t);
  const id = first.item.id;
  await writeFile(first.archive, first.bytes);
  await store.importFile(first.archive);
  const directoryBefore = path.dirname(store.publicFile(id, 'sketch.min.js'));
  const original = path.join(directoryBefore, 'rollback-check.txt');
  await writeFile(original, 'previous');
  await chmod(directory, 0o555);
  try {
    // The package subdirectory is still writable. Only creating the new
    // marker in its parent fails, after both directory moves.
    await assert.rejects(store.importFile(first.archive), { code: 'EACCES' });
    assert.equal(await readFile(original, 'utf8'), 'previous');
    assert.equal(store.has(id), true);
  } finally { await chmod(directory, 0o755); }
  await store.importFile(first.archive);
  await assert.rejects(readFile(original), { code: 'ENOENT' });
  assert.equal(store.has(id), true);
});

test('inventory-only markers survive catalog removal but provide no install or execution authority', async t => {
  const { first, directory } = await offlineFixture(t);
  const id = 'clockwork';
  const removed = { ...pluginManifest(id, '1.0.2'), apiVersion: 99,
    filename: id + '-1.0.2.devkit-plugin', size: 100, sha256: 'a'.repeat(64) };
  const proof = receipt(removed);
  await mkdir(directory);
  await writeFile(path.join(directory, id + '.json'), JSON.stringify({ status: 'disabled', sha256: removed.sha256, proof }));
  await writeFile(path.join(directory, 'duo.json'), '{');
  const forged = { ...pluginManifest('echo', '1.1.0'), filename: 'echo-1.1.0.devkit-plugin', size: 100, sha256: 'b'.repeat(64) };
  await writeFile(path.join(directory, 'echo.json'), JSON.stringify({
    status: 'enabled', sha256: forged.sha256, proof: { ...proof, plugins: [forged] },
  }));
  const foreign = process.platform === 'win32' ? 'socket-driver-linux-arm64' : 'socket-driver-win32-x64';
  const driver = { ...pluginManifest(foreign, '1.1.0'), filename: foreign + '-1.1.0.devkit-plugin', size: 100, sha256: 'd'.repeat(64) };
  await writeFile(path.join(directory, foreign + '.json'), JSON.stringify({
    status: 'enabled', sha256: driver.sha256, proof: receipt(driver),
  }));
  const damaged = { ...pluginManifest('gallery', '1.1.0'), filename: 'gallery-1.1.0.devkit-plugin', size: 100, sha256: 'e'.repeat(64) };
  await writeFile(path.join(directory, 'gallery.json'), JSON.stringify({
    status: 'invalid', sha256: damaged.sha256, proof: receipt(damaged),
  }));
  await mkdir(path.join(directory, 'not-a-file.json'));
  if (process.platform !== 'win32') await symlink(path.join(directory, 'duo.json'), path.join(directory, 'linked.json'));
  const { files } = onlineFixture([first.item]);
  const store = createOfficialPluginStore({ directory, publicKey, catalogFile: path.join(directory, '..', 'base.json'),
    fetchPackage: async url => {
      assert.ok(files.has(url));
      return new Response(files.get(url));
    } });
  const rows = store.list().filter(item => item.localOnly);
  assert.deepEqual(rows.map(item => item.id).sort(), [id, 'duo', 'echo', 'gallery', foreign]);
  assert.equal(rows.find(p => p.id === foreign).recordedVersion, '1.1.0');
  assert.equal(rows.find(p => p.id === 'gallery').recordedVersion, '1.1.0');
  assert.equal(rows.find(p => p.id === 'gallery').preference, undefined);
  const old = rows.find(p => p.id === id);
  assert.equal(old.recordedVersion, '1.0.2');
  assert.equal(old.preference, 'disabled');
  assert.equal(rows.find(p => p.id === 'duo').preference, undefined);
  assert.equal(rows.find(p => p.id === 'echo').recordedVersion, undefined);
  for (const row of rows) {
    assert.equal(row.status, 'incompatible');
    assert.ok(!row.online && !row.url && !row.contributes && !row.sha256);
    assert.equal(store.has(row.id), false);
    await assert.rejects(store.install(row.id), /未收录/);
    await assert.rejects(store.change(row.id, 'enable'), /未收录/);
    assert.throws(() => store.publicFile(row.id, 'ui.js'));
  }
  assert.deepEqual(store.snapshot().revisions, {});
  const text = await runPluginCommand(store, ['list']);
  assert.match(text, /clockwork.*停用.*1\.0\.2/);
  assert.match(text, /duo.*启停未知.*未知/);
  assert.match(await runPluginCommand(store, ['check']), /clockwork.*暂无在线版本可核对.*1\.0\.2/);
  const updated = await runPluginCommand(store, ['update']);
  assert.match(updated, /clockwork.*1\.0\.2.*停用.*在线库没有/);
  assert.doesNotMatch(updated, /均为最新/);
  await assert.rejects(runPluginCommand(store, ['update', id]), /clockwork.*1\.0\.2.*停用.*在线库没有/);
  await assert.rejects(runPluginCommand(store, ['update', 'sketch']), /未找到已安装/);
  for (const row of rows) await store.change(row.id, 'uninstall', row);
  assert.deepEqual(store.list().map(p => p.id), ['sketch']);
});

test('a bundled version is not reported as installed when the online catalog omits an incompatible local version', async () => {
  const rows = [{ id: 'clockwork', status: 'incompatible', version: '1.1.0', recordedVersion: '1.0.2', preference: 'disabled', online: false }];
  const store = { list: () => rows, check: async () => rows };
  for (const command of ['list', 'check', 'update']) {
    const output = await runPluginCommand(store, [command]);
    assert.match(output, /1\.0\.2/);
    assert.match(output, /停用/);
    assert.doesNotMatch(output, /1\.1\.0|均为最新|未找到已安装/);
  }
});

test('queued background activation is cancelled after disable, uninstall or replacement while ordinary calls still fail', async t => {
  const { first, store, directory } = await offlineFixture(t);
  const { id, sha256 } = first.item;
  await writeFile(first.archive, first.bytes);
  await store.importFile(first.archive);
  let opens = 0;
  const open = () => ++opens;
  assert.equal(await store.withPlugin(id, open, sha256), 1);
  await store.withPlugin(id, open, '0'.repeat(64));
  await store.change(id, 'disable');
  await store.withPlugin(id, open, sha256);
  await assert.rejects(store.withPlugin(id, open));
  await store.change(id, 'enable');
  assert.equal(await store.withPlugin(id, open, sha256), 2);
  await assert.rejects(store.withPlugin(id, () => { throw Error('open failed'); }, sha256), /open failed/);
  await store.change(id, 'uninstall');
  await store.withPlugin(id, open, sha256);
  await assert.rejects(store.withPlugin(id, open));
  assert.equal(opens, 2);

  // The external owner commits an uninstall while startup waits on its lock.
  await store.importFile(first.archive);
  const { acquireProjectLock } = await import('./project-lock.mjs');
  const release = await acquireProjectLock(path.join(directory, id));
  const pending = store.withPlugin(id, open, sha256);
  try { await rm(path.join(directory, id + '.json')); }
  finally { await release(); }
  assert.equal(await pending, undefined);
  assert.equal(opens, 2);
});

test('bulk CLI update reads final service consent once and preserves the result order',async()=>{
  const plugins=Array.from({length:1000},(_,i)=>({
    id:'sample-'+i, name:'Sample '+i, version:'2.0.0', online:true, updateAvailable:true,
    status:'disabled', service:{consent:{enable:'Check service permissions.'}},
  }));
  let scans=0, installed=0;
  const result=await runPluginCommand({
    check:async()=>plugins, install:async()=>{ installed++; },
    list:()=>{ scans++; return plugins.toReversed(); },
  },['update']);
  assert.equal(installed,1000);
  assert.equal(scans,1);
  const lines=result.split('\n');
  assert.equal(lines.length,2000);
  assert.match(lines[1],/enable sample-0。/);
  assert.match(lines.at(-1),/enable sample-999。/);
});

test('a restored stale cache cannot authorize any installation or sharing after a newer head was committed',async t=>{
  const {directory,folder,first,pack}=await offlineFixture(t);
  const newer=await pack('1.2.0');
  const old=onlineFixture([first.item],3);
  const current=onlineFixture([newer.item],4,old.snapshot);
  const page=path.join(directory,'catalog-v3.json');
  const head=path.join(directory,'.catalog-head.json');
  const pending=path.join(directory,'.catalog-next.json');
  let net=old.files;
  const create=()=>createOfficialPluginStore({directory,publicKey,fetchPackage:async url=>{
    assert.ok(net.has(url),'a stale cached package must not be requested');
    return new Response(net.get(url));
  }});
  const store=create();
  await store.check();
  const stale=await readFile(page);
  const selected=store.list()[0];
  net=current.files;
  await store.check();
  const latest=await readFile(page);
  await writeFile(first.archive,first.bytes);
  await writeFile(page,stale);
  await store.setOfflineFolder(folder);
  for (const client of [store,create()]) {
    assert.deepEqual(client.list(),[]);
    assert.ok(client.snapshot({summary:true}).catalogSummary.needsSync);
    await assert.rejects(client.install(first.item.id,false,true,selected));
    await assert.rejects(runPluginCommand(client,['import',first.archive]),/重新同步/);
    assert.ok((await client.scanOffline()).packages.every(p=>!p.plugin));
    assert.equal(client.current(first.item.id),undefined);
  }
  net=old.files;
  await assert.rejects(store.check(),/过期/);
  // The signed commit point may already have moved when a process exits.
  await writeFile(pending,latest);
  assert.equal(create().list()[0].version,'1.2.0');
  net=current.files;
  await store.check();
  assert.deepEqual(await readFile(page),latest);
  await assert.rejects(readFile(pending),{code:'ENOENT'});
  await writeFile(head,JSON.stringify(old.snapshot.head));
  net=old.files;
  await assert.rejects(create().check(),/过期/);
  assert.deepEqual(create().list(),[]);
  net=current.files;
  assert.equal((await create().check())[0].version,'1.2.0');
  await rm(head);
  assert.deepEqual(create().list(),[]);
  await create().check();
  assert.deepEqual(JSON.parse(await readFile(head)),current.snapshot.head);
  await assert.rejects(store.importFile(first.archive),/校验失败/);
});

test('rollback preflight and confirmation verify the previous files independently',async t=>{
  const {directory,first,pack,proof,store}=await offlineFixture(t);
  const second=await pack('1.2.0');
  for (const {item,archive,bytes} of [first,second]) {
    await writeFile(proof,signedCatalog(item));
    await writeFile(archive,bytes);
    await store.importFile(archive);
  }
  const [original]=store.list();
  assert.equal(original.rollbackVersion,first.item.version);
  const file=path.join(directory,first.item.id,first.item.sha256,'sketch.min.js');
  await writeFile(file,'wrong');
  const [broken]=store.list();
  assert.equal(broken.rollbackVersion,undefined);
  assert.match(broken.rollbackProblem,/缺失或已损坏/);
  await assert.rejects(store.change('sketch','rollback',original),/回退/);
  await assert.rejects(runPluginCommand(store,['rollback','sketch']),/损坏/);
  assert.equal(store.current('sketch').version,second.item.version);
});

test('uninstalling an unverified record never removes files named by an online digest',async t=>{
  const {directory,first,store}=await offlineFixture(t);
  const dir=path.join(directory,'sketch',first.item.sha256);
  await mkdir(dir,{recursive:true});
  await writeFile(path.join(dir,'keep.txt'),'private');
  await writeFile(path.join(directory,'sketch.json'),JSON.stringify({status:'enabled',sha256:first.item.sha256}));
  assert.equal(store.list()[0].recordOnly,true);
  assert.match(await runPluginCommand(store,['uninstall','sketch']),/仅移除了安装记录.*保留/);
  assert.equal(await readFile(path.join(dir,'keep.txt'),'utf8'),'private');
  assert.equal(store.list()[0].status,'available');
});
