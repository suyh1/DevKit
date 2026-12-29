import { onlineFixture } from '../scripts/sign-fixture.mjs';
import { libraryName } from '../shared/plugin-catalog-v3.mjs';
import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { pluginManifest, publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
import { catalogUrl, supportedPlugin, validateCatalog } from './plugin-catalog.mjs';
import { createOfficialPluginStore } from './official-plugins.mjs';

const packagePath = (folder, item) => path.join(folder, item.categoryName, item.filename);

async function fixture(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'devkit-download-')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const catalogFile = path.join(root, 'baseline.json');
  const files = new Map();
  async function pack(id, categoryName, version = '1.1.1', override = {}) {
    const filename = id + '-' + version + '.devkit-plugin';
    const data = pluginManifest(id, version, { categoryName, name: id, ...override });
    const archive = new JSZip();
    archive.file('plugin.json', JSON.stringify(data));
    for (const member of data.assets.files) archive.file(member, 'fixture', {createFolders:false});
    const bytes = await archive.generateAsync({ type:'nodebuffer' });
    files.set(filename, bytes);
    return { ...data, filename, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  const other = process.platform === 'win32' ? 'linux-arm64' : 'win32-x64';
  const old = await pack('sketch', '图形与设计', '1.1.0');
  await writeFile(catalogFile, signedCatalog(old));
  const latest = await pack('sketch', '图形与设计');
  const driver = await pack('socket-driver-' + other, '运行时与驱动', '1.1.1', {
    category: 'sample.runtime', platforms: [other], kind: 'driver', capability: 'socket-driver-v1', apiVersion: 4,
  });
  let sequence = 0;
  const config = {
    corrupt: false,
    publish(...items) {
      const release = onlineFixture(items, ++sequence, this.release?.snapshot);
      this.release = release;
      this.plugins = validateCatalog(release.snapshot, publicKey);
    },
  };
  config.publish(latest, driver);
  const requests = [];
  const store = createOfficialPluginStore({ publicKey, directory: path.join(root, 'online'), catalogFile,
    fetchPackage: async url => {
      requests.push(url);
      if (config.release.files.has(url)) return new Response(config.release.files.get(url));
      const bytes = files.get(path.basename(url));
      return new Response(config.corrupt && url.endsWith(latest.filename) ? Buffer.alloc(bytes.length) : bytes);
    },
  });
  return { store, root, catalogFile, config, latest, driver, requests, files, old, pack };
}

test('one V3 library supports three release batches during download and online and offline installation', async t => {
  const { store, root, catalogFile, config, latest, requests, pack } = await fixture(t);
  const releases = 'https://github.com/suyh1/DevKit-Plugins/releases/download/';
  const tool = { kind: 'tool', apiVersion: 3, capability: adapterTypes.worker };
  const echo = await pack('echo', '表格', '1.1.1', { ...tool, tools: ['echo-inspect'] });
  const format = await pack('cleaner', '开发', '1.1.1', { ...tool, tools: ['cleaner'] });
  const items = [
    { ...latest, url: releases + 'plugins-20261210-112233445566/' + latest.filename },
    { ...echo, url: releases + 'plugins-20261211-a10b2c3d4e5f/' + echo.filename },
    { ...format, url: releases + 'plugins-20261212-012345abcdef/' + format.filename },
  ];
  config.publish(...items);
  const { folder, downloaded, errors } = await store.downloadAll(root);
  assert.deepEqual(errors, []);
  assert.equal(downloaded, items.length);
  assert.equal(requests.shift(), catalogUrl);
  const pages = [...config.release.files.keys()].filter(url => url !== catalogUrl);
  assert.deepEqual(requests.sort(), [...pages, ...items.map(item => item.url)].sort());
  const saved = JSON.parse(await readFile(path.join(folder, libraryName), 'utf8'));
  assert.equal(saved.type, 'library');
  assert.deepEqual(validateCatalog(saved, publicKey), config.plugins);
  assert.equal(saved.receipts.length, items.length);
  requests.length = 0;
  for (const item of items) {
    await store.install(item.id, false, true);
    assert.equal(store.current(item.id).sha256, item.sha256);
  }
  assert.deepEqual(requests, items.map(item => item.url));

  const offline = createOfficialPluginStore({ publicKey, catalogFile, directory: path.join(root, 'offline'),
    fetchPackage: () => assert.fail('offline installation requested a network resource') });
  await offline.setOfflineFolder(folder);
  const { packages, warning } = await offline.scanOffline();
  assert.equal(warning, undefined);
  assert.deepEqual(packages.map(p => p.plugin.url).sort(), items.map(item => item.url).sort());
  for (const { plugin, filename } of packages) {
    await offline.installOffline(plugin.id, plugin.sha256, filename);
    assert.equal(offline.current(plugin.id).url, plugin.url);
  }
});

test('a dependency upgrade preserves provider-first installation and retains only displaced receipts', async t => {
  const { store, root, pack, config } = await fixture(t);
  const provider = version => pack('echo', '资源', version, { provides: [{ id: 'palette', version: 1 }] });
  const consumer = await pack('cleaner', '应用', '1.1.1', {
    requires: [{ id: 'palette', min: 1, max: 1, optional: false }],
  });
  const original = await provider('1.1.1');
  config.publish(consumer, original);
  const { folder } = await store.downloadAll(root);
  const updated = await provider('1.1.2');
  config.publish(consumer, updated);
  const upgrade = await store.downloadAll(root);
  assert.deepEqual(upgrade.errors, []);
  assert.equal(upgrade.skipped, 1);
  const read = async file => validateCatalog(JSON.parse(await readFile(file)), publicKey);
  assert.deepEqual((await read(path.join(folder, libraryName))).map(item => item.id), [updated.id, consumer.id]);
  const history = path.join(folder, '.catalogs');
  const names = await readdir(history);
  assert.equal(names.length, 1);
  assert.deepEqual((await read(path.join(history, names[0], libraryName))).map(item => item.sha256), [original.sha256]);
  const offline = createOfficialPluginStore({ publicKey, directory: path.join(root, 'receiver'), fetchPackage: () => assert.fail() });
  await offline.setOfflineFolder(folder);
  const { packages } = await offline.scanOffline();
  assert.deepEqual(packages.map(row => row.plugin.id), [updated.id, consumer.id]);
  for (const { filename, plugin } of packages) await offline.installOffline(plugin.id, plugin.sha256, filename);
  assert.equal(offline.has(consumer.id), true);
});

test('download snapshots all target platforms, verifies on retry and opens with an older local baseline and no network', async t => {
  const { store, root, catalogFile, config, latest, driver, requests, files, old } = await fixture(t);
  const events = [];
  config.corrupt = true;
  const result = await store.downloadAll(root, event => events.push(event));
  const { folder } = result;
  assert.equal(folder, path.join(root, 'DevKit-Plugins'));
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].name, latest.name);
  assert.equal(result.downloaded, 1);
  assert.equal(events.at(-1).completed, 2);
  assert.equal(events.at(-1).total, 2);
  assert.equal(await store.offlineFolder(), '');
  assert.deepEqual(await readdir(path.join(folder, latest.categoryName)), []);
  assert.deepEqual(await readFile(path.join(folder, driver.categoryName, driver.filename)), files.get(driver.filename));
  config.corrupt = false;
  requests.length = 0;
  assert.deepEqual(await store.downloadAll(root), {folder, total: 2, downloaded: 1, skipped: 1, errors: [], removed: 0, cleanupErrors: []});
  assert.equal(requests.length, 2);
  assert.ok(requests[1].endsWith(latest.filename));
  const file = path.join(folder, latest.categoryName, latest.filename);
  await writeFile(file, Buffer.alloc(latest.size));
  assert.equal((await store.downloadAll(root)).downloaded, 1);
  assert.equal((await store.downloadAll(root)).skipped, 2);
  assert.equal(store.has(latest.id), false);
  const offline = createOfficialPluginStore({publicKey, catalogFile, directory:path.join(root, 'offline'),
    fetchPackage: () => assert.fail('offline operation went online')});
  await offline.setOfflineFolder(folder);
  const scanned = await offline.scanOffline();
  assert.equal(scanned.packages.length, 1);
  assert.equal(scanned.packages[0].plugin.categoryName, latest.categoryName);
  await offline.installOffline(latest.id, latest.sha256, scanned.packages[0].filename);
  assert.equal(offline.current(latest.id).version, latest.version);
  config.publish(old);
  await assert.rejects(store.downloadAll(root), /过期/);
  const { files: remote, snapshot } = config.release;
  remote.set(catalogUrl, Buffer.from(JSON.stringify({ ...snapshot.head, sequence: 42 })));
  await assert.rejects(store.downloadAll(root), /签名/);
  assert.equal(validateCatalog(JSON.parse(await readFile(path.join(folder,libraryName))),publicKey).length, 2);
});

