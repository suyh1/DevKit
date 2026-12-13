import { fixture as serviceFixture, serviceTest } from '../scripts/service-fixture.mjs';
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
import { catalogUrl } from './plugin-catalog.mjs';
const { createCronManager } = await serviceFixture('cron-jobs');
import { runPluginCommand } from './plugin-commands.mjs';

async function pack(version, metadata = {}, content = version, background = false) {
  const id = metadata.id || 'sketch', zip = new JSZip();
  if (background && version === '1.1.0') {
    const source = 'export const register = () => ({});';
    zip.file('server/service.mjs', source, { createFolders: false });
    metadata.service = { version: 1, digest: createHash('sha256').update(source).digest('hex'),
      background: true, consent: { enable: '启用后执行计划', disable: '停用后暂停计划' } };
  }
  const manifest = background ? pluginManifest('clockwork',version,{id,contributes:{workspaces:[id]},...metadata}) : pluginManifest(id, version, { name: id, ...metadata });
  zip.file('plugin.json', JSON.stringify(manifest));
  zip.file(background ? 'ui.js' : 'sketch.min.js', content);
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
  await assert.rejects(store.installOffline('sketch', conflict.item.sha256, 'a/other.devkit-plugin'), /冲突/);
  await store.installOffline('sketch', update.item.sha256, 'a/copy.devkit-plugin');
  assert.equal(store.current('sketch').sha256, update.item.sha256);
});

test('verified drivers for other platforms are counted separately from corrupt files and unsupported API versions', async t => {
  const platform = process.platform === 'win32' ? 'linux-x64' : 'win32-x64';
  const metadata = {
    id: 'socket-driver-' + platform, platforms: [platform], kind: 'driver', apiVersion: 4,
    category: 'network', categoryName: '网络', categoryEn: 'Network', nameEn: 'Serial', icon: 'serial', capability: 'socket-driver-v1',
  };
  const foreign = await pack('1.1.0', metadata), future = await pack('2.0.0', { ...metadata, apiVersion: 99 });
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
    category: 'network', categoryName: '网络', categoryEn: 'Network', nameEn: 'Serial', icon: 'serial', capability: 'socket-driver-v1',
  });
  const old = await pack('1.1.0'), newer = await pack('1.1.1'), missing = await pack('1.1.0', { id: 'board' });
  const { store: host, folder, root, put } = await fixture(t, old.item, driver.item, missing.item);
  const { store: client } = await fixture(t, old.item, driver.item, missing.item);
  const clientFolder = await client.offlineFolder();
  await put('我的目录/改名.devkit-plugin', old.bytes);
  await put('杂项/其他平台.devkit-plugin', driver.bytes);
  await put('杂项/内部文件.txt', 'private');
  await put('杂项/损坏.devkit-plugin', 'incomplete');
  await put('杂项/official-plugins.json', signedCatalog(newer.item).replace('test', 'forged'));
  const address = await sharing(t, host);
  assert.equal(host.library.status().count, 2);
  await assert.rejects(host.clearOfflineFolder(), /停止共享/);
  await assert.rejects(host.setOfflineFolder(root), /停止共享/);
  const json = await (await fetch(address + '/v1/index.json')).json();
  assert.deepEqual(json.hashes, [old.item.sha256, driver.item.sha256]);
  assert.doesNotMatch(JSON.stringify(json), /我的目录|改名|杂项|private|离线目录|forged/);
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
  await put('签名/子目录/official-plugins.json', signedCatalog(newer.item));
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

test('the LAN client verifies remote proofs and bytes independently and never falls back online', async t => {
  const { bytes, item } = await pack('1.1.0'), { store } = await fixture(t, item);
  const proof = JSON.parse(signedCatalog(item)), paths = [];
  let forged = true;
  const server = http.createServer((req, res) => {
    paths.push(req.url);
    if (req.url === '/v1/index.json') {
      res.setHeader('Content-Type', 'application/json');
      const json = JSON.stringify({ schema: 1, catalogs: [proof], hashes: [item.sha256] });
      res.end(forged ? json.replace('test', 'forged') : json);
    } else {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.end(Buffer.alloc(bytes.length));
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
  assert.deepEqual(paths, ['/v1/index.json', '/v1/index.json']);
  await assert.rejects(install(), /校验失败/);
  assert.equal(paths[2], '/v1/packages/' + item.sha256);
  assert.equal(store.has(item.id), false);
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

serviceTest('cron installs bind consent to the selected package and keep paused jobs paused across every source', async t => {
  const id = 'cron-jobs';
  const current = await pack('1.1.0', { id }, undefined, true), old = await pack('1.0.2', { id, contributes: undefined }, undefined, true);
  const { store: host, put, root, folder } = await fixture(t, current.item);
  const packageFile = await put(current.item.filename, current.bytes);
  const address = await sharing(t, host);
  const directory = path.join(root, 'client');
  const client = createOfficialPluginStore({ catalogFile: path.join(root, 'base.json'), directory, publicKey,
    fetchPackage: async url => new Response(url === catalogUrl ? signedCatalog(current.item) : current.bytes) });
  await client.setOfflineFolder(folder);
  const manager = await createCronManager(path.join(root, 'configs'), client);
  t.after(() => manager.close());
  await manager.request('upsert', { name: 'restored', enabled: true, schedule: '0 0 1 1 *', timezone: 'UTC', command: 'unused' });
  const paused = () => {
    assert.equal(client.has(id), false);
    assert.equal(manager.pausedJobCount, 1);
  };
  const preview = await client.previewImport(packageFile);
  assert.equal(preview.status, 'available');
  paused(); // Cancelling a preview changes nothing.
  await writeFile(packageFile, old.bytes);
  await assert.rejects(client.importFile(packageFile, { ...preview, confirmSchedule: true }), /校验失败/);
  paused();
  await writeFile(packageFile, current.bytes);
  await client.importFile(packageFile, { ...preview, confirmSchedule: true });
  assert.equal(manager.pausedJobCount, 0);
  const stale = await client.previewImport(packageFile);
  await client.change(id, 'disable');
  await assert.rejects(client.importFile(packageFile, stale), /状态已变化/);
  paused();

  for (const args of [['import', packageFile], ['install', id, '--offline'], ['install', id, '--lan', address], ['install', id]]) {
    await client.change(id, 'uninstall');
    assert.match(await runPluginCommand(client, args), /enable cron-jobs/);
    paused();
    await runPluginCommand(client, args);
    paused();
    await writeFile(path.join(directory, id + '.json'), JSON.stringify({
      status: 'disabled', sha256: old.item.sha256, proof: JSON.parse(signedCatalog(old.item)),
    }));
    const legacy = client.list()[0];
    assert.equal(legacy.status, 'incompatible');
    assert.equal(legacy.preference, 'disabled');
    assert.equal(legacy.recordedVersion, '1.0.2');
    await runPluginCommand(client, args);
    assert.equal(client.list()[0].installedVersion, '1.1.0');
    paused();
  }
  await client.importFile(packageFile);
  paused();
  await runPluginCommand(client, ['enable', id]);
  assert.equal(manager.pausedJobCount, 0);
  const { jobs, history } = await manager.request('get');
  assert.ok(Date.parse(jobs[0].nextRunAt) > Date.now());
  assert.deepEqual(history, []);
});
