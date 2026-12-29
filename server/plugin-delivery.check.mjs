import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import {createHash} from 'node:crypto';
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { supportedPluginFor as supports, validateCatalog } from './plugin-catalog.mjs';
import { onlineFixture } from '../scripts/sign-fixture.mjs';
import { libraryName } from '../shared/plugin-catalog-v3.mjs';
import { fixtureCatalog, publicKey, signedCatalog, pluginManifest } from '../scripts/plugin-fixture.mjs';

const catalog = validateCatalog(fixtureCatalog(),publicKey);
const workspaceIds = catalog.filter(p=>p.capability===adapterTypes.panel).map(p=>p.id);
const supportedPluginFor = (item,platform)=>supports(item,platform,catalog);
const supportedPlugin = item=>supportedPluginFor(item,process.platform+'-'+process.arch);
const targets = ['win32-x64','linux-x64','linux-arm64','darwin-arm64'];

test('only compatible, explicitly bound UI and driver packages can load', () => {
  for (const platform of targets) {
    const entries = catalog.filter(row => supportedPluginFor(row, platform));
    assert.deepEqual(entries.filter(row => row.kind === 'driver').map(row => row.id), ['socket-driver-' + platform]);
    for (const id of workspaceIds) {
      const item = entries.find(row => row.id === id);
      assert.ok(item, id);
      for (const change of [{version:'1.0.0', contributes:undefined}, {kind:'tool'}, {apiVersion:3}, {capability:'other'}, {platforms:[platform]}])
        assert.equal(supportedPluginFor({...item,...change}, platform), false);
    }
  }
});

test('every package binds only its signed extension points on its supported platforms', () => {
  for (const item of catalog) {
    const platform = item.kind === 'driver' ? item.platforms[0] : targets[0];
    assert.ok(supportedPluginFor(item, platform), item.id);
    for (const contributes of [undefined, {}, { workspaces: [] }, { features: 'invalid' }, { unknown: ['slot'] },
      { tools: ['duplicate', 'duplicate'] }, { ...item.contributes, protocols: ['ssh'] }]) {
      assert.equal(supportedPluginFor({ ...item, contributes }, platform), false, item.id);
    }
  }
  const duo = catalog.find(p => p.id === 'duo'), echo = catalog.find(p => p.id === 'echo');
  assert.equal(supportedPlugin({ ...duo, contributes: { workspaces: ['projects'] } }), false);
  assert.equal(supportedPlugin({ ...duo, contributes: { workspaces: ['panel'] } }), false);
  assert.equal(supportedPlugin({ ...echo, tools: ['cleaner'], contributes: { tools: ['cleaner'] } }), false);
  assert.equal(supportedPlugin({ ...echo, contributes: { ...echo.contributes, ...duo.contributes } }), false);
});

test('tools, workspaces and local drivers install from independent signed sources', async t => {
  const root = await mkdtemp(path.join(tmpdir(),'devkit-signed-adapters-'));
  t.after(async () => { assert.equal(path.dirname(root),tmpdir()); await rm(root,{force:true,recursive:true,maxRetries:3}); });
  const files = new Map(), selected=[];
  for (const row of catalog.filter(item => item.apiVersion >= 3)) {
    const zip=new JSZip();
    zip.file('plugin.json',JSON.stringify(pluginManifest(row.id,row.version)));
    const entry={driver:'server/driver.mjs',protocol:'server/driver.mjs',tool:'tool.js',workspace:'ui.js'}[row.kind];
    zip.file(entry,'// '+row.id,{createFolders:false});
    const bytes=await zip.generateAsync({type:'nodebuffer'});
    files.set(row.id,bytes);
    selected.push({...row,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
  }
  const compatible = selected.filter(supportedPlugin);
  assert.equal(compatible.filter(item => item.kind === 'driver').length, 1);
  assert.equal(selected.filter(item => item.kind === 'driver').length, targets.length);
  const offlineFolder = path.join(root, 'media');
  await mkdir(offlineFolder);
  const library = JSON.parse(signedCatalog(...selected));
  await writeFile(path.join(offlineFolder, libraryName), JSON.stringify(library));
  const offline = createOfficialPluginStore({publicKey,directory:path.join(root,'offline'),fetchPackage:() => assert.fail('offline network access')});
  await offline.setOfflineFolder(offlineFolder);
  const { files: objects } = onlineFixture(selected);
  const online = createOfficialPluginStore({publicKey,directory:path.join(root,'online'),
    fetchPackage:async url => {
      if (objects.has(url)) return new Response(objects.get(url));
      const item = selected.find(row => row.url === url);
      assert.ok(item, url);
      return new Response(files.get(item.id));
    },
  });
  async function checkReceipt(store, item) {
    const record = JSON.parse(await readFile(path.join(store.directory, item.id + '.json')));
    const receipt = library.receipts.find(value => value.plugins.some(entry => entry.id === item.id));
    assert.deepEqual(record.proof, receipt);
    const variants = selected.filter(row => row.logicalId === item.logicalId);
    assert.deepEqual(validateCatalog(record.proof, publicKey), variants);
  }
  const remote = await online.check();
  for (const item of selected) await writeFile(path.join(offlineFolder,item.filename),files.get(item.id));
  for (const item of compatible) {
    assert.ok(remote.some(row => row.online && row.id === item.id));
    await online.install(item.id,false,true);
    assert.equal(online.current(item.id).sha256,item.sha256);
    await checkReceipt(online, item);
  }
  const local = (await offline.scanOffline()).packages.map(row => row.plugin);
  assert.deepEqual(local.map(item => item.id).sort(),compatible.map(item => item.id).sort());
  for (const item of local) {
    const {id} = item;
    await offline.installOffline(id,item.sha256,item.filename);
    assert.equal(offline.current(id).sha256,item.sha256);
    await checkReceipt(offline, item);
    assert.throws(() => offline.publicFile(id,'server/driver.mjs'));
    assert.throws(() => offline.publicFile(id,'plugin.json'));
    await offline.change(id,'disable');
    assert.equal(offline.has(id),false);
    await offline.change(id,'enable');
    await offline.change(id,'uninstall');
    assert.equal(offline.has(id),false);
    assert.ok(online.has(id));
  }
  assert.equal(offline.list().some(row => row.online),false);
});