test('library saves never follow category links or use unsafe category labels as paths', async t => {
  const {store, root, latest, driver, config} = await fixture(t);
  const base = path.join(root, 'DevKit-Plugins'), outside = path.join(root, 'outside');
  await mkdir(base);
  await mkdir(outside);
  const linked = path.join(base, latest.categoryName);
  await symlink(outside, linked, process.platform === 'win32' ? 'junction' : 'dir');
  config.publish(latest, {...driver, categoryName:'../../outside'});
  const result = await store.downloadAll(root);
  assert.equal(result.errors.length,1);
  assert.deepEqual(await readdir(outside), []);
  assert.deepEqual(await readdir(path.join(base,'分类-sample.runtime')), [driver.filename]);
});

test('all live official packages form one directly usable offline library', {
  skip: process.env.DEVKIT_LIVE_CATALOG !== '1', timeout: 360000,
}, async t => {
  const root = await mkdtemp(path.join(tmpdir(),'devkit-live-download-'));
  t.after(() => rm(root, { recursive:true, force:true, maxRetries:3 }));
  const catalogFile = path.join(root,'empty.json');
  const store = createOfficialPluginStore({catalogFile, directory:path.join(root,'online')});
  const result = await store.downloadAll(root);
  assert.deepEqual(result.errors, []);
  const items = validateCatalog(JSON.parse(await readFile(path.join(result.folder,libraryName))));
  assert.equal(result.downloaded, items.length);
  assert.equal((await readdir(result.folder)).length, new Set(items.map(p=>p.category)).size + 1);
  const offline = createOfficialPluginStore({catalogFile,directory:path.join(root,'offline'),fetchPackage:()=>assert.fail()});
  await offline.setOfflineFolder(result.folder);
  const {packages} = await offline.scanOffline();
  assert.deepEqual(packages.map(p=>p.plugin.id).sort(), items.filter(supportedPlugin).map(p=>p.id).sort());
  for (const {filename,plugin} of packages) assert.equal(filename, plugin.categoryName + '/' + plugin.filename);
});

