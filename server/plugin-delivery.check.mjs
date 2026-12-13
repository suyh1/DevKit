import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtemp, readFile, mkdir, copyFile, rm } from 'node:fs/promises';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { supportedPluginFor as supports, validateCatalog, catalogUrl } from './plugin-catalog.mjs';
import { testPackage } from '../scripts/test-plugins.mjs';

const catalogFile = fileURLToPath(new URL('../test/fixtures/v1-signed.json', import.meta.url));
const signed = await readFile(catalogFile);
const catalog = validateCatalog(JSON.parse(signed));
const workspaceIds = catalog.filter(p=>p.capability==='workspace-ui-v1').map(p=>p.id);
const supportedPluginFor = (item,platform)=>supports(item,platform,catalog);
const supportedPlugin = item=>supportedPluginFor(item,process.platform+'-'+process.arch);
const targets = ['win32-x64','linux-x64','linux-arm64','darwin-arm64'];

test('only compatible, explicitly bound UI and driver packages can load', () => {
  for (const platform of targets) {
    const entries = catalog.filter(row => supportedPluginFor(row, platform));
    assert.deepEqual(entries.filter(row => row.kind === 'driver').map(row => row.id), ['serial-driver-' + platform]);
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
  const documents = catalog.find(p => p.id === 'documents'), excel = catalog.find(p => p.id === 'excel');
  assert.equal(supportedPlugin({ ...documents, contributes: { workspaces: ['projects'] } }), false);
  assert.equal(supportedPlugin({ ...documents, contributes: { workspaces: ['git'] } }), false);
  assert.equal(supportedPlugin({ ...excel, tools: ['code-format'], contributes: { tools: ['code-format'] } }), false);
  assert.equal(supportedPlugin({ ...excel, contributes: { ...excel.contributes, ...documents.contributes } }), false);
});

test('official tools, workspaces and local drivers install from independent signed sources', {
  skip: process.env.DEVKIT_TEST_PLUGINS !== '1',
}, async t => {
  const root = await mkdtemp(path.join(tmpdir(),'devkit-signed-adapters-'));
  t.after(async () => { assert.equal(path.dirname(root),tmpdir()); await rm(root,{force:true,recursive:true,maxRetries:3}); });
  const selected = catalog.filter(row => supportedPlugin(row) && row.apiVersion >= 3);
  const offlineFolder = path.join(root,'media');
  await mkdir(offlineFolder);
  const offline = createOfficialPluginStore({catalogFile,directory:path.join(root,'offline'),fetchPackage:() => assert.fail('offline network access')});
  await offline.setOfflineFolder(offlineFolder);
  const online = createOfficialPluginStore({catalogFile,directory:path.join(root,'online'),
    ...(process.env.DEVKIT_LIVE_CATALOG === '1' ? {} : {fetchPackage:async url => {
      if (url === catalogUrl) return new Response(signed);
      const item = selected.find(row => row.url === url);
      return new Response(await readFile(await testPackage(item.id)));
    }}),
  });
  const remote = await online.check();
  for (const item of selected) {
    assert.ok(remote.some(row => row.online && row.id === item.id));
    await copyFile(await testPackage(item.id), path.join(offlineFolder,item.filename));
    await online.install(item.id,false,true);
    assert.equal(online.current(item.id).sha256,item.sha256);
  }
  const local = (await offline.scanOffline()).packages.map(row => row.plugin);
  assert.deepEqual(local.map(item => item.id).sort(),selected.map(item => item.id).sort());
  for (const item of local) {
    const {id} = item;
    await offline.installOffline(id,item.sha256,item.filename);
    assert.equal(offline.current(id).sha256,item.sha256);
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
