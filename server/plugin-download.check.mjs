import { onlineFixture } from '../scripts/sign-fixture.mjs';
import { libraryName } from '../shared/plugin-catalog-v3.mjs';
import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import http from 'node:http';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { pluginManifest, publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
import { catalogInventory, catalogUrl, supportedPlugin, validateCatalog } from './plugin-catalog.mjs';
import { closeListener, listen } from './http-listener.mjs';
import { fetchLibraryIndex, fetchLibraryPackage } from './plugin-library-http.mjs';
import { managedLibraryMarker, stagingName } from './offline-plugins.mjs';
import { createOfficialPluginStore } from './official-plugins.mjs';

const packagePath = (folder, item) => path.join(folder, item.categoryName, item.filename);

async function fixture(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'devkit-download-')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const catalogFile = path.join(root, 'baseline.json');
  const files = new Map();
  async function pack(id, categoryName, version = '1.1.1', override = {}, template = id) {
    const filename = id + '-' + version + '.devkit-plugin';
    const data = pluginManifest(template, version, { id, categoryName, name: id, ...override });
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
      const fault = await config.respond?.(url);
      if (fault) return fault;
      const bytes = files.get(path.basename(url));
      return new Response(config.corrupt && url.endsWith(latest.filename) ? Buffer.alloc(bytes.length) : bytes);
    },
  });
  return { store, root, catalogFile, config, latest, driver, requests, files, old, pack };
}

async function share(t, store, folder) {
  await store.setOfflineFolder(folder);
  const socket = http.createServer();
  await listen(socket, 0, '127.0.0.1');
  const { port } = socket.address();
  await closeListener(socket);
  const status = await store.library.start({ host: '127.0.0.1', port, folder });
  t.after(() => store.library.stop());
  assert.ok(status.refreshedAt);
  return status.addresses[0];
}

const active = async folder => catalogInventory(JSON.parse(await readFile(path.join(folder,libraryName))),publicKey,{ complete:true }).plugins;
const hashes = rows => rows.map(row=>row.sha256).sort();

test('a synchronized managed library revokes withdrawn files on an already running listener with no local catalog',async t=>{
  const { store, root, config, latest, driver, files } = await fixture(t);
  const { folder } = await store.downloadAll(root);
  const isolated = name => createOfficialPluginStore({publicKey,directory:path.join(root,name),
    fetchPackage:()=>assert.fail('Offline reader attempted an online refresh')});
  const host=isolated('sender'), recipient=isolated('recipient');
  const address=await share(t,host,folder);
  const before=await fetchLibraryIndex(address,undefined,publicKey);
  const {plugin}= (await recipient.library.scan(address)).packages.find(p=>p.plugin?.id===latest.id);
  assert.equal(plugin.listing,'unknown');
  const read = item=>fetchLibraryPackage(address,item.sha256,item.size,before.snapshot);
  assert.deepEqual(await read(latest),files.get(latest.filename));
  config.publish(driver);
  await store.downloadAll(root);
  assert.deepEqual(await readFile(packagePath(folder,latest)),files.get(latest.filename));
  await assert.rejects(read(latest),/下架.*刷新/);
  await assert.rejects(recipient.library.install({address,id:plugin.id,sha256:plugin.sha256,expected:plugin}),/下架.*刷新/);
  assert.equal(recipient.current(plugin.id),undefined);
  await assert.rejects(fetchLibraryIndex(address,undefined,publicKey),/下架.*刷新/);
  assert.equal(host.library.status().needsRefresh,true);
  assert.deepEqual(await read(driver),files.get(driver.filename));
  await host.library.refresh();
  assert.deepEqual((await fetchLibraryIndex(address,undefined,publicKey)).hashes,[driver.sha256]);
  assert.equal(host.library.status().needsRefresh,false);
});

test('known withdrawals block automatic and LAN installs, but allow confirmed single imports from independent media',async t=>{
  const { store, root, config, latest, driver, files }=await fixture(t);
  const { folder }=await store.downloadAll(root);
  const media=path.join(root,'手工介质');
  await mkdir(media);
  for (const p of [latest,driver]) await writeFile(path.join(media,p.filename),files.get(p.filename));
  await writeFile(path.join(media,libraryName),signedCatalog(latest,driver));
  const other=createOfficialPluginStore({publicKey,directory:path.join(root,'independent'),
    fetchPackage:()=>assert.fail('Independent media must remain offline')});
  const independent=await share(t,other,media);
  assert.equal((await other.scanOffline()).packages[0].plugin.listing,'unknown');
  const address=await share(t,store,media);
  const stale=(await store.scanOffline()).packages[0].plugin;
  assert.equal(stale.listing,'listed');
  const before=await store.library.scan(independent);
  const old=before.packages[0].plugin;
  assert.equal(old.listing,'listed');
  config.publish(driver);
  await store.check();
  await assert.rejects(fetchLibraryIndex(address,undefined,publicKey),/下架.*刷新/);
  assert.equal(store.library.status().needsRefresh,true);
  await store.library.refresh();
  assert.deepEqual((await fetchLibraryIndex(address,undefined,publicKey)).hashes,[driver.sha256]);
  await assert.rejects(store.library.install({address:independent,id:old.id,sha256:old.sha256,expected:old}),/下架/);
  const current=(await store.library.scan(independent)).packages[0].plugin;
  assert.equal(current.listing,'withdrawn');
  await assert.rejects(store.library.install({address:independent,id:old.id,sha256:old.sha256,expected:current}),/下架/);
  await store.library.stop();
  await store.setOfflineFolder(folder);
  assert.ok(!(await store.scanOffline()).packages.some(row=>row.plugin?.id===latest.id));
  await assert.rejects(store.installOffline(latest.id,latest.sha256,latest.categoryName+'/'+latest.filename,
    {...stale,listing:'withdrawn'}),/下架/);
  await store.setOfflineFolder(media);
  const historical=(await store.scanOffline()).packages[0].plugin;
  assert.equal(historical.listing,'withdrawn');
  await assert.rejects(store.installOffline(latest.id,latest.sha256,latest.filename,stale),/下架/);
  await assert.rejects(store.installOffline(latest.id,latest.sha256,latest.filename),/下架/);
  await store.installOffline(latest.id,latest.sha256,latest.filename,historical);
  assert.equal(store.current(latest.id).sha256,latest.sha256);
});

