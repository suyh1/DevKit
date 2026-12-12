import { signedCatalog, publicKey } from '../scripts/plugin-fixture.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { selectSshRuntime } from './ssh-workspace-deploy.mjs';
import { runPluginCommand } from './plugin-commands.mjs';
import { catalogUrl, supportedPlugin } from './plugin-catalog.mjs';
import { runtimeInfo } from './ssh-node-runtimes.mjs';

test('official packages install online and offline, survive retries and protect in-flight work across stores', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'devkit-plugin-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const archive = new JSZip();
  archive.file('plugin.json', JSON.stringify({ id: 'mermaid', version: '1.0.0' }));
  archive.file('mermaid.min.js', '/* fixture */');
  const packed = await archive.generateAsync({ type: 'nodebuffer' });
  const sha256 = createHash('sha256').update(packed).digest('hex'), filename = 'mermaid-1.0.0.devkit-plugin';
  const url = 'https://github.com/suyh1/DevKit-Plugins/releases/download/official-plugins/' + filename;
  const catalogFile = path.join(folder, 'official-plugins.json'), offline = path.join(folder, filename);
  await writeFile(catalogFile, signedCatalog({ name: 'Mermaid', id: 'mermaid', version: '1.0.0', size: packed.length, sha256, filename, url }));
  await writeFile(offline, packed);
  const directory = path.join(folder, 'plugins');
  let corrupt = true;
  const store = createOfficialPluginStore({ publicKey, catalogFile, directory, fetchPackage: async target => {
    assert.equal(target, url);
    return new Response(corrupt ? Buffer.alloc(packed.length) : packed);
  } });
  const host = createOfficialPluginStore({ publicKey, catalogFile, directory });
  await assert.rejects(store.install('mermaid'), /校验失败/);
  assert.equal(host.has('mermaid'), false);
  corrupt = false;
  await store.install('mermaid');
  assert.equal(await readFile(host.publicFile('mermaid', 'mermaid.min.js'), 'utf8'), '/* fixture */');
  assert.throws(() => host.publicFile('mermaid', 'plugin.json'));
  assert.throws(() => host.file('mermaid', '../plugin.json'));
  await host.withPlugin('mermaid', async () => {
    await assert.rejects(store.change('mermaid', 'uninstall'), /正在处理任务/);
  });
  await store.change('mermaid', 'disable');
  assert.equal(host.has('mermaid'), false);
  await store.change('mermaid', 'enable');
  await store.change('mermaid', 'uninstall');
  await store.importFile(offline);
  await writeFile(offline, Buffer.from('damaged'));
  await assert.rejects(store.importFile(offline), /校验失败/);
  assert.equal(host.has('mermaid'), true);
});

test('remote management reuses the target environment and suggests only a matching optional runtime', async () => {
  for (const key of ['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-arm64']) {
    const target = { key, platform: key.split('-')[0] };
    const options = { exists: async () => false, version: async () => ['v26.0.0'], loadRuntime: () => assert.fail('already installed') };
    assert.equal((await selectSshRuntime(target, options)).runner, 'node');
    options.version = async () => ['v20.0.0'];
    options.loadRuntime = () => null;
    await assert.rejects(selectSshRuntime(target, options), error => error.message.includes('同一 SSH 账号') && error.message.includes('官方插件') === (target.platform !== 'darwin'));
    if (target.platform === 'darwin') continue;
    options.loadRuntime = () => ({ sha256: 'test' });
    assert.equal((await selectSshRuntime(target, options)).portable, true);
    options.exists = async () => true;
    options.version = async () => ['v' + runtimeInfo(key).version];
    assert.equal((await selectSshRuntime(target, options)).node, undefined);
  }
});