test('online installs require the selected version and the same local state before and after download', async t => {
  const { store, root, catalogFile, config, latest, files, pack, driver } = await fixture(t);
  const { id } = latest;
  const selected = (await store.check()).find(p => p.id === id);
  const next = await pack(id, latest.categoryName, '1.1.2');
  config.publish(next);
  await store.check();
  await assert.rejects(store.install(id, false, true, selected), /版本已变化/);
  assert.equal(store.has(id), false);
  const updated = store.list()[0];
  const concurrent = createOfficialPluginStore({ catalogFile, directory: path.join(root, 'online'), publicKey,
    fetchPackage: async url => {
      config.publish(driver); // Removed while bytes were in flight.
      await store.check();
      return new Response(files.get(path.basename(url)));
    } });
  await assert.rejects(concurrent.install(id, false, true, updated), /在线库已变化/);
  assert.equal(store.has(id), false);
  config.publish(next);
  await store.check();
  await store.install(id, false, true, updated);
  const stale = store.list()[0];
  await concurrent.change(id, 'disable');
  await assert.rejects(store.install(id, false, true, stale), /启停状态已变化/);
  assert.equal(store.list()[0].status, 'disabled');
  assert.equal(store.list()[0].installedSha256, next.sha256);
});

test('partial library download retains the previous signed snapshot for a fresh disconnected receiver', async t => {
  const { store, root, catalogFile, config, latest, files, pack, driver } = await fixture(t);
  const { folder } = await store.downloadAll(root);
  const next = await pack(latest.id, latest.categoryName, '1.1.2');
  config.publish(next, driver);
  const bytes = files.get(next.filename);
  files.set(next.filename, Buffer.alloc(bytes.length));
  const partial = await store.downloadAll(root);
  assert.equal(partial.errors.length, 1);
  assert.equal(partial.removed, 0);
  assert.deepEqual(partial.cleanupErrors, []);
  assert.deepEqual(await readFile(packagePath(folder, latest)), files.get(latest.filename));
  const receiver = createOfficialPluginStore({ publicKey, catalogFile, directory: path.join(root, 'receiver'),
    fetchPackage: () => assert.fail('offline receiver must not use a remote catalog') });
  await receiver.setOfflineFolder(folder);
  const { packages } = await receiver.scanOffline();
  assert.equal(packages[0].plugin.sha256, latest.sha256);
  await receiver.installOffline(latest.id, latest.sha256, packages[0].filename);
  assert.equal(receiver.current(latest.id).version, latest.version);
  files.set(next.filename, bytes);
  const retry = await store.downloadAll(root);
  assert.equal(retry.downloaded, 1);
  assert.equal(retry.skipped, 1);
  assert.equal(retry.removed, 1);
  assert.deepEqual(retry.cleanupErrors, []);
  await assert.rejects(lstat(packagePath(folder, latest)), {code:'ENOENT'});
  const upgraded = (await receiver.scanOffline()).packages[0];
  assert.equal(upgraded.plugin.sha256, next.sha256);
  await receiver.installOffline(next.id, next.sha256, upgraded.filename);
  assert.equal(receiver.current(next.id).version, next.version);
});