test('a newer signed managed library can restore a plugin after a withdrawal in an older local catalog',async t=>{
  const { store, root, config, latest, driver, files, pack }=await fixture(t);
  await store.check();
  config.publish(driver);
  await store.check();
  const restored=await pack(latest.id,latest.categoryName,'2.0.0');
  config.publish(restored,driver);
  const sender=createOfficialPluginStore({publicKey,directory:path.join(root,'newer'),fetchPackage:async url=>
    new Response(config.release.files.get(url) ?? files.get(path.basename(url)))});
  const {folder}=await sender.downloadAll(root);
  const address=await share(t,store,folder);
  const item=(await store.scanOffline()).packages.find(p=>p.plugin?.id===latest.id);
  assert.equal(item.plugin.listing,'listed');
  assert.equal(item.plugin.version,restored.version);
  assert.ok((await fetchLibraryIndex(address,undefined,publicKey)).hashes.includes(restored.sha256));
  await store.installOffline(restored.id,restored.sha256,item.filename,item.plugin);
  assert.equal(store.current(restored.id).sha256,restored.sha256);
});

test('a listener idle throughout withdrawal and reintroduction cannot revive its earlier package',async t=>{
  const {store,root,latest,driver,config,pack,files}=await fixture(t);
  const {folder}=await store.downloadAll(root);
  const address=await share(t,store,folder);
  const original=await fetchLibraryIndex(address,undefined,publicKey);
  config.publish(driver);
  await store.downloadAll(root);
  const replacement=await pack(latest.id,latest.categoryName,'2.0.0');
  config.publish(replacement,driver);
  await store.downloadAll(root);
  await assert.rejects(fetchLibraryPackage(address,latest.sha256,latest.size,original.snapshot),/下架.*刷新/);
  await store.library.refresh();
  const current=await fetchLibraryIndex(address,undefined,publicKey);
  assert.ok(!current.hashes.includes(latest.sha256));
  assert.deepEqual(await fetchLibraryPackage(address,replacement.sha256,replacement.size,current.snapshot),
    files.get(replacement.filename));
});

test('an idle listener cannot bridge a withdrawal and return synchronized by a different process',async t=>{
  const {store,root,latest,driver,config,pack,files}=await fixture(t);
  const {folder}=await store.downloadAll(root);
  const host=createOfficialPluginStore({publicKey,directory:path.join(root,'detached'),fetchPackage:()=>assert.fail()});
  const address=await share(t,host,folder);
  const first=await fetchLibraryIndex(address,undefined,publicKey);
  config.publish(driver);
  const withdrawn=config.release.snapshot;
  const restored=await pack(latest.id,latest.categoryName,'2.0.0');
  config.publish(restored,driver);
  // A separate downloader has no access to the listener's in-memory leases.
  // It receives only pre-signed fixtures, the public key and the one new ZIP.
  execFileSync(process.execPath,['--input-type=module','-e',`
    import {readFileSync} from 'node:fs';
    import {downloadPluginLibrary} from './plugin-download.mjs';
    const {root,publicKey,snapshots,payload}=JSON.parse(readFileSync(0));
    for (const snapshot of snapshots) {
      const result=await downloadPluginLibrary(root,snapshot,
        async()=>new Response(Buffer.from(payload,'base64')),()=>{},publicKey);
      if (result.errors.length) throw Error(JSON.stringify(result.errors));
    }
  `],{cwd:import.meta.dirname,timeout:30000,windowsHide:true,input:JSON.stringify({
    root,publicKey,snapshots:[withdrawn,config.release.snapshot],payload:files.get(restored.filename).toString('base64'),
  })});
  assert.equal(host.library.status().needsRefresh,true);
  assert.deepEqual(await readFile(packagePath(folder,latest)),files.get(latest.filename));
  await assert.rejects(fetchLibraryPackage(address,latest.sha256,latest.size,first.snapshot),/刷新/);
  await assert.rejects(fetchLibraryIndex(address,undefined,publicKey),/刷新/);
  await host.library.refresh();
  const current=await fetchLibraryIndex(address,undefined,publicKey);
  assert.deepEqual(current.hashes.sort(),hashes([restored,driver]));
  assert.deepEqual(await fetchLibraryPackage(address,restored.sha256,restored.size,current.snapshot),files.get(restored.filename));
});

