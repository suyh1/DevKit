import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { closeListener, listen } from './http-listener.mjs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { pluginManifest, publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { libraryName } from '../shared/plugin-catalog-v3.mjs';
import { runPluginCommand } from './plugin-commands.mjs';

async function pack(version, metadata = {}, content = version, background = false) {
  const id = metadata.id || 'sketch', zip = new JSZip();
  if (background && version === '1.1.0') {
    const source = 'export const register = () => ({});';
    zip.file('server/service.mjs', source, { createFolders: false });
    metadata.permissions = [{ id: 'view', label: '查看', risk: 'read' }];
    metadata.actions = [{ entry: 'workspaces/' + id, id: 'get', permission: 'view', surfaces: ['service'],
      maxBytes: 64, scope: 'shared', write: false }];
    metadata.service = { version: 1, digest: createHash('sha256').update(source).digest('hex'),
      background: true, consent: { enable: '启用后执行计划', disable: '停用后暂停计划' } };
  }
  const manifest = background ? pluginManifest('clockwork',version,{id,contributes:{workspaces:[id]},...metadata}) : pluginManifest(id, version, { name: id, ...metadata });
  if (metadata.service) manifest.assets.files.push('server/service.mjs');
  zip.file('plugin.json', JSON.stringify(manifest));
  for (const name of manifest.assets.files) if (!zip.file(name)) zip.file(name, content,{createFolders:false});
  const bytes = await zip.generateAsync({ type: 'nodebuffer' });
  return { bytes, item: {
    ...manifest, filename: id + '-' + version + '.devkit-plugin',
    sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length,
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
  const base = await pack('1.1.0'), older = await pack('1.9.0'), latest = await pack('1.10.0');
  const future = await pack('2.0.0', { apiVersion: 99 });
  const { store, put, folder } = await fixture(t, base.item);
  const filename = 'x/'.repeat(40) + '与分类无关/另存为.DEVKIT-PLUGIN';
  await put(libraryName, signedCatalog(older.item));
  await put('任意目录/旧包.devkit-plugin', older.bytes);
  await put('清单/另一个子目录/plugin-catalog-v3.json', signedCatalog(future.item));
  await put('新版本.devkit-plugin', future.bytes);
  await put('损坏/plugin-catalog-v3.json', signedCatalog(base.item).replace('test', 'invalid'));
  await put('损坏/未完成.devkit-plugin', 'partial download');
  const proof = await put('清单/正式/plugin-catalog-v3.json', JSON.stringify(JSON.parse(signedCatalog(latest.item)).receipts[0]));
  const file = await put(filename, latest.bytes);
  const { packages, warning } = await store.scanOffline();
  assert.match(warning, /plugin-catalog-v3\.json/);
  assert.match(warning, /最高版本/);
  assert.deepEqual(packages.filter(p => p.plugin).map(p => [p.filename, p.plugin.id, p.plugin.version]),
    [[filename, 'sketch', '1.10.0']]);
  assert.match(packages.find(p => p.filename === '新版本.devkit-plugin').problem, /不支持/);
  assert.match(packages.find(p => p.filename === '损坏/未完成.devkit-plugin').problem, /校验失败/);
  const install = () => store.installOffline(latest.item.id, latest.item.sha256, filename);
  await rm(proof);
  await assert.rejects(install(), /校验失败/);
  await writeFile(proof, signedCatalog(latest.item));
  await writeFile(file, Buffer.alloc(latest.bytes.length));
  await assert.rejects(install(), /校验失败/);
  assert.equal(store.has('sketch'), false);
  await writeFile(file, latest.bytes);
  const output = await runPluginCommand(store, ['install', 'sketch', '--offline'], 'devkit plugin');
  assert.ok(output.includes(path.join(await store.offlineFolder(), filename)));
  await rm(folder, { recursive: true });
  assert.equal(await readFile(store.publicFile('sketch', 'sketch.min.js'), 'utf8'), '1.10.0');
});

test('large offline libraries and detached receipts work on fresh profiles with no catalog cache', async t => {
  const { bytes, item } = await pack('1.1.0');
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-detached-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = path.join(root, 'media');
  await mkdir(folder);
  await writeFile(path.join(folder, item.filename), bytes);
  const extras = Array.from({length: 3}, (_, i) => {
    const id = 'spare-' + i;
    return { ...item, id, logicalId: id, filename: id + '-1.1.0.devkit-plugin',
      sha256: createHash('sha256').update(id).digest('hex'), description: '字'.repeat(32_000) };
  });
  const library = signedCatalog(item, ...extras);
  assert.ok(Buffer.byteLength(library) > 256 * 1024);
  const receipt = JSON.parse(library).receipts[0];
  for (const data of [JSON.parse(library), receipt]) {
    const directory = path.join(root, data.type);
    const open = () => createOfficialPluginStore({ publicKey, directory, fetchPackage: () => assert.fail('unexpected network access') });
    const store = open();
    const file = path.join(folder, libraryName);
    await writeFile(file, JSON.stringify(data));
    await store.setOfflineFolder(folder);
    const {packages} = await store.scanOffline();
    assert.equal(packages.length, 1);
    assert.equal(packages[0].plugin.id, item.id);
    await writeFile(file, JSON.stringify(data).replace('sketch', 'forged'));
    await assert.rejects(store.installOffline(item.id, item.sha256, item.filename), /校验失败/);
    await writeFile(file, JSON.stringify(data));
    await store.installOffline(item.id, item.sha256, item.filename, packages[0].plugin);
    await rm(file);
    assert.deepEqual(JSON.parse(await readFile(path.join(directory, item.id + '.json'))).proof, receipt);
    assert.equal(open().current(item.id).sha256, item.sha256);
    await assert.rejects(readFile(path.join(directory, 'catalog-v3.json')), { code: 'ENOENT' });
  }
});

test('recursive scans skip directory links and installation rejects replacements and paths outside the selected folder', async t => {
  const { bytes, item } = await pack('1.1.0');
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
  assert.equal(store.has('sketch'), false);
});

test('root proof wins over a conflicting nested release and duplicate copies remain one install choice', async t => {
  const base = await pack('1.1.0'), update = await pack('1.2.0'), conflict = await pack('1.2.0', {}, 'other content');
  const { store, put } = await fixture(t, base.item);
  await put('a/plugin-catalog-v3.json', signedCatalog(conflict.item));
  await put('a/other.devkit-plugin', conflict.bytes);
  await put(libraryName, signedCatalog(update.item));
  await put('a/copy.devkit-plugin', update.bytes);
  await put(update.item.filename, update.bytes);
  const { packages, warning } = await store.scanOffline();
  assert.equal(packages.length, 2);
  assert.equal(packages[0].filename, update.item.filename);
  assert.equal(packages[0].plugin.sha256, update.item.sha256);
  assert.match(packages[1].problem, /冲突/);
  assert.match(warning, /最高版本/);
  await assert.rejects(store.installOffline('sketch', conflict.item.sha256, 'a/other.devkit-plugin'), /冲突/);
  await store.installOffline('sketch', update.item.sha256, 'a/copy.devkit-plugin');
  assert.equal(store.current('sketch').sha256, update.item.sha256);
});

test('verified drivers for other platforms are counted separately from corrupt files and unsupported API versions', async t => {
  const platform = process.platform === 'win32' ? 'linux-x64' : 'win32-x64';
  const metadata = {
    id: 'socket-driver-' + platform, platforms: [platform], kind: 'driver', apiVersion: 4,
    category: 'example.network', categoryName: '网络', categoryEn: 'Network', nameEn: 'Serial', icon: 'serial', capability: 'socket-driver-v1',
  };
  const foreign = await pack('1.1.0', metadata), future = await pack('2.0.0', { ...metadata, apiVersion: 99 });
  const { store, put } = await fixture(t, foreign.item);
  const file = '其他平台/任意名称.devkit-plugin';
  await put(file, foreign.bytes);
  await put('官方/plugin-catalog-v3.json', signedCatalog(future.item));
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

const loopback = '127.0.0.1';
async function sharing(t, store) {
  const socket = http.createServer();
  await listen(socket, 0, loopback);
  const { port } = socket.address();
  await closeListener(socket);
  const options = { folder: await store.offlineFolder(), port, host: loopback };
  assert.equal(store.library.status().running, false);
  await assert.rejects(store.library.start({ ...options, folder: path.dirname(options.folder) }), /文件夹/);
  const status = await store.library.start(options);
  t.after(() => store.library.stop());
  assert.equal(status.running, true);
  assert.deepEqual(status.addresses, ['http://127.0.0.1:' + port]);
  return status.addresses[0];
}

test('a LAN library shares only verified packages, independent of the host installation and platform', async t => {
  const platform = process.platform === 'win32' ? 'darwin-arm64' : 'win32-x64';
  const driver = await pack('1.1.0', {
    id: 'socket-driver-' + platform, platforms: [platform], kind: 'driver', apiVersion: 4,
    category: 'example.network', categoryName: '网络', categoryEn: 'Network', nameEn: 'Serial', icon: 'serial', capability: 'socket-driver-v1',
  });
  const old = await pack('1.1.0'), newer = await pack('1.1.1'), missing = await pack('1.1.0', { id: 'board' });
  const { store: host, folder, root, put } = await fixture(t, old.item, driver.item, missing.item);
  const { store: client } = await fixture(t, old.item, driver.item, missing.item);
  const clientFolder = await client.offlineFolder();
  await put('我的目录/改名.devkit-plugin', old.bytes);
  await put('杂项/其他平台.devkit-plugin', driver.bytes);
  await put('杂项/内部文件.txt', 'private');
  await put('杂项/损坏.devkit-plugin', 'incomplete');
  await put('杂项/plugin-catalog-v3.json', signedCatalog(newer.item).replace('test', 'forged'));
  const address = await sharing(t, host);
  assert.equal(host.library.status().count, 2);
  await assert.rejects(host.clearOfflineFolder(), /停止共享/);
  await assert.rejects(host.setOfflineFolder(root), /停止共享/);
  const header = await (await fetch(address + '/v3/index.json')).json();
  assert.equal(header.count, 2);
  const json = await (await fetch(address + '/v3/pages/' + header.snapshot + '/0.json')).json();
  assert.deepEqual(json.hashes, [old.item.sha256, driver.item.sha256]);
  assert.equal(json.receipts.length, 2);
  assert.doesNotMatch(JSON.stringify(json), /我的目录|改名|杂项|private|离线目录|forged|board/);
  const scan = () => client.library.scan(address);
  const first = await scan();
  assert.match(first.warning, /1 个/);
  assert.deepEqual(first.packages.map(p => p.filename), [old.item.filename]);
  const install = item => client.library.install({ address, id: item.id, sha256: item.sha256 });
  await assert.rejects(install(driver.item), /重新读取/);
  await assert.rejects(install(missing.item), /重新读取/);
  await assert.rejects(install(newer.item), /重新读取/);
  await assert.rejects(client.library.install({ address: address + '/', ...old.item }), /重新读取/);
  client.library.disconnect();
  await assert.rejects(install(old.item), /重新读取/);
  await scan();
  await install(old.item);
  await client.change('sketch', 'disable');
  await install(old.item);
  assert.equal(client.has('sketch'), false);
  await put('签名/子目录/plugin-catalog-v3.json', signedCatalog(newer.item));
  const file = await put('更新/随意.devkit-plugin', newer.bytes);
  assert.equal((await scan()).packages[0].plugin.version, old.item.version);
  await host.library.refresh();
  await assert.rejects(install(old.item), /变化|不可用/);
  const next = (await scan()).packages[0].plugin;
  assert.ok(next.updateAvailable);
  assert.equal(next.status, 'disabled');
  assert.equal(next.version, newer.item.version);
  await writeFile(file, Buffer.alloc(newer.bytes.length));
  await assert.rejects(install(newer.item), /变化|不可用/);
  assert.equal(client.list()[0].installedVersion, old.item.version);
  await writeFile(file, newer.bytes);
  await install(newer.item);
  assert.equal(client.list()[0].status, 'disabled');
  assert.equal(client.list()[0].online, false);
  assert.equal(host.has('sketch'), false);
  // A separate process changing the preference must not expose the new directory.
  await writeFile(path.join(host.directory, '.offline-source.json'), JSON.stringify({ folder: root }));
  await assert.rejects(host.library.refresh(), /文件夹已变更/);
  await assert.rejects(install(newer.item), /变化|不可用/);
  await host.library.stop();
  await host.clearOfflineFolder();
  await rm(folder, { recursive: true });
  await assert.rejects(scan(), /无法连接/);
  await assert.rejects(install(newer.item), /重新读取/);
  assert.equal(await client.offlineFolder(), clientFolder);
  await client.change('sketch', 'enable');
  assert.equal(await readFile(client.publicFile('sketch', 'sketch.min.js'), 'utf8'), newer.item.version);
});

test('partially upgraded platform variants share their own receipts without advertising missing archives', async t => {
  const local = process.platform + '-' + process.arch;
  const foreign = local === 'win32-x64' ? 'linux-arm64' : 'win32-x64';
  const make = (platform, version) => pack(version, { id: 'socket-driver-' + platform });
  const old = await Promise.all([make(local, '1.0.0'), make(foreign, '1.0.0')]);
  const next = await Promise.all([make(local, '1.1.0'), make(foreign, '1.1.0')]);
  const sample = await pack('1.0.0');
  const { store: host, put } = await fixture(t, sample.item);
  const { store: receiver } = await fixture(t, sample.item);
  await put(libraryName, signedCatalog(...next.map(row => row.item)));
  await put('history/' + libraryName, signedCatalog(...old.map(row => row.item)));
  await put(next[0].item.filename, next[0].bytes);
  await put(old[1].item.filename, old[1].bytes);
  const address = await sharing(t, host);
  const { packages } = await receiver.library.scan(address);
  assert.equal(host.library.status().count, 2);
  assert.equal(packages.length, 1);
  const { id, sha256 } = packages[0].plugin;
  assert.equal(sha256, next[0].item.sha256);
  await receiver.library.install({ address, id, sha256 });
  const record = JSON.parse(await readFile(path.join(receiver.directory, id + '.json')));
  assert.deepEqual(record.proof.plugins.map(row => row.sha256), next.map(row => row.item.sha256));
});

test('the LAN client verifies remote proofs and bytes independently and never falls back online', async t => {
  const { bytes, item } = await pack('1.1.0'), { store } = await fixture(t, item);
  const [proof] = JSON.parse(signedCatalog(item)).receipts, paths = [];
  const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
  let forged = true, hold = false;
  const started = Promise.withResolvers(), closed = Promise.withResolvers();
  const server = http.createServer((req, res) => {
    paths.push(req.url);
    const receipts = [forged ? { ...proof, plugins: [{ ...proof.plugins[0], description: 'forged' }] } : proof];
    const hashes = [item.sha256];
    // The peer can calculate any transport ID. That must not replace the
    // official signature check, even for a package known to the client.
    const snapshot = digest([digest([receipts, hashes])]);
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v3/index.json') {
      res.end(JSON.stringify({ schema: 3, type: 'library-index', snapshot, count: 1, pages: 1 }));
    } else if (req.url === '/v3/pages/' + snapshot + '/0.json') {
      res.end(JSON.stringify({schema: 3, type: 'library-page', snapshot, page: 0, receipts, hashes}));
    } else {
      assert.equal(req.headers['if-match'], '"' + snapshot + '"');
      res.setHeader('Content-Type', 'application/octet-stream');
      if (hold) {
        res.on('close', closed.resolve);
        res.write(bytes.subarray(0, 1));
        started.resolve();
      } else res.end(Buffer.alloc(bytes.length));
    }
  });
  await listen(server, 0, loopback);
  t.after(() => closeListener(server));
  const address = 'http://127.0.0.1:' + server.address().port;
  const install = () => store.library.install({ address, id: item.id, sha256: item.sha256 });
  await assert.rejects(store.library.scan(address), /签名/);
  await assert.rejects(install(), /重新读取/);
  forged = false;
  await store.library.scan(address);
  assert.equal(paths.length, 4);
  assert.equal(paths[0], '/v3/index.json');
  assert.equal(paths[2], '/v3/index.json');
  assert.notEqual(paths[1], paths[3]);
  await assert.rejects(install(), /校验失败/);
  assert.equal(paths[4], '/v3/packages/' + item.sha256);
  hold = true;
  const pending = install();
  await started.promise;
  store.library.disconnect();
  await assert.rejects(pending, /取消/);
  await closed.promise;
  assert.equal(store.has(item.id), false);
  await assert.rejects(install(), /重新读取/);
});

test('disconnect cancels an unfinished catalog read and drops the connection', { timeout: 5000 }, async t => {
  const { item } = await pack('1.1.0'), { store } = await fixture(t, item);
  const started = Promise.withResolvers(), closed = Promise.withResolvers();
  const server = http.createServer((_req, res) => {
    res.on('close', closed.resolve);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.write('{');
    started.resolve();
  });
  await listen(server, 0, loopback);
  t.after(() => closeListener(server));
  const scan = store.library.scan('127.0.0.1:' + server.address().port);
  await started.promise;
  store.library.disconnect();
  await assert.rejects(scan, /取消/);
  await closed.promise;
});

test('new background work requires consent and enable always uses the installed revision',async t=>{
  const id='timer-sample';
  const plain=await pack('1.0.0',{id},undefined,true);
  const service=await pack('1.1.0',{id},undefined,true);
  const later=await pack('1.2.0',{id},undefined,true);
  const {store,put}=await fixture(t,plain.item);
  const install=async(row,confirmSchedule)=>{
    const file=await put(row.item.filename,row.bytes);
    await put(libraryName,signedCatalog(row.item));
    await store.importFile(file,{...await store.previewImport(file),confirmSchedule});
  };
  await install(plain);
  assert.equal(store.has(id),true);
  await install(service);
  assert.equal(store.has(id),false);
  await put(later.item.filename,later.bytes);
  await put(libraryName,signedCatalog(later.item));
  const row=(await store.scanOffline()).packages.find(p=>p.plugin?.version===later.item.version).plugin;
  assert.equal(row.service,undefined);
  assert.deepEqual(row.installedConsent,service.item.service.consent);
  await assert.rejects(store.change(id,'enable',row),/后台任务/);
  await store.change(id,'enable',{...row,confirmSchedule:true});
  assert.equal(store.current(id).version,service.item.version);
  await store.change(id,'rollback');
  await install(service,true);
  assert.equal(store.current(id).version,service.item.version);
});