test('a partial update removes only the old package with a verified replacement in the same batch', async t => {
  const {store, root, config, latest, driver, requests, files, pack} = await fixture(t);
  const {folder} = await store.downloadAll(root);
  const next = await pack(latest.id, latest.categoryName, '1.1.2');
  const upgraded = await pack(driver.id, driver.categoryName, '1.1.2', {category:driver.category});
  config.publish(next, upgraded);
  const bytes = files.get(next.filename);
  files.set(next.filename, Buffer.alloc(bytes.length));
  const partial = await store.downloadAll(root);
  assert.equal(partial.downloaded, 1);
  assert.equal(partial.errors.length, 1);
  assert.equal(partial.errors[0].name, next.name);
  assert.equal(partial.removed, 1);
  assert.deepEqual(partial.cleanupErrors, []);
  await assert.rejects(lstat(packagePath(folder, driver)), {code:'ENOENT'});
  assert.deepEqual(await readFile(packagePath(folder, upgraded)), files.get(upgraded.filename));
  assert.deepEqual(await readFile(packagePath(folder, latest)), files.get(latest.filename));
  files.set(next.filename, bytes);
  requests.length = 0;
  assert.deepEqual(await store.downloadAll(root), {
    folder, total:2, downloaded:1, skipped:1, errors:[], removed:1, cleanupErrors:[],
  });
  assert.deepEqual(requests, [catalogUrl, config.plugins.find(item => item.id === next.id).url]);
  await assert.rejects(lstat(packagePath(folder, latest)), {code:'ENOENT'});
  assert.deepEqual(await readFile(packagePath(folder, next)), bytes);
});