test('managed libraries bind moved archives to active digests without borrowing history, staging or another library',async t=>{
  const { store, root, config, files, pack } = await fixture(t);
  const provider = await pack('echo','示例','1.0.0',{ provides:[{id:'palette',version:1}] });
  const consumer = await pack('cleaner','示例','1.0.0',{ requires:[{id:'palette',min:1,max:1,optional:false}] });
  config.publish(provider,consumer);
  const {folder} = await store.downloadAll(root);
  await store.setOfflineFolder(folder);
  const target = packagePath(folder,provider);
  const bytes = files.get(provider.filename);
  await unlink(target);
  for (const dir of ['.catalogs',stagingName,'子库']) {
    const nested = path.join(folder,dir);
    await mkdir(nested,{recursive:true});
    if (dir==='子库') await writeFile(path.join(nested,managedLibraryMarker),'{}');
    await writeFile(path.join(nested,'副本.devkit-plugin'),bytes);
  }
  const visible = async () => (await store.scanOffline()).packages.filter(row=>row.plugin);
  assert.deepEqual(await visible(),[]);
  const file = '混合存放/随意命名/多层目录/任意文件名.devkit-plugin';
  await mkdir(path.dirname(path.join(folder,file)),{recursive:true});
  await writeFile(path.join(folder,file),Buffer.alloc(bytes.length));
  assert.deepEqual(await visible(),[]);
  await writeFile(path.join(folder,file),bytes);
  await writeFile(target,Buffer.alloc(bytes.length));
  assert.deepEqual(await visible(),[]);
  await unlink(target);
  const rows = await visible();
  assert.deepEqual(rows.map(row=>row.filename),[file,consumer.categoryName+'/'+consumer.filename]);
  for (const { plugin, filename } of rows) await store.installOffline(plugin.id,plugin.sha256,filename,plugin);
  assert.equal(store.current(consumer.id).sha256,consumer.sha256);
  const address = await share(t,store,folder);
  const index = await fetchLibraryIndex(address,undefined,publicKey);
  assert.deepEqual(index.hashes.sort(),hashes([provider,consumer]));
  assert.deepEqual(await fetchLibraryPackage(address,provider.sha256,provider.size,index.snapshot),bytes);
});

test('a failed platform keeps the complete previous driver, stages its sibling and keeps the shared snapshot readable', async t=>{
  const { store, root, config, pack, files, requests } = await fixture(t);
  const platforms = [process.platform+'-'+process.arch, process.platform==='win32'?'linux-arm64':'win32-x64'];
  const drivers = version=>Promise.all(platforms.map(platform=>pack('socket-driver-'+platform,'驱动',version,{description:version})));
  const old = await drivers('1.0.0'), next = await drivers('2.0.0');
  const tool = await pack('echo','示例','1.0.0'), update = await pack('echo','示例','1.1.0');
  config.publish(...old,tool);
  const {folder} = await store.downloadAll(root);
  const address = await share(t,store,folder);
  const index = () => fetchLibraryIndex(address,undefined,publicKey);
  const previous = await index();
  const fetchOld = item=>fetchLibraryPackage(address,item.sha256,item.size,previous.snapshot);
  config.publish(...next,update);
  const failed = next[1];
  const gate = Promise.withResolvers(), started = Promise.withResolvers();
  config.respond = async url=>{
    if (!url.endsWith(failed.filename)) return;
    started.resolve();
    await gate.promise;
    return new Response(null,{status:503});
  };
  const pending = store.downloadAll(root);
  await started.promise;
  try {
    assert.deepEqual(hashes(await active(folder)),hashes([...old,tool]));
    assert.deepEqual(await fetchOld(old[0]),files.get(old[0].filename));
    assert.deepEqual(hashes((await store.scanOffline()).packages.map(row=>row.plugin)),hashes([old[0],tool]));
  } finally { gate.resolve(); }
  const partial = await pending;
  assert.deepEqual(partial.groups,{updated:1,retained:1,failed:1});
  assert.equal(partial.retained,2);
  assert.equal(partial.deferred,1);
  assert.equal(partial.errors.length,2);
  assert.equal(new Set(partial.errors.map(row=>row.group)).size,1);
  assert.ok(partial.errors.some(row=>row.message.includes('503')));
  assert.deepEqual(hashes(await active(folder)),hashes([...old,update]));
  assert.deepEqual(await readFile(path.join(folder,stagingName,next[0].sha256+'.part')),files.get(next[0].filename));
  await assert.rejects(lstat(packagePath(folder,next[0])),{code:'ENOENT'});
  assert.equal(store.library.status().needsRefresh,true);
  assert.equal((await index()).snapshot,previous.snapshot);
  assert.deepEqual(await fetchOld(tool),files.get(tool.filename));
  await store.library.refresh();
  assert.equal(store.library.status().needsRefresh,false);
  const retained = await index();
  assert.deepEqual(retained.hashes.sort(),hashes([...old,update]));
  const receiver = createOfficialPluginStore({ publicKey,directory:path.join(root,'receiver'),fetchPackage:()=>assert.fail() });
  await receiver.setOfflineFolder(folder);
  assert.deepEqual(hashes((await receiver.scanOffline()).packages.map(row=>row.plugin)),hashes([old[0],update]));
  requests.length=0;
  config.respond=undefined;
  const retry = await store.downloadAll(root);
  assert.deepEqual(requests,[catalogUrl,config.plugins.find(p=>p.id===failed.id).url]);
  assert.deepEqual(retry.groups,{updated:1,retained:0,failed:0});
  assert.deepEqual(hashes(await active(folder)),hashes([...next,update]));
  for (const item of old) assert.deepEqual(await fetchLibraryPackage(address,item.sha256,item.size,retained.snapshot),files.get(item.filename));
  await store.library.refresh();
  assert.deepEqual((await index()).hashes.sort(),hashes([...next,update]));
  await store.library.stop();
  const cleanup = await store.downloadAll(root);
  assert.equal(cleanup.removed,3);
  assert.equal(cleanup.downloaded,0);
});

