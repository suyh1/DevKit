import { fixtureCatalog, historicalCatalog, pluginManifest, publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { listen, closeListener } from './http-listener.mjs';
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

// Recreate an actual pre-V2 installation, including its manifest and extraction hashes.
// Production keys, remote assets and a pre-existing profile are never needed.
async function historicalFixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-v1-'));
  t.after(() => rm(root, {recursive:true, force:true, maxRetries:3}));
  const keys = generateKeyPairSync('ed25519');
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  const id = 'sample-editor', media = path.join(root,'media');
  await mkdir(media);
  const signCatalog = (schema, row) => {
    const data = {schema,plugins:[row]};
    return {...data, signature:sign(null,Buffer.from(JSON.stringify(data)),keys.privateKey).toString('base64')};
  };
  async function pack(schema) {
    const version = schema + '.0.0';
    const manifest = {id,version,name:'Sample',nameEn:'Sample',description:'fixture',icon:'test',
      kind:'tool',apiVersion:3,capability:adapterTypes.worker,categoryName:'示例',categoryEn:'Example',
      platforms:['all'],contributes:{tools:['inspect']},tools:['inspect'],category:'sample'};
    if (schema === 2) Object.assign(manifest,{format:2,publisher:'suyh1',logicalId:id,
      category:'sample.edit',taxonomyVersion:'1.0',domains:['sample'],outcome:'Edit text',
      primaryEntry:'tools/inspect',assets:{files:['tool.js'],web:[]}});
    const zip = new JSZip(), files = {}, contents = {'plugin.json':JSON.stringify(manifest),'tool.js':'// version ' + version};
    for (const [name,text] of Object.entries(contents)) {
      zip.file(name,text);
      files[name] = {sha256:digest(text),size:Buffer.byteLength(text)};
    }
    const bytes = await zip.generateAsync({type:'nodebuffer'});
    const sha256 = digest(bytes), filename = id + '-' + version + '.devkit-plugin';
    const row = {...manifest,filename,url:pluginBase+filename,sha256,size:bytes.length};
    const proof = signCatalog(schema,row);
    return {row,proof,contents,bytes,record:{proof,files,sha256,status:'enabled'}};
  }
  const old = await pack(1), next = await pack(2);
  const archive = path.join(media,old.row.filename), catalogFile = path.join(media,'official-plugins.json');
  await writeFile(catalogFile,JSON.stringify(old.proof));
  await writeFile(archive,old.bytes);
  const directory = path.join(root,'profile'), marker = path.join(directory,id+'.json');
  const options = {directory,publicKey:keys.publicKey,fetchPackage:() => assert.fail('unexpected network access')};
  const open = extra => createOfficialPluginStore({...options,...extra});
  return {root,media,id,old,next,archive,catalogFile,open,marker,directory,signCatalog,key:keys.publicKey};
}

const requiresUpdate = /旧版.*更新/;
test('authenticate old catalogs before rejecting them on every platform and at both import endpoints', async t => {
  const {old,key,open,catalogFile,archive,signCatalog,next} = await historicalFixture(t);
  assert.throws(() => validateCatalog({...old.proof,plugins:[next.row]},key), /签名无效/);
  assert.throws(() => validateCatalog(old.proof,key), requiresUpdate);
  assert.throws(() => validateCatalog(signCatalog(1,next.row),key), requiresUpdate);
  assert.throws(() => validateCatalog(signCatalog(2,old.row),key));
  for (const platform of ['win32-x64','linux-x64','linux-arm64','darwin-arm64']) {
    assert.equal(supportedPluginFor(old.row,platform),false);
    assert.equal(supportedPluginFor(next.row,platform),true);
  }
  for (const store of [open(),open({catalogFile})]) {
    await assert.rejects(store.previewImport(archive),requiresUpdate);
    await assert.rejects(store.importFile(archive),requiresUpdate);
    await assert.rejects(runPluginCommand(store,['import',archive]),requiresUpdate);
    assert.deepEqual(store.snapshot().registry.tools,{});
    assert.equal(store.has(old.row.id),false);
  }
});