test('incremental updates replace only the verified upgrade and reuse unchanged archives across repeated failures', async t => {
  const {store, root, config, latest, driver, requests, files, pack} = await fixture(t);
  const retired = await pack('echo', latest.categoryName);
  config.publish(latest, driver, retired);
  const {folder} = await store.downloadAll(root);
  const original = packagePath(folder, latest);
  const unchanged = packagePath(folder, driver);
  const timestamp = (await lstat(unchanged)).mtimeMs;
  // Two different failed snapshots leave the usable package several catalogs back.
  for (const version of ['1.1.9', '1.1.10']) {
    const next = await pack(latest.id, '绘图', version, {category:'example.drawing'});
    config.publish(next, driver);
    const bytes = files.get(next.filename);
    files.set(next.filename, Buffer.alloc(bytes.length));
    const result = await store.downloadAll(root);
    assert.equal(result.errors.length, 1);
    assert.equal(result.errors[0].name, next.name);
    assert.equal(result.skipped, 1);
    assert.equal(result.removed, 0);
    assert.deepEqual(result.cleanupErrors, []);
    assert.deepEqual(await readFile(original), files.get(latest.filename));
    await assert.rejects(lstat(packagePath(folder, next)), {code:'ENOENT'});
    files.set(next.filename, bytes);
  }
  const next = config.plugins.find(item => item.id === latest.id);
  requests.length = 0;
  assert.deepEqual(await store.downloadAll(root), {
    folder, total:2, downloaded:1, skipped:1, errors:[], removed:1, cleanupErrors:[],
  });
  assert.deepEqual(requests, [catalogUrl, next.url]);
  await assert.rejects(lstat(original), {code:'ENOENT'});
  assert.deepEqual(await readFile(packagePath(folder, next)), files.get(next.filename));
  assert.deepEqual(await readFile(packagePath(folder, retired)), files.get(retired.filename));
  assert.deepEqual(await readFile(unchanged), files.get(driver.filename));
  assert.equal((await lstat(unchanged)).mtimeMs, timestamp);
  requests.length = 0;
  assert.deepEqual(await store.downloadAll(root), {
    folder, total:2, downloaded:0, skipped:2, errors:[], removed:0, cleanupErrors:[],
  });
  assert.deepEqual(requests, [catalogUrl]);
});

test('cleanup requires a signed snapshot and matching old bytes even for exact plugin filenames', async t => {
  const {store, root, config, latest, files, pack} = await fixture(t);
  const other = await pack('cleaner', latest.categoryName);
  config.publish(latest, other);
  const {folder} = await store.downloadAll(root);
  const edited = Buffer.from(files.get(latest.filename));
  edited[0] ^= 1;
  await writeFile(packagePath(folder, latest), edited);
  const extra = await pack(latest.id, latest.categoryName, '1.0.9');
  await writeFile(packagePath(folder, extra), files.get(extra.filename));
  const forged = JSON.parse(signedCatalog(extra));
  delete forged.receipts[0].signature;
  const bytes = JSON.stringify(forged);
  const history = path.join(folder, '.catalogs', createHash('sha256').update(bytes).digest('hex'));
  await mkdir(history, {recursive:true});
  await writeFile(path.join(history, libraryName), bytes);
  const next = await pack(latest.id, latest.categoryName, '1.2.0');
  const upgrade = await pack(other.id, other.categoryName, '1.2.0');
  config.publish(next, upgrade);
  const result = await store.downloadAll(root);
  assert.deepEqual(result.errors, []);
  assert.equal(result.removed, 1);
  await assert.rejects(lstat(packagePath(folder, other)), {code:'ENOENT'});
  assert.deepEqual(await readFile(packagePath(folder, upgrade)), files.get(upgrade.filename));
  assert.deepEqual(await readFile(packagePath(folder, latest)), edited);
  assert.deepEqual(await readFile(packagePath(folder, extra)), files.get(extra.filename));
  assert.deepEqual(await readFile(packagePath(folder, next)), files.get(next.filename));
});