test('required edges on either side of an upgrade prevent exposing a stranded consumer',async t=>{
  const {store,root,config,pack,requests} = await fixture(t);
  const provider = (id,version,api)=>pack(id,'示例',version,{ provides:[{ id:'palette',version:api }] });
  const consumer = api=>pack('cleaner','示例',api+'.0.0',{ requires:[{id:'palette',min:api,max:api,optional:false}] });
  const old = [await provider('echo','1.0.0',1),await consumer(1)];
  config.publish(...old);
  const {folder} = await store.downloadAll(root);
  const tool = await pack('sketch','其他','2.0.0');
  const next = [await pack('echo','示例','2.0.0'),await consumer(2),await provider('panel','1.0.0',2)];
  config.publish(...next,tool);
  const unavailable = next[2];
  config.respond = url=>url.endsWith(unavailable.filename) && new Response(null,{status:503});
  const partial = await store.downloadAll(root);
  assert.deepEqual(partial.groups,{updated:1,retained:1,failed:1});
  assert.equal(partial.errors.length,3);
  assert.deepEqual(hashes(await active(folder)),hashes([...old,tool]));
  const copy = createOfficialPluginStore({publicKey,directory:path.join(root,'copy'),fetchPackage:()=>assert.fail()});
  await copy.setOfflineFolder(folder);
  const rows = (await copy.scanOffline()).packages;
  assert.deepEqual(hashes(rows.map(p=>p.plugin)),hashes([...old,tool]));
  assert.ok(rows.findIndex(p=>p.plugin.id==='echo')<rows.findIndex(p=>p.plugin.id==='cleaner'));
  for (const {plugin,filename} of rows) await copy.installOffline(plugin.id,plugin.sha256,filename);
  assert.ok(copy.has('cleaner'));
  requests.length=0;
  config.respond=undefined;
  const retry = await store.downloadAll(root);
  assert.deepEqual(requests,[catalogUrl,config.plugins.find(p=>p.id===unavailable.id).url]);
  assert.deepEqual(retry.errors,[]);
  assert.deepEqual(hashes(await active(folder)),hashes([...next,tool]));
  await unlink(packagePath(folder,unavailable));
  const damaged = await copy.scanOffline();
  assert.ok(!damaged.packages.some(p=>p.plugin?.id==='cleaner'));
  assert.match(damaged.warning,/不完整/);
  const consumerFile = next[1].categoryName+'/'+next[1].filename;
  await assert.rejects(copy.installOffline(next[1].id,next[1].sha256,consumerFile),/清单不完整/);
});