test('old files cannot be activated from offline, cached, online or LAN catalogs', async t => {
  const {open,media,directory,id,old} = await historicalFixture(t);
  const {proof,row} = old;
  await mkdir(directory);
  await writeFile(path.join(directory,'catalog.json'),JSON.stringify(proof));
  const store = open({fetchPackage:async url => {
    assert.equal(url,catalogUrl);
    return new Response(JSON.stringify(proof));
  }});
  assert.deepEqual(store.list(),[]);
  await assert.rejects(store.check(),requiresUpdate);
  await assert.rejects(store.install(id),requiresUpdate);
  await store.setOfflineFolder(media);
  const scan = await store.scanOffline();
  assert.equal(scan.packages.length,1);
  assert.equal(scan.packages[0].plugin,undefined);
  assert.match(scan.packages[0].problem,requiresUpdate);
  await assert.rejects(store.installOffline(id,row.sha256,row.filename),requiresUpdate);
  assert.match(await runPluginCommand(store,['offline']),requiresUpdate);
  const server = http.createServer((req,res) => {
    assert.equal(req.url,'/v1/index.json');
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({schema:1,catalogs:[proof],hashes:[row.sha256]}));
  });
  await listen(server,0,'127.0.0.1');
  t.after(()=>closeListener(server));
  const address = 'http://127.0.0.1:' + server.address().port;
  await assert.rejects(store.library.scan(address),requiresUpdate);
  await assert.rejects(store.library.install({address,id,sha256:row.sha256}),/重新读取/);
  assert.deepEqual(store.snapshot().revisions,{});
});

test('a complete old installation stays inert and never becomes a rollback or authorization source', async t => {
  const {root,open,marker,directory,id,old,next,archive} = await historicalFixture(t);
  const extracted = path.join(directory,id,old.row.sha256);
  await mkdir(extracted,{recursive:true});
  for (const [name,content] of Object.entries(old.contents)) await writeFile(path.join(extracted,name),content);
  await writeFile(marker,JSON.stringify({...old.record,themeAccess:{sample:['portal']}}));
  const store = open();
  assert.equal(store.has(id),false);
  assert.equal(store.list()[0].status,'incompatible');
  assert.equal(store.list()[0].recordedVersion,old.row.version);
  await assert.rejects(store.change(id,'enable'),requiresUpdate);
  await assert.rejects(store.withPlugin(id,assert.fail),requiresUpdate);
  await assert.rejects(store.invoke(id,'run',{}, {},assert.fail),requiresUpdate);
  assert.throws(()=>store.publicFile(id,'tool.js'));
  const file = path.join(root,next.row.filename);
  await writeFile(file,next.bytes);
  await writeFile(path.join(root,'official-plugins.json'),JSON.stringify(next.proof));
  await store.importFile(file);
  const current = JSON.parse(await readFile(marker));
  assert.equal(current.themeAccess,undefined);
  assert.equal(current.rollback,undefined);
  assert.equal(store.current(id).sha256,next.row.sha256);
  await assert.rejects(store.importFile(archive),requiresUpdate);
  await assert.rejects(open({fetchPackage:async()=>new Response(JSON.stringify(old.proof))}).check(),requiresUpdate);
  await mkdir(extracted,{recursive:true});
  for (const [name,content] of Object.entries(old.contents)) await writeFile(path.join(extracted,name),content);
  await writeFile(marker,JSON.stringify({...current,rollback:old.record}));
  assert.equal(store.list()[0].rollbackVersion,undefined);
  await assert.rejects(store.change(id,'rollback'),/回退/);
  assert.equal(open().current(id).sha256,next.row.sha256);
  await store.change(id,'uninstall');
  assert.equal(open().has(id),false);
});