test('a fresh downloader cannot replace a newer library or change a signed package at the same version', async t => {
  const {store, root, latest, old, pack} = await fixture(t);
  const {folder} = await store.downloadAll(root);
  const manifest = path.join(folder, libraryName);
  const proof = await readFile(manifest);
  const archive = await readFile(packagePath(folder, latest));
  const conflict = await pack(latest.id, latest.categoryName, latest.version, {description:'Different content'});
  assert.notEqual(conflict.sha256, latest.sha256);
  for (const item of [old, conflict]) {
    const requests = [];
    const { files } = onlineFixture([item]);
    const fresh = createOfficialPluginStore({
      publicKey, directory:path.join(root, 'fresh-' + item.version),
      fetchPackage:async url => {
        requests.push(url);
        assert.ok(files.has(url));
        return new Response(files.get(url));
      },
    });
    // The separate downloader accepts this valid catalog in isolation.
    assert.equal((await fresh.check())[0].sha256, item.sha256);
    requests.length = 0;
    await assert.rejects(fresh.downloadAll(root));
    assert.deepEqual(requests, [catalogUrl]);
    assert.deepEqual(await readFile(manifest), proof);
    assert.deepEqual(await readFile(packagePath(folder, latest)), archive);
    assert.deepEqual(await readdir(path.dirname(packagePath(folder, latest))), [latest.filename]);
  }
});

test('cleanup matches both physical package ID and platforms including foreign targets', async t => {
  const {store, root, config, driver, files, pack} = await fixture(t);
  const other = driver.platforms[0] === 'linux-arm64' ? 'win32-x64' : 'linux-arm64';
  const sibling = await pack('socket-driver-' + other, driver.categoryName, '1.1.1', {category:driver.category});
  config.publish(driver, sibling);
  const {folder} = await store.downloadAll(root);
  const upgrade = await pack(driver.id, driver.categoryName, '1.1.2', {category:driver.category});
  config.publish(upgrade);
  const result = await store.downloadAll(root);
  assert.deepEqual(result.errors, []);
  assert.equal(result.removed, 1);
  await assert.rejects(lstat(packagePath(folder, driver)), {code:'ENOENT'});
  assert.deepEqual(await readFile(packagePath(folder, sibling)), files.get(sibling.filename));
  const retargeted = await pack(driver.id, driver.categoryName, '1.1.3', {category:driver.category, platforms:[other]});
  config.publish(retargeted);
  const moved = await store.downloadAll(root);
  assert.deepEqual(moved.errors, []);
  assert.equal(moved.removed, 0);
  for (const item of [sibling, upgrade, retargeted]) {
    assert.deepEqual(await readFile(packagePath(folder, item)), files.get(item.filename));
  }
});

test('cleanup never follows a linked former category and can retry without downloading the verified replacement again', async t => {
  const {store, root, config, latest, requests, files, pack} = await fixture(t);
  const {folder} = await store.downloadAll(root);
  const category = path.join(folder, latest.categoryName);
  const outside = path.join(root, 'outside');
  await rename(category, outside);
  await symlink(outside, category, process.platform === 'win32' ? 'junction' : 'dir');
  const next = await pack(latest.id, '新版图形', '1.2.0', {category:'example.drawing'});
  config.publish(next);
  const result = await store.downloadAll(root);
  assert.equal(result.downloaded, 1);
  assert.deepEqual(result.errors, []);
  assert.equal(result.removed, 0);
  assert.equal(result.cleanupErrors.length, 1);
  assert.equal(result.cleanupErrors[0].name, latest.name);
  assert.equal(typeof result.cleanupErrors[0].message, 'string');
  assert.ok(result.cleanupErrors[0].message);
  assert.ok((await lstat(category)).isSymbolicLink());
  assert.deepEqual(await readFile(path.join(outside, latest.filename)), files.get(latest.filename));
  assert.deepEqual(await readFile(packagePath(folder, next)), files.get(next.filename));
  await unlink(category);
  await rename(outside, category);
  requests.length = 0;
  assert.deepEqual(await store.downloadAll(root), {
    folder, total:1, downloaded:0, skipped:1, errors:[], removed:1, cleanupErrors:[],
  });
  assert.deepEqual(requests, [catalogUrl]);
  await assert.rejects(lstat(packagePath(folder, latest)), {code:'ENOENT'});
});