test('interruption before root publication keeps promoted files and private history out of fresh scans and direct selection',async t=>{
  const {store,root,config,pack,latest,requests,files} = await fixture(t);
  const extra = await pack('echo','示例','1.0.0');
  config.publish(latest,extra);
  const {folder} = await store.downloadAll(root);
  const markerPath = path.join(folder,managedLibraryMarker);
  const original = JSON.parse(await readFile(markerPath));
  const manifest = path.join(folder,libraryName);
  const oldBytes = await readFile(manifest);
  const next = await pack(latest.id,latest.categoryName,'1.2.0');
  config.publish(next);
  const blocker = path.join(folder,'.catalogs');
  await writeFile(blocker,'owned by user');
  await assert.rejects(store.downloadAll(root));
  assert.equal(await readFile(blocker,'utf8'),'owned by user');
  assert.ok((await lstat(packagePath(folder,next))).isFile());
  assert.deepEqual(hashes(await active(folder)),hashes([latest,extra]));
  const receiver = createOfficialPluginStore({ publicKey,directory:path.join(root,'copy'),fetchPackage:()=>assert.fail() });
  await receiver.setOfflineFolder(folder);
  assert.deepEqual(hashes((await receiver.scanOffline()).packages.map(row=>row.plugin)),hashes([latest,extra]));
  await assert.rejects(receiver.installOffline(next.id,next.sha256,next.categoryName+'/'+next.filename),/变化/);
  await unlink(blocker);
  requests.length=0;
  assert.deepEqual((await store.downloadAll(root)).errors,[]);
  assert.deepEqual(requests,[catalogUrl]);
  assert.ok((await lstat(packagePath(folder,extra))).isFile());
  assert.deepEqual(hashes((await receiver.scanOffline()).packages.map(row=>row.plugin)),[next.sha256]);
  await assert.rejects(receiver.installOffline(extra.id,extra.sha256,extra.categoryName+'/'+extra.filename),/变化/);
  const address = await share(t,receiver,folder);
  assert.deepEqual((await fetchLibraryIndex(address,undefined,publicKey)).hashes,[next.sha256]);
  await receiver.library.stop();
  const marker = JSON.parse(await readFile(markerPath));
  const bytes = await readFile(manifest);
  // Simulate termination immediately before and immediately after the
  // root rename. A fresh reader must resolve exactly one complete state.
  await writeFile(markerPath,JSON.stringify({...original,pending:marker.current}));
  await writeFile(packagePath(folder,latest),files.get(latest.filename));
  await writeFile(manifest,oldBytes);
  const pending = createOfficialPluginStore({ publicKey,directory:path.join(root,'pending'),fetchPackage:()=>assert.fail() });
  await pending.setOfflineFolder(folder);
  assert.deepEqual(hashes((await pending.scanOffline()).packages.map(row=>row.plugin)),hashes([latest,extra]));
  await writeFile(manifest,bytes);
  assert.deepEqual(hashes((await pending.scanOffline()).packages.map(row=>row.plugin)),[next.sha256]);
  await store.downloadAll(root);
  assert.deepEqual(JSON.parse(await readFile(markerPath)),marker);
  const replay = signedCatalog(next,extra);
  await writeFile(path.join(folder,libraryName),replay);
  marker.current.digest = createHash('sha256').update(replay).digest('hex');
  await writeFile(markerPath,JSON.stringify(marker));
  await assert.rejects(receiver.scanOffline(),/清单不完整/);
});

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
  assert.deepEqual(await store.downloadAll(root), {folder, total: 2, downloaded: 1, skipped: 1, errors: [], removed: 0, cleanupErrors: [], groups: {updated:1,retained:0,failed:0}});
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
  assert.deepEqual((await readdir(result.folder)).sort(),
    [...new Set(items.map(p=>p.categoryName)), libraryName, managedLibraryMarker, stagingName].sort());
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
  config.publish(next,driver);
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
  await assert.rejects(store.check(),/重新上架/);
  const higher=await pack(id,latest.categoryName,'1.1.3');
  config.publish(higher,driver);
  await store.check();
  await assert.rejects(store.install(id,false,true,updated),/版本已变化/);
  await store.install(id,false,true,store.list().find(p=>p.id===id));
  const stale = store.list()[0];
  await concurrent.change(id, 'disable');
  await assert.rejects(store.install(id, false, true, stale), /启停状态已变化/);
  assert.equal(store.list()[0].status, 'disabled');
  assert.equal(store.list()[0].installedSha256, higher.sha256);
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
    folder, total:2, downloaded:1, skipped:1, errors:[], removed:1, cleanupErrors:[], groups: {updated:1,retained:0,failed:0},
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
    folder, total:2, downloaded:1, skipped:1, errors:[], removed:1, cleanupErrors:[], groups: {updated:1,retained:0,failed:0},
  });
  assert.deepEqual(requests, [catalogUrl, next.url]);
  await assert.rejects(lstat(original), {code:'ENOENT'});
  assert.deepEqual(await readFile(packagePath(folder, next)), files.get(next.filename));
  assert.deepEqual(await readFile(packagePath(folder, retired)), files.get(retired.filename));
  assert.deepEqual(await readFile(unchanged), files.get(driver.filename));
  assert.equal((await lstat(unchanged)).mtimeMs, timestamp);
  requests.length = 0;
  assert.deepEqual(await store.downloadAll(root), {
    folder, total:2, downloaded:0, skipped:2, errors:[], removed:0, cleanupErrors:[], groups: {updated:0,retained:0,failed:0},
  });
  assert.deepEqual(requests, [catalogUrl]);
});

test('repeated upgrades retain one previous receipt and stable sync does not read history',async t=>{
  const { store, root, config, latest, driver, pack } = await fixture(t);
  const { folder } = await store.downloadAll(root);
  const history = path.join(folder,'.catalogs');
  const rounds = 32;
  let prior = latest, maxBytes = 0;
  let reads = 0;
  const open = fs.open;
  const spy = t.mock.method(fs,'open',(...args)=>{
    if (String(args[0]).startsWith(history+path.sep) && path.basename(args[0]) === libraryName) reads++;
    return open(...args);
  });
  syncBuiltinESMExports();
  try {
    for (let n = 1; n <= rounds; n++) {
      const item = await pack(latest.id,latest.categoryName,'2.0.'+n);
      config.publish(item,driver);
      const result = await store.downloadAll(root);
      assert.deepEqual(result.cleanupErrors,[]);
      assert.equal(result.removed,1);
      const dirs = await readdir(history);
      assert.equal(dirs.length,1);
      const bytes = await readFile(path.join(history,dirs[0],libraryName));
      maxBytes = Math.max(maxBytes,bytes.length);
      assert.deepEqual(hashes(catalogInventory(JSON.parse(bytes),publicKey).plugins),[prior.sha256]);
      assert.deepEqual(await readdir(path.dirname(packagePath(folder,item))),[item.filename]);
      prior = item;
    }
    assert.ok(reads > 0 && reads <= 3 * rounds);
    const upgradeReads = reads;
    reads = 0;
    for (let n = 0; n < 3; n++) assert.equal((await store.downloadAll(root)).skipped,2);
    assert.equal(reads,0);
    assert.deepEqual(await readdir(path.join(folder,stagingName)),[]);
    t.diagnostic(JSON.stringify({rounds,historyFiles:(await readdir(history)).length,maxBytes,upgradeReads,stableReads:reads}));
  } finally { spy.mock.restore(); syncBuiltinESMExports(); }
});

