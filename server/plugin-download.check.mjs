import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
import { catalogUrl, supportedPlugin, validateCatalog } from './plugin-catalog.mjs';
import { createOfficialPluginStore } from './official-plugins.mjs';

async function fixture(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'devkit-download-')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const catalogFile = path.join(root, 'baseline.json');
  const files = new Map();
  async function pack(id, categoryName, version = '1.0.1', override = {}) {
    const filename = id + '-' + version + '.devkit-plugin';
    const data = { id, version, categoryName, category: id, name: id, icon: 'code', kind: 'workspace',
      capability: id, apiVersion: 1, nameEn: id, categoryEn: id, platforms: ['all'], ...override };
    const archive = new JSZip();
    archive.file('plugin.json', JSON.stringify(data));
    archive.file(data.kind === 'tool' ? 'tool.js' : 'mermaid.min.js', 'fixture');
    const bytes = await archive.generateAsync({ type:'nodebuffer' });
    files.set(filename, bytes);
    return { ...data, filename, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  const other = process.platform === 'win32' ? 'linux-arm64' : 'win32-x64';
  const old = await pack('mermaid', '图形与设计', '1.0.0');
  await writeFile(catalogFile, signedCatalog(old));
  const latest = await pack('mermaid', '图形与设计');
  const driver = await pack('serial-driver-' + other, '运行时与驱动', '1.0.1', {
    category: 'runtime', platforms: [other], kind: 'driver', capability: 'serial-driver-v1', apiVersion: 4,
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
  const tool = { kind: 'tool', apiVersion: 3, capability: 'tool-worker-v1' };
  const excel = await pack('excel', '表格', '1.0.1', { ...tool, tools: ['excel-inspect'] });
  const format = await pack('code-format', '开发', '1.0.1', { ...tool, tools: ['code-format'] });
  const items = [
    { ...latest, url: releases + 'official-plugins/' + latest.filename },
    { ...excel, url: releases + 'plugins-20261211-a10b2c3d4e5f/' + excel.filename },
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
  config.proof = signedCatalog(old).replace('mermaid','changed');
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
  assert.deepEqual(await readdir(path.join(base,'分类-runtime')), [driver.filename]);
});

test('all live official packages form one directly usable offline library', {
  skip: process.env.DEVKIT_LIVE_CATALOG !== '1', timeout: 360000,
}, async t => {
  const root = await mkdtemp(path.join(tmpdir(),'devkit-live-download-'));
  t.after(() => rm(root, { recursive:true, force:true, maxRetries:3 }));
  const catalogFile = new URL('../official-plugins.json',import.meta.url);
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