test('signed updates are independent, atomic, process-visible, compatible and verifiable offline', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-catalog-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const catalogFile = path.join(root, 'base.json'), directory = path.join(root, 'enabled');
  async function fixture(version, apiVersion = 1) {
    const zip = new JSZip();
    zip.file('plugin.json', JSON.stringify({ id: 'mermaid', version }));
    zip.file('mermaid.min.js', '/* ' + version + ' */');
    const bytes = await zip.generateAsync({ type: 'nodebuffer' });
    const filename = 'mermaid-' + version + '.devkit-plugin';
    const item = { name:'Mermaid', id:'mermaid', version, apiVersion, filename, size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex') };
    const archive = path.join(root, filename);
    await writeFile(archive, bytes);
    return { item, archive, bytes, catalog: signedCatalog(item) };
  }
  const first = await fixture('1.0.0'), next = await fixture('1.0.1'), future = await fixture('2.0.0', 2);
  await writeFile(catalogFile, first.catalog);
  let remote = next.catalog, payload = next.bytes;
  const options = { publicKey, catalogFile, directory, fetchPackage: async url => new Response(url === catalogUrl ? remote : payload) };
  const cli = createOfficialPluginStore(options), host = createOfficialPluginStore(options);
  await cli.importFile(first.archive);
  const checked = JSON.parse(await runPluginCommand(cli, ['check','--json']));
  assert.equal(checked[0].updateAvailable, true);
  assert.equal(host.current('mermaid').version, '1.0.0');
  remote = next.catalog.replace('1.0.1', '9.0.0');
  await assert.rejects(cli.check(), /签名/);
  assert.equal(host.list()[0].version, '1.0.1');
  remote = first.catalog;
  await assert.rejects(cli.check(), /过期/);
  remote = next.catalog;
  payload = Buffer.alloc(next.bytes.length);
  await assert.rejects(runPluginCommand(cli, ['update']), /校验/);
  assert.equal(await readFile(host.publicFile('mermaid','mermaid.min.js'),'utf8'), '/* 1.0.0 */');
  payload = next.bytes;
  await host.withPlugin('mermaid', () => assert.rejects(cli.install('mermaid', true), /正在处理任务/));
  await host.change('mermaid','disable');
  assert.match(await runPluginCommand(cli, ['update','mermaid']), /1.0.1/);
  assert.equal(host.list()[0].status,'disabled');
  await host.change('mermaid','enable');
  assert.equal(host.current('mermaid').version, '1.0.1');
  await assert.rejects(host.importFile(first.archive), /覆盖/);
  remote = future.catalog;
  assert.equal((await cli.check())[0].updateAvailable, false);
  assert.equal(createOfficialPluginStore(options).current('mermaid').version, '1.0.1');
  const offline = createOfficialPluginStore({ ...options, directory: path.join(root, 'offline') });
  await assert.rejects(offline.importFile(next.archive), /official-plugins.json/);
  await writeFile(path.join(root, 'official-plugins.json'), next.catalog);
  await offline.importFile(next.archive);
  assert.equal(offline.current('mermaid').version, '1.0.1');
  await writeFile(path.join(root, 'official-plugins.json'), future.catalog);
  await assert.rejects(offline.importFile(future.archive), /校验/);
  assert.equal(offline.current('mermaid').version, '1.0.1');
});

test('new signed search providers use the existing API online and offline, including after a cache reset', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-provider-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const catalogFile = path.join(root, 'base.json');
  const id = 'alternate-search', version = '1.0.0', filename = id + '-' + version + '.devkit-plugin';
  const archive = new JSZip();
  for (const file of ['worker.js', 'ort.wasm', 'ort.mjs','action-vectors.json',
    ...['config.json','tokenizer.json','tokenizer_config.json','onnx/model_quantized.onnx'].map(f => 'bge-small-zh-v1.5/' + f)])
    archive.file(file, 'fixture', { createFolders: false });
  archive.file('plugin.json', JSON.stringify({ id, version }));
  const bytes = await archive.generateAsync({ type: 'nodebuffer' });
  const item = { id, version, apiVersion: 2, kind: 'enhancement', capability: 'task-search-v1',
    platforms: ['all'], icon: 'search', category: 'intelligence', categoryName: '智能增强', categoryEn: 'Intelligence',
    name: '新搜索', nameEn: 'New search', filename, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  const other = { name: 'Mermaid', id: 'mermaid', version, size: 1, sha256: '0'.repeat(64), filename: 'mermaid-1.0.0.devkit-plugin' };
  await writeFile(catalogFile, signedCatalog(other));
  const catalog = signedCatalog(other, item, { ...item, id: 'future', filename: 'future-1.0.0.devkit-plugin', capability: 'unknown-v1' });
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
  await offline.importFile(path.join(root, filename));
  assert.equal(offline.searchProvider().id, id);
  await offline.change(id, 'disable');
  assert.equal(offline.searchProvider(), undefined);
  assert.match(await runPluginCommand(offline, ['uninstall', id]), /新搜索.*已卸载/);
  assert.equal(offline.list().length, 1);
});

test('tool plugins bind only their own tools and expose the worker only while enabled', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'devkit-tool-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const archive = new JSZip();
  archive.file('plugin.json', JSON.stringify({ id: 'excel', version: '1.0.0' }));
  archive.file('tool.js', '/* tool worker */');
  const bytes = await archive.generateAsync({ type: 'nodebuffer' });
  const item = {
    id: 'excel', name: '工作簿', nameEn: 'Excel', version: '1.0.0', filename: 'excel-1.0.0.devkit-plugin',
    category: 'data', categoryName: '数据', categoryEn: 'Data', icon: 'sheet', platforms: ['all'],
    apiVersion: 3, kind: 'tool', capability: 'tool-worker-v1', tools: ['excel-inspect'],
    size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
  };
  assert.ok(supportedPlugin(item));
  for (const changes of [{tools:['sqlite-inspect']}, {tools:[]}, {id:'other'}, {apiVersion:2}, {platforms:['linux-x64']}])
    assert.equal(supportedPlugin({ ...item, ...changes }), false);
  const catalogFile = path.join(folder, 'official-plugins.json'), offline = path.join(folder, item.filename);
  await writeFile(catalogFile, signedCatalog(item));
  await writeFile(offline, bytes);
  const store = createOfficialPluginStore({ publicKey, catalogFile, directory:path.join(folder,'plugins'), fetchPackage: async () => new Response(bytes) });
  for (const install of [() => store.install(item.id), () => store.importFile(offline)]) {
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
});