test('superseded retries only reclaim verified owned staged files outside the active group',async t=>{
  const { store, root, config, pack, files } = await fixture(t);
  const drivers = version=>Promise.all(['win32-x64','linux-arm64'].map(platform=>
    pack('socket-driver-'+platform,'驱动',version,{description:version})));
  const old = await drivers('1.0.0');
  config.publish(...old);
  const { folder } = await store.downloadAll(root);
  const staging = path.join(folder,stagingName);
  const rounds = 16;
  let last, maxBytes = 0;
  for (let n = 1; n <= rounds; n++) {
    const next = await drivers('2.0.'+n);
    config.publish(...next);
    config.respond = async url=>url.endsWith(next[1].filename) && new Response(null,{status:503});
    const result = await store.downloadAll(root);
    assert.equal(result.groups.retained,1);
    assert.deepEqual(result.cleanupErrors,[]);
    assert.deepEqual(await readdir(staging),[next[0].sha256+'.part']);
    last = path.join(staging,next[0].sha256+'.part');
    const bytes = await readFile(last);
    assert.deepEqual(bytes,files.get(next[0].filename));
    maxBytes = Math.max(maxBytes,bytes.length);
  }
  t.diagnostic(JSON.stringify({failedVersions:rounds,stagedFiles:(await readdir(staging)).length,maxBytes}));
  const damaged = Buffer.alloc((await lstat(last)).size);
  await writeFile(last,damaged);
  const unknown = path.join(staging,old[0].sha256+'.part');
  await writeFile(unknown,files.get(old[0].filename));
  config.publish(...await drivers('3.0.0'));
  config.respond = undefined;
  assert.equal((await store.downloadAll(root)).groups.updated,1);
  assert.deepEqual(await readFile(last),damaged);
  assert.deepEqual(await readFile(unknown),files.get(old[0].filename));
});

test('a long sharing lease defers history cleanup, which drains in bounded batches after release',async t=>{
  const { store, root, config, latest, driver, pack, files } = await fixture(t);
  const { folder } = await store.downloadAll(root);
  const history = path.join(folder,'.catalogs');
  const address = await share(t,store,folder);
  const index = await fetchLibraryIndex(address,undefined,publicKey);
  const rounds = 12;
  for (let n = 1; n <= rounds; n++) {
    config.publish(await pack(latest.id,latest.categoryName,'2.0.'+n),driver);
    const result = await store.downloadAll(root);
    assert.equal(result.deferred,1);
    assert.equal(result.removed,0);
    if (n === 1) assert.deepEqual(await fetchLibraryPackage(address,latest.sha256,latest.size,index.snapshot),files.get(latest.filename));
  }
  assert.equal((await readdir(history)).length,rounds);
  assert.deepEqual(await readFile(packagePath(folder,latest)),files.get(latest.filename));
  await assert.rejects(fetchLibraryPackage(address,latest.sha256,latest.size,index.snapshot),/刷新/);
  await store.library.stop();
  const first = await store.downloadAll(root), second = await store.downloadAll(root);
  assert.deepEqual([first.removed,second.removed],[8,4]);
  assert.equal((await readdir(history)).length,1);
  t.diagnostic(JSON.stringify({leasedHistory:rounds,cleanupBatches:[first.removed,second.removed],historyFiles:1}));
});

