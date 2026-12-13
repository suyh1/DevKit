import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { pluginManifest, publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
import { catalogUrl, supportedPlugin, validateCatalog } from './plugin-catalog.mjs';
import { createOfficialPluginStore } from './official-plugins.mjs';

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
  const config = { proof: signedCatalog(latest, driver), corrupt: false };
  const requests = [];
  const store = createOfficialPluginStore({ publicKey, directory: path.join(root, 'online'), catalogFile,
    fetchPackage: async url => {
      requests.push(url);
      if (url === catalogUrl) return new Response(config.proof);
      const bytes = files.get(path.basename(url));
      return new Response(config.corrupt && url.endsWith(latest.filename) ? Buffer.alloc(bytes.length) : bytes);
    },
  });
  return { store, root, catalogFile, config, latest, driver, requests, files, old, pack };
}

test('one signed library supports legacy assets and two release batches during download and online and offline installation', async t => {
  const { store, root, catalogFile, config, latest, requests, pack } = await fixture(t);
  const releases = 'https://github.com/suyh1/DevKit-Plugins/releases/download/';
  const tool = { kind: 'tool', apiVersion: 3, capability: adapterTypes.worker };
  const echo = await pack('echo', '表格', '1.1.1', { ...tool, tools: ['echo-inspect'] });
  const format = await pack('cleaner', '开发', '1.1.1', { ...tool, tools: ['cleaner'] });
  const items = [
    { ...latest, url: releases + 'official-plugins/' + latest.filename },
    { ...echo, url: releases + 'plugins-20261211-a10b2c3d4e5f/' + echo.filename },
    { ...format, url: releases + 'plugins-20261212-012345abcdef/' + format.filename },
  ];
  config.proof = signedCatalog(...items);
  const { folder, downloaded, errors } = await store.downloadAll(root);
  assert.deepEqual(errors, []);
  assert.equal(downloaded, items.length);
  assert.equal(requests.shift(), catalogUrl);
  assert.deepEqual(requests.sort(), items.map(item => item.url).sort());
  const saved = JSON.parse(await readFile(path.join(folder, 'official-plugins.json'), 'utf8'));
  assert.deepEqual(saved, JSON.parse(config.proof));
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

test('download snapshots all target platforms, verifies on retry and opens from an older host with no network', async t => {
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
  assert.deepEqual(await store.downloadAll(root), {folder, total: 2, downloaded: 1, skipped: 1, errors: []});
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
  config.proof = signedCatalog(old);
  await assert.rejects(store.downloadAll(root), /过期/);
  config.proof = signedCatalog(old).replace('sketch','changed');
  await assert.rejects(store.downloadAll(root), /签名/);
  assert.equal(validateCatalog(JSON.parse(await readFile(path.join(folder,'official-plugins.json'))),publicKey).length, 2);
});

test('library saves never follow category links or use unsafe category labels as paths', async t => {
  const {store, root, latest, driver, config} = await fixture(t);
  const base = path.join(root, 'DevKit-Plugins'), outside = path.join(root, 'outside');
  await mkdir(base);
  await mkdir(outside);
  const linked = path.join(base, latest.categoryName);
  await symlink(outside, linked, process.platform === 'win32' ? 'junction' : 'dir');
  config.proof = signedCatalog(latest, {...driver, categoryName:'../../outside'});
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
  const items = validateCatalog(JSON.parse(await readFile(path.join(result.folder,'official-plugins.json'))));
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
  config.proof = signedCatalog(next);
  await store.check();
  await assert.rejects(store.install(id, false, true, selected), /版本已变化/);
  assert.equal(store.has(id), false);
  const updated = store.list()[0];
  const concurrent = createOfficialPluginStore({ catalogFile, directory: path.join(root, 'online'), publicKey,
    fetchPackage: async url => {
      config.proof = signedCatalog(driver); // Removed while bytes were in flight.
      await store.check();
      return new Response(files.get(path.basename(url)));
    } });
  await assert.rejects(concurrent.install(id, false, true, updated), /在线库已变化/);
  assert.equal(store.has(id), false);
  config.proof = signedCatalog(next);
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
  config.proof = signedCatalog(next, driver);
  const bytes = files.get(next.filename);
  files.set(next.filename, Buffer.alloc(bytes.length));
  const partial = await store.downloadAll(root);
  assert.equal(partial.errors.length, 1);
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
  const upgraded = (await receiver.scanOffline()).packages[0];
  assert.equal(upgraded.plugin.sha256, next.sha256);
  await receiver.installOffline(next.id, next.sha256, upgraded.filename);
  assert.equal(receiver.current(next.id).version, next.version);
});