test('signed catalogs allow only exact legacy and batch asset URLs in the official release repository', () => {
  const root = 'https://github.com/suyh1/DevKit-Plugins/releases/download/';
  assert.equal(catalogUrl, root + 'plugin-catalog-v2/official-plugins.json');
  const filename = 'sketch-1.1.0.devkit-plugin', tag = 'plugins-20261212-abcdef012345';
  const entry = { ...pluginManifest('sketch', '1.1.0'), filename, size: 12, sha256: 'a'.repeat(64) };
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
  const manifest = pluginManifest('sketch', '1.1.0', { name: 'Sketch' });
  archive.file('plugin.json', JSON.stringify(manifest));
  archive.file('sketch.min.js', '/* fixture */');
  const packed = await archive.generateAsync({ type: 'nodebuffer' });
  const sha256 = createHash('sha256').update(packed).digest('hex'), filename = 'sketch-1.1.0.devkit-plugin';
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
  let remote = next.catalog, payload = next.bytes;
  const options = { publicKey, catalogFile, directory, fetchPackage: async url => new Response(url === catalogUrl ? remote : payload) };
  const cli = createOfficialPluginStore(options), host = createOfficialPluginStore(options);
  await cli.importFile(first.archive);
  const checked = JSON.parse(await runPluginCommand(cli, ['check','--json']));
  assert.equal(checked[0].updateAvailable, true);
  assert.equal(host.current('sketch').version, '1.1.0');
  remote = next.catalog.replace('1.1.1', '9.0.0');
  await assert.rejects(cli.check(), /签名/);
  assert.equal(host.list()[0].version, '1.1.1');
  remote = first.catalog;
  await assert.rejects(cli.check(), /过期/);
  remote = next.catalog;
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
  remote = future.catalog;
  assert.equal((await cli.check())[0].updateAvailable, false);
  assert.equal(createOfficialPluginStore(options).current('sketch').version, '1.1.1');
  const offline = createOfficialPluginStore({ ...options, directory: path.join(root, 'offline') });
  await assert.rejects(offline.importFile(next.archive), /official-plugins.json/);
  await writeFile(path.join(root, 'official-plugins.json'), next.catalog);
  await offline.importFile(next.archive);
  assert.equal(offline.current('sketch').version, '1.1.1');
  await writeFile(path.join(root, 'official-plugins.json'), future.catalog);
  const unsupported = error => /兼容性校验失败/.test(error.message) &&
    error.message.includes('插件接口 v' + future.item.apiVersion) && !error.message.includes('official-plugins.json');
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
  const catalog = signedCatalog(other, item, { ...item, id: 'future', logicalId:'future', filename: 'future-1.1.0.devkit-plugin', capability: 'unknown-v1' });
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
  assert.deepEqual((await onlyRemote.check()).filter(p => p.online).map(p => p.id), ['sketch']);
  assert.deepEqual((await onlyRemote.scanOffline()).packages.map(p => p.plugin.id), [id]);
  assert.equal(onlyRemote.has(id), true);
  await assert.rejects(runPluginCommand(onlyRemote, ['install', id]), /在线库/);
  assert.deepEqual((await fromFolder.check()).filter(p => p.online).map(p => p.id).sort(), [id, 'sketch']);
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
  const catalog = fixtureCatalog();
  const descriptor = catalog.plugins.find(p => p.id === id);
  assert.deepEqual(descriptor.tools, [tool]);
  const archive = new JSZip();
  archive.file('plugin.json', JSON.stringify(pluginManifest(id, descriptor.version)));
  archive.file('tool.js', '/* tool worker */');
  const bytes = await archive.generateAsync({ type: 'nodebuffer' });
  const item = { ...descriptor, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  assert.ok(supportedPlugin(item));
  for (const changes of [{tools:['undeclared-fixture-tool']}, {tools:[tool,'json']}, {tools:['text']}, {tools:[]}, {id:'other'}, {apiVersion:2}, {platforms:['linux-x64']}])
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
  return { folder, directory, proof:path.join(folder,'official-plugins.json'), pack, first, create, store:create() };
}

test('an old signed marker cannot register tools until a compatible package replaces it', async t => {
  const { directory, first, store } = await offlineFixture(t);
  const legacy = { ...first.item, version: '1.0.1', filename: 'sketch-1.0.1.devkit-plugin',
    sha256: '9'.repeat(64), contributes: undefined };
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'sketch.json'), JSON.stringify({
    status: 'enabled', sha256: legacy.sha256, proof: JSON.parse(historicalCatalog(legacy)),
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
  assert.match(result.warning, /official-plugins.json/);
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
  try {
    syncBuiltinESMExports();
    assert.equal(host.runtime().revisions[id], undefined);
    fs.writeFileSync(file, original);
    assert.equal(host.runtime().revisions[id], sha256);
  } finally {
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

  // An earlier installation has no per-file manifest. Explicit import must
  // replace the directory, even if its lightweight legacy checks still pass.
  const marker = path.join(directory, id + '.json');
  const legacy = JSON.parse(await readFile(marker));
  delete legacy.files;
  await writeFile(marker, JSON.stringify(legacy));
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
  const removed = { ...pluginManifest(id, '1.0.2'), contributes: undefined,
    filename: id + '-1.0.2.devkit-plugin', size: 100, sha256: 'a'.repeat(64) };
  const proof = JSON.parse(historicalCatalog(removed));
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
    status: 'enabled', sha256: driver.sha256, proof: JSON.parse(signedCatalog(driver)),
  }));
  const damaged = { ...pluginManifest('gallery', '1.1.0'), filename: 'gallery-1.1.0.devkit-plugin', size: 100, sha256: 'e'.repeat(64) };
  await writeFile(path.join(directory, 'gallery.json'), JSON.stringify({
    status: 'invalid', sha256: damaged.sha256, proof: JSON.parse(signedCatalog(damaged)),
  }));
  await mkdir(path.join(directory, 'not-a-file.json'));
  if (process.platform !== 'win32') await symlink(path.join(directory, 'duo.json'), path.join(directory, 'linked.json'));
  const store = createOfficialPluginStore({ directory, publicKey, catalogFile: path.join(directory, '..', 'base.json'),
    fetchPackage: async url => {
      assert.equal(url, catalogUrl);
      return new Response(signedCatalog(first.item));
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