test('withdrawn receipts sleep until a verified relist succeeds, without touching an installed rollback',async t=>{
  const { store, root, config, latest, driver, pack, files } = await fixture(t);
  const { folder } = await store.downloadAll(root);
  const history = path.join(folder,'.catalogs');
  await store.install(latest.id,false,true);
  const next = await pack(latest.id,latest.categoryName,'2.0.0');
  config.publish(next,driver);
  await store.downloadAll(root);
  await store.install(next.id,true,true);
  const open = fs.open;
  let reads = 0;
  const spy = t.mock.method(fs,'open',(...args)=>{
    if (String(args[0]).startsWith(history+path.sep)) reads++;
    return open(...args);
  });
  syncBuiltinESMExports();
  let prior = next;
  const rounds = 8;
  try {
    for (let n=1; n<=rounds; n++) {
      config.publish(driver);
      await store.downloadAll(root);
      const oldFile = packagePath(folder,prior);
      assert.deepEqual(await readFile(oldFile),files.get(prior.filename));
      reads = 0;
      await store.downloadAll(root);
      const restored = await pack(latest.id,latest.categoryName,'2.0.'+n);
      config.publish(restored,driver);
      config.respond = url=>url.endsWith(restored.filename) && new Response(null,{status:503});
      assert.equal((await store.downloadAll(root)).errors.length,1);
      assert.equal(reads,0);
      assert.deepEqual(await readFile(oldFile),files.get(prior.filename));
      config.respond = undefined;
      const update = await store.downloadAll(root);
      assert.equal(update.removed,1);
      assert.deepEqual(update.cleanupErrors,[]);
      assert.equal((await readdir(history)).length,1);
      await assert.rejects(lstat(oldFile),{code:'ENOENT'});
      prior = restored;
    }
  } finally { spy.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(store.current(next.id).sha256,next.sha256);
  await store.change(next.id,'rollback');
  assert.equal(store.current(next.id).sha256,latest.sha256);
  t.diagnostic(JSON.stringify({relistRounds:rounds,dormantReads:0,historyFiles:1}));
});

test('an inherited V3 folder and matching hand-copied packages keep their own signed history',async t=>{
  const { store, root, config, latest, driver, pack, files } = await fixture(t);
  const folder = path.join(root,'DevKit-Plugins');
  await mkdir(path.dirname(packagePath(folder,latest)),{recursive:true});
  await writeFile(packagePath(folder,latest),files.get(latest.filename));
  await writeFile(path.join(folder,libraryName),signedCatalog(latest));
  assert.equal((await store.downloadAll(root)).downloaded,1);
  const manual = await pack('echo','手工介质');
  await mkdir(path.dirname(packagePath(folder,manual)));
  await writeFile(packagePath(folder,manual),files.get(manual.filename));
  config.publish(manual,latest,driver);
  assert.equal((await store.downloadAll(root)).skipped,3);
  const update = item=>pack(item.id,item.categoryName,'2.0.0',{category:item.category});
  config.publish(...await Promise.all([manual,latest,driver].map(update)));
  const upgraded = await store.downloadAll(root);
  assert.deepEqual(upgraded.errors,[]);
  assert.equal(upgraded.removed,1);
  await assert.rejects(lstat(packagePath(folder,driver)),{code:'ENOENT'});
  const history = path.join(folder,'.catalogs');
  const preserved = (await readdir(history)).find(dir=>dir.startsWith('retained-'));
  assert.ok(preserved);
  // A local hint cannot turn the separately retained archive into a job.
  const marker = path.join(folder,managedLibraryMarker);
  const data = JSON.parse(await readFile(marker));
  data.current.cleanup.jobs.push({hash:preserved.slice('retained-'.length)});
  await writeFile(marker,JSON.stringify(data));
  config.publish(await pack('echo','手工介质','3.0.0'));
  await store.downloadAll(root);
  const archives = await Promise.all((await readdir(history)).map(dir=>active(path.join(history,dir))));
  for (const item of [latest,manual]) {
    assert.deepEqual(await readFile(packagePath(folder,item)),files.get(item.filename));
    assert.ok(archives.flat().some(row=>row.sha256===item.sha256));
  }
});

test('a long withdrawal ledger enforces identity and every platform floor after a concurrent rewrite',async t=>{
  const {store, config, latest, driver, pack}=await fixture(t);
  await store.check();
  config.publish(latest);
  await store.check();
  const file=path.join(store.directory,'.catalog-withdrawals.json');
  const ledger=JSON.parse(await readFile(file));
  assert.equal(ledger.withdrawn[0].id,driver.id);
  const prior=ledger.withdrawn[0];
  for (let i=0;i<10000;i++) ledger.withdrawn.push({...prior,id:'retired-'+i,logicalId:'retired-'+i});
  const older={...prior,id:'socket-driver-linux-x64',version:'1.0.0'};
  ledger.withdrawn.push(older);
  await writeFile(file,JSON.stringify(ledger));
  const oldBytes=await readFile(file);
  const variant=version=>pack('socket-driver-darwin-arm64',driver.categoryName,version,{category:driver.category});
  config.publish(latest,await variant(driver.version));
  await assert.rejects(store.check(),/重上架/);
  const newer=await variant('2.0.0');
  config.publish(latest,newer);
  await store.check();
  config.publish(latest,newer);
  await store.check();
  assert.deepEqual(await readFile(file),oldBytes);
  // A new process can replace the ledger even when the catalog stays hot.
  older.version='3.0.0';
  await writeFile(file,JSON.stringify(ledger));
  config.publish(latest,newer);
  await assert.rejects(store.check(),/重上架/);
  config.publish(latest,await variant('3.0.1'));
  await store.check();
});

test('a pre-existing unrelated file is never overwritten by a promoted package',async t=>{
  const { store, root, latest, requests, files } = await fixture(t);
  const file = packagePath(path.join(root,'DevKit-Plugins'),latest);
  await mkdir(path.dirname(file),{recursive:true});
  await writeFile(file,'personal');
  const first = await store.downloadAll(root);
  assert.equal(first.errors.length,1);
  assert.match(first.errors[0].message,/同名文件/);
  assert.equal(await readFile(file,'utf8'),'personal');
  await unlink(file);
  requests.length=0;
  assert.equal((await store.downloadAll(root)).downloaded,1);
  assert.deepEqual(await readFile(file),files.get(latest.filename));
  assert.deepEqual(requests,[catalogUrl]);
});

test('a forged wake-up index cannot target other IDs and a relist cannot remove a hardlinked old file',async t=>{
  const { store, root, config, latest, driver, pack, files } = await fixture(t);
  const { folder } = await store.downloadAll(root);
  const marker = path.join(folder,managedLibraryMarker);
  const second = await pack(latest.id,latest.categoryName,'2.0.0');
  for (const [item,version] of [[latest,'2.0.0'],[second,'3.0.0']]) {
    config.publish(driver);
    await store.downloadAll(root);
    const data = JSON.parse(await readFile(marker));
    const waiting = data.current.cleanup.jobs.find(job=>job.wait?.includes(item.id));
    assert.ok(waiting);
    if (item===latest) {
      waiting.wait.push(driver.id);
      await writeFile(marker,JSON.stringify(data));
    } else await fs.link(packagePath(folder,item),path.join(root,'copy'));
    config.publish(item===latest ? second : await pack(item.id,item.categoryName,version),driver);
    const result = await store.downloadAll(root);
    assert.equal(result.removed,0);
    assert.deepEqual(await readFile(packagePath(folder,item)),files.get(item.filename));
    assert.ok((await lstat(path.join(folder,'.catalogs',waiting.hash,libraryName))).isFile());
  }
});

test('one large release drains verified packages in bounded passes, replaying a lost progress write',async t=>{
  const { store, root, config, pack, requests } = await fixture(t);
  const count = 133;
  const batch = version=>Promise.all(Array.from({length:count},(_,i)=>pack('sample-'+i,'示例',version,{},'echo')));
  const old = await batch('1.0.0');
  config.publish(...old);
  const {folder} = await store.downloadAll(root);
  const marker = path.join(folder,managedLibraryMarker);
  const updated = await batch('1.1.0');
  config.publish(...updated);
  const upgrade = await store.downloadAll(root);
  assert.deepEqual(upgrade.errors,[]);
  assert.equal(upgrade.removed,128);
  const data = JSON.parse(await readFile(marker));
  assert.equal(data.current.cleanup.jobs[0].cursor,128);
  delete data.current.cleanup.jobs[0].cursor;
  await writeFile(marker,JSON.stringify(data));
  requests.length = 0;
  const retry = await store.downloadAll(root);
  assert.equal(retry.removed,count-upgrade.removed);
  assert.equal(retry.skipped,count);
  assert.deepEqual(retry.cleanupErrors,[]);
  assert.deepEqual(requests,[catalogUrl]);
  assert.equal(JSON.parse(await readFile(marker)).current.cleanup.jobs[0].done,true);
  assert.deepEqual((await readdir(path.join(folder,'示例'))).sort(),updated.map(p=>p.filename).sort());
  t.diagnostic(JSON.stringify({retired:count,passes:[upgrade.removed,retry.removed]}));
});

test('existing V3 libraries need no cleanup metadata, and edited or untracked history survives upgrades',async t=>{
  const { store, root, config, latest, driver, pack } = await fixture(t);
  const { folder } = await store.downloadAll(root);
  const history = path.join(folder,'.catalogs'), marker = path.join(folder,managedLibraryMarker);
  const upgrade = async n=>{
    config.publish(await pack(latest.id,latest.categoryName,'2.0.'+n),driver);
    assert.equal((await store.downloadAll(root)).removed,1);
    return path.join(history,JSON.parse(await readFile(marker)).current.cleanup.previous);
  };
  const legacy = await upgrade(1);
  const legacyData = await readFile(path.join(legacy,libraryName));
  const current = JSON.parse(await readFile(marker));
  delete current.current.cleanup;
  await writeFile(marker,JSON.stringify(current));
  const edited = await upgrade(2);
  await writeFile(path.join(edited,libraryName),'changed');
  const mixed = await upgrade(3);
  await writeFile(path.join(mixed,'notes.txt'),'notes');
  await upgrade(4);
  assert.deepEqual(await readFile(path.join(legacy,libraryName)),legacyData);
  assert.equal(await readFile(path.join(edited,libraryName),'utf8'),'changed');
  assert.equal(await readFile(path.join(mixed,'notes.txt'),'utf8'),'notes');
  assert.equal((await readdir(mixed)).length,2);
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
  // An untrusted local hint cannot turn an unsigned catalog into permission
  // to delete an archive, even when the filename and content hash match.
  const marker = path.join(folder,managedLibraryMarker);
  const state = JSON.parse(await readFile(marker));
  state.current.cleanup.jobs.push({hash:path.basename(history)});
  await writeFile(marker,JSON.stringify(state));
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
    folder, total:1, downloaded:0, skipped:1, errors:[], removed:1, cleanupErrors:[], groups: {updated:0,retained:0,failed:0},
  });
  assert.deepEqual(requests, [catalogUrl]);
  await assert.rejects(lstat(packagePath(folder, latest)), {code:'ENOENT'});
});

test('ordinary withdrawal keeps local control and persists the last identity after uninstall',async t=>{
  const {store,config,latest,driver,files,root,pack}=await fixture(t);
  const {id}=latest;
  const online=(await store.check()).find(p=>p.id===id);
  assert.equal(online.listing,'listed');
  await store.install(id,false,true,online);
  const file=path.join(root,latest.filename);
  await writeFile(file,files.get(latest.filename));
  await writeFile(path.join(root,libraryName),signedCatalog(latest));
  const preview=await store.previewImport(file);
  config.publish(driver);
  const absent=(await store.check()).find(p=>p.id===id);
  assert.equal(absent.listing,'withdrawn');
  assert.equal(absent.online,false);
  assert.equal(store.current(id).sha256,latest.sha256);
  await assert.rejects(store.importFile(file,preview),/下架/);
  await store.change(id,'disable',absent);
  await store.change(id,'enable');
  await store.change(id,'uninstall');
  const reopen=()=>createOfficialPluginStore({directory:store.directory,publicKey,
    fetchPackage:async url=>new Response(config.release.files.get(url))});
  const fresh=reopen();
  assert.equal(fresh.list().some(p=>p.id===id),false);
  const selected=await fresh.previewImport(file);
  assert.equal(selected.listing,'withdrawn');
  await assert.rejects(fresh.importFile(file),/下架/);
  await fresh.importFile(file,selected);
  await fresh.change(id,'uninstall');
  for (const invalid of [latest,await pack(id,latest.categoryName,'1.0.0'),
      await pack(id,latest.categoryName,'1.1.1',{name:'changed'}),
      await pack(id,latest.categoryName,'1.1.2',{logicalId:'borrowed'})]) {
    config.publish(invalid,driver);
    await assert.rejects(reopen().check(),/重新上架/);
  }
  const higher=await pack(id,latest.categoryName,'1.2.0');
  config.publish(higher,driver);
  assert.equal((await reopen().check()).find(p=>p.id===id).listing,'listed');
  assert.equal((await reopen().previewImport(file)).listing,'withdrawn');
  const disconnected=createOfficialPluginStore({directory:path.join(root,'new'),publicKey});
  assert.equal((await disconnected.previewImport(file)).listing,'unknown');
});
