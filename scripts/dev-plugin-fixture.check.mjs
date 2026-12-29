import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import JSZip from 'jszip';
import { fixtureCatalog } from './plugin-fixture.mjs';
const baseline=fixtureCatalog();
import { pluginBase, supportedPluginFor, validateCatalog } from '../server/plugin-catalog.mjs';
import { createOfficialPluginStore } from '../server/official-plugins.mjs';
import { sharedPluginSnapshot } from '../server/workspace-plugins.mjs';
import { pluginManifest, publicKey, signedCatalog } from './plugin-fixture.mjs';
import { prepareDevPlugins } from './dev-plugin-fixture.mjs';
import { createPluginServices } from '../server/plugin-services.mjs';
import { loadDevHost } from './dev-plugin-host.mjs';

async function fixture(t) {
  const sessionDir = await mkdtemp(path.join(tmpdir(), 'devkit-fixture-'));
  t.after(async () => {
    assert.equal(path.dirname(sessionDir), tmpdir());
    await rm(sessionDir, { recursive: true, force: true, maxRetries: 3 });
  });
  const buildDir = path.join(sessionDir, '源代码构建');
  await mkdir(buildDir);
  const catalog = (plugins, schema = 3) => writeFile(path.join(buildDir, 'dev-plugins.json'), JSON.stringify({ schema, type:'development', plugins }));
  async function pack(manifest, members) {
    const files = members.map(m=>Array.isArray(m)?m[0]:m);
    manifest.assets = {files,web:files.filter(name=>name==='ui.css')};
    const zip = new JSZip();
    zip.file('plugin.json', JSON.stringify(manifest));
    for (const member of members) {
      const [name, content] = Array.isArray(member) ? member : [member, 'fixture'];
      zip.file(name, content, { createFolders: false });
    }
    const bytes = await zip.generateAsync({ type: 'nodebuffer' });
    const filename = manifest.id + '-' + manifest.version + '.devkit-plugin';
    await writeFile(path.join(buildDir, filename), bytes);
    return { ...manifest, filename, url: pluginBase + filename, size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  const prepare = (ids, loadHost) => prepareDevPlugins({ ids, buildDir, sessionDir, loadHost, reference:baseline, referenceKey:publicKey });
  return { sessionDir, buildDir, pack, catalog, prepare };
}

test('each session imports a private copy with fresh keys and no release or network fallback', async t => {
  let lastKey;
  for (let i = 0; i < 2; i++) {
    const { pack, catalog, prepare, buildDir } = await fixture(t);
    const docs = await pack(pluginManifest('duo', '1.1.1'), ['ui.js', 'ui.css']);
    const echo = await pack(pluginManifest('echo', '1.1.0'), ['tool.js']);
    await catalog([docs, echo]);
    let store;
    const result = await prepare(['echo', 'duo'], async () => ({
      supportedPluginFor,
      createOfficialPluginStore: options => store = createOfficialPluginStore(options),
    }));
    assert.notEqual(result.publicKey, lastKey);
    lastKey = result.publicKey;
    assert.deepEqual(result.revisions, { duo: docs.sha256, echo: echo.sha256 });
    assert.equal(result.registry.workspaces.notes, 'duo');
    assert.equal(result.registry.tools['echo-inspect'], 'echo');
    assert.equal(result.registry.workspaces.panel, undefined);
    const signed = JSON.parse(await readFile(result.catalogFile, 'utf8'));
    assert.throws(() => validateCatalog(signed), /签名/);
    const entries = validateCatalog(signed, result.publicKey);
    assert.deepEqual(entries.find(item => item.id === 'panel'), validateCatalog(baseline,publicKey).find(item => item.id === 'panel'));
    await assert.rejects(store.install('panel'), /网络下载/);
    await assert.rejects(prepare(['echo', 'duo']), { code: 'EEXIST' });
    await writeFile(path.join(buildDir, echo.filename), 'another build');
    assert.equal((await readFile(path.join(result.packagesDir, echo.filename))).length, echo.size);
    assert.equal((await readFile(store.publicFile('echo', 'tool.js'), 'utf8')), 'fixture');
  }
});

test('rejects ambiguous selections, wrong metadata, extra archives and damaged packages before loading the host', async t => {
  const { pack, catalog, prepare, buildDir } = await fixture(t);
  const item = await pack(pluginManifest('echo', '1.1.0'), ['tool.js']);
  const run = () => prepare(['echo'], () => assert.fail('unexpected host load'));
  await catalog([item],1);
  await assert.rejects(run(), /dev-plugins.json/);
  await catalog([item]);
  await assert.rejects(prepare([]), /插件 ID/);
  await assert.rejects(prepare(['echo', 'echo']), /不重复/);
  await assert.rejects(prepare(['socket-driver-linux-x64']), /平台名/);
  await assert.rejects(prepare(['echo', 'panel']), /缺少.*panel/);
  await assert.rejects(prepare(['panel']), /未选择/);
  await catalog([item, item]);
  await assert.rejects(run(), /重复/);
  for (const [change, error] of [
    [{ filename: '../' + item.filename }, /文件名/],
    [{ url: 'https://example.com/file' }, /清单格式/],
    [{ apiVersion: 99 }, /不支持/],
    [{ platforms: ['linux-x64'] }, /接口/],
    [{ size: item.size + 1 }, /大小/],
    [{ sha256: '0'.repeat(64) }, /SHA-256/],
  ]) {
    const sample = await fixture(t);
    const copy = await sample.pack(pluginManifest('echo', '1.1.0'), ['tool.js']);
    await sample.catalog([{ ...copy, ...change }]);
    await assert.rejects(sample.prepare(['echo'], () => assert.fail('unexpected host load')), error);
  }
  await catalog([item]);
  await writeFile(path.join(buildDir, 'stale.devkit-plugin'), 'stale');
  await assert.rejects(run(), /多余/);
});

test('guards original ownership, core pages, native adapter contracts and duplicate full keys', async t => {
  const { catalog, prepare } = await fixture(t);
  function descriptor(id, base, contributes) {
    const filename = id + '-1.1.0.devkit-plugin';
    return { ...pluginManifest(base, '1.1.0', { id, contributes, tools: contributes.tools }), filename,
      url: pluginBase + filename, size: 1, sha256: '1'.repeat(64) };
  }
  const panel = (id, slot) => descriptor(id, 'panel', { workspaces: [slot] });
  const tool = (id, slot) => descriptor(id, 'echo', { tools: [slot] });
  for (const [items, error] of [
    [[panel('demo-panel', 'projects')], /core/],
    [[panel('demo-panel', 'plugins')], /core/],
    [[{...panel('demo-panel', 'articles'),logicalId:'duo'}], /conflicting contributions|duplicate platform/],
    [[panel('panel', 'other'), {...panel('demo-panel', 'panel'),logicalId:'panel'}], /conflicting contributions|duplicate platform/],
    [[tool('demo-upper', 'json')], /core/],
    [[{...tool('demo-upper', 'echo-inspect'),logicalId:'echo'}], /duplicate platform/],
    [[tool('demo-upper', 'shared-test'), {...tool('other', 'shared-test'),logicalId:'demo-upper'}], /duplicate platform/],
    [[descriptor('demo', 'panel', { workspaces: ['demo'], protocols: ['ssh'] })], /扩展点/],
    [[{...descriptor('demo', 'streamer', { protocols: ['streamer'] }), apiVersion:99}], /不支持/],
    [[descriptor('demo', 'echo', { tools: ['../query'] })], /无效/],
    [[descriptor('demo', 'echo', { tools: ['upper', 'upper'] })], /重复/],
  ]) {
    await catalog(items);
    await assert.rejects(prepare([...new Set(items.map(item => item.logicalId))]), error);
  }
});

test('real installer refuses a mismatched inner manifest even after verification of the archive digest', async t => {
  const { pack, catalog, prepare } = await fixture(t);
  const echo = await pack(pluginManifest('echo', '1.1.0', { contributes: { tools: ['other-tool'] } }), ['tool.js']);
  await catalog([{ ...echo, primaryEntry:'tools/'+echo.tools[0], contributes: { tools: echo.tools } }]);
  await assert.rejects(prepare(['echo']), /清单.*不匹配/);
});

test('unmodified release contracts register new signed workers, styled panels and expanded tools', async t => {
  const { pack, catalog, prepare } = await fixture(t);
  const upper = await pack(pluginManifest('echo', '1.0.0', {
    id: 'demo-upper', tools: ['demo-upper'], contributes: { tools: ['demo-upper'] },
  }), ['tool.js']);
  const panel = await pack(pluginManifest('panel', '1.0.0', {
    id: 'demo-panel', contributes: { workspaces: ['demo-panel'] },
  }), ['ui.js', 'ui.css']);
  const entry = { id: 'demo-upper', group: 'tools' };
  for (const desktop of [[{ ...entry, id: 'foreign' }], [{ ...entry, commands: ['bad\ncommand'] }],
    [{ ...entry, sample: 'a'.repeat(8193) }], [entry, entry]])
    assert.equal(supportedPluginFor({ ...upper, desktop }, 'win32-x64'), false);
  const duplicate = { ...upper, id: 'other', filename: 'other-1.0.0.devkit-plugin',
    url: pluginBase + 'other-1.0.0.devkit-plugin' };
  assert.throws(() => validateCatalog(JSON.parse(signedCatalog(upper, duplicate)), publicKey), /duplicate platform|重复声明入口/);
  const tools = ['echo-inspect', 'echo-preview'];
  const echo = await pack(pluginManifest('echo', '1.1.0', { tools, contributes: { tools } }), ['tool.js']);
  const updated = await pack(pluginManifest('panel', '1.1.0', { contributes: { workspaces: ['other-panel'] } }), ['ui.js', 'ui.css']);
  await catalog([upper, panel, echo, updated]);
  const result = await prepare(['demo-panel', 'demo-upper', 'echo', 'panel'], loadDevHost);
  assert.equal(result.registry.workspaces['demo-panel'], 'demo-panel');
  assert.equal(result.registry.workspaces['other-panel'], 'panel');
  assert.equal(result.registry.workspaces.panel, undefined);
  assert.deepEqual(result.registry.tools, { 'echo-inspect': 'echo', 'echo-preview': 'echo', 'demo-upper': 'demo-upper' });
  assert.equal(result.registry.workspaces.projects, 'core');
  assert.equal(supportedPluginFor(upper, 'win32-x64'), true);
  assert.equal(supportedPluginFor(panel, 'win32-x64'), true);
  assert.equal(supportedPluginFor(echo, 'win32-x64'), true);
  await assert.rejects(readFile(path.join(result.staging,'plugin-catalog-v3.json')),{code:'ENOENT'});
  assert.notDeepEqual(JSON.parse(await readFile(result.catalogFile,'utf8')),baseline);
});

test('installed metadata, styles and ownership follow a new panel across independent releases', async t => {
  const { pack, buildDir, sessionDir } = await fixture(t);
  const catalogFile = path.join(sessionDir, 'base.json');
  await writeFile(catalogFile, signedCatalog(validateCatalog(baseline,publicKey)[0]));
  const options = { catalogFile, publicKey, directory: path.join(sessionDir, 'isolated') };
  const store = createOfficialPluginStore(options);
  const install = async (id, version, label, files) => {
    const entry = { group: 'workspaces', id: 'external-slot', commands: [label] };
    const item = await pack(pluginManifest('panel', version, { id, desktop: [entry],
      contributes: { workspaces: [entry.id] } }), files);
    await writeFile(path.join(buildDir, 'plugin-catalog-v3.json'), signedCatalog(item));
    await store.importFile(path.join(buildDir, item.filename));
  };
  const id = 'independent';
  await install(id, '1.0.0', 'first', ['ui.js', 'ui.css']);
  assert.deepEqual(createOfficialPluginStore(options).snapshot().desktop[0].commands, ['first']);
  assert.deepEqual(store.snapshot().styles, [id]);
  assert.ok(store.publicFile(id, 'ui.css'));
  assert.throws(() => store.publicFile(id, 'plugin.json'));
  assert.equal(sharedPluginSnapshot(store, {}).registry.workspaces['external-slot'], undefined);
  await install('second', '1.0.0', 'other', ['ui.js']);
  const routes = store.snapshot().registry;
  assert.equal(routes.workspaces['external-slot'],undefined);
  for (const owner of [id,'second']) {
    const key = 'suyh1/' + owner + '/workspaces/external-slot';
    assert.equal(routes.workspaces[key],owner);
    assert.deepEqual(routes.entries[key],{provider:owner,route:key});
  }
  await store.change('second','uninstall');
  await store.change(id, 'disable');
  assert.deepEqual(store.snapshot().desktop, []);
  await install(id, '1.1.0', 'second', ['ui.js']);
  assert.deepEqual(store.snapshot().desktop, []);
  await store.change(id, 'enable');
  assert.deepEqual(store.snapshot().desktop[0].commands, ['second']);
  assert.deepEqual(store.snapshot().styles, []);
  assert.throws(() => store.publicFile(id, 'ui.css'));
  await store.change(id, 'uninstall');
  assert.equal(store.snapshot().registry.workspaces['external-slot'], undefined);
  await install('second', '1.0.0', 'other', ['ui.js']);
  // The tombstone prevents old links from ever transferring to the second package.
  assert.equal(store.snapshot().registry.workspaces['external-slot'], undefined);
  assert.equal(store.snapshot().registry.workspaces['suyh1/second/workspaces/external-slot'], 'second');
});

test('development signing verifies full routes for two same-named tools and a new protocol provider',async t=>{
  const {pack,catalog,prepare}=await fixture(t);
  const ids=['alpha-fixture','beta-fixture'];
  const rows=[];
  for(const id of ids) rows.push(await pack(pluginManifest('echo','1.0.0',{
    id,tools:['show-sample'],contributes:{tools:['show-sample']},
  }),['tool.js']));
  rows.push(await pack(pluginManifest('streamer','1.0.0',{id:'new-driver',contributes:{protocols:['new-stream']}}),['server/driver.mjs']));
  await catalog(rows);
  const {registry}=await prepare([...ids,'new-driver']);
  assert.equal(registry.tools['show-sample'],undefined);
  for (const id of ids) assert.equal(registry.tools['suyh1/'+id+'/tools/show-sample'],id);
  assert.equal(registry.protocols['new-stream'],'new-driver');
});

test('logical multi-platform IDs require every target and install one local driver and all remote runtimes', async t => {
  const { pack, catalog, prepare } = await fixture(t);
  const targets = [];
  for (const item of validateCatalog(baseline,publicKey).filter(p => ['driver', 'runtime'].includes(p.kind))) {
    const files = item.kind === 'runtime' ? ['runtime.gz'] : ['server/driver.mjs', 'server/serial.cjs', 'server/binding.node'];
    if (item.kind === 'driver' && item.id.includes('-linux-')) files.push('server/binding-musl.node');
    targets.push(await pack(pluginManifest(item.id, item.version), files));
  }
  const ids = ['socket-driver', 'agent-runtime'];
  await catalog(targets.slice(1));
  await assert.rejects(prepare(ids), /缺少插件/);
  await catalog(targets);
  const driver = 'socket-driver-' + process.platform + '-' + process.arch;
  if (!targets.some(item => item.id === driver)) return assert.rejects(prepare(ids), /当前平台/);
  const { plugins, allPackages } = await prepare(ids);
  assert.equal(allPackages.length, 7);
  assert.deepEqual(plugins.filter(p => p.kind === 'driver').map(p => p.id), [driver]);
  assert.equal(plugins.filter(p => p.kind === 'runtime').length, 3);
});

test('a signed service can add a private backend, rotate, and retire without a host registration', async t => {
  const { pack, buildDir, sessionDir } = await fixture(t);
  const catalogFile = path.join(sessionDir, 'base.json');
  await writeFile(catalogFile, signedCatalog(validateCatalog(baseline,publicKey)[0]));
  const store = createOfficialPluginStore({ catalogFile, publicKey, directory: path.join(sessionDir, 'isolated') });
  const section = 'custom-panel', id = 'dynamic-test';
  const events = async () => (await readFile(path.join(sessionDir, 'lifecycle.log'), 'utf8')).trim().split(',').filter(Boolean);
  async function install(version, corrupt = false) {
    const source = `export function register() {
      return { open: async ({ directory }) => {
        const record = value => process.getBuiltinModule('node:fs').appendFileSync(process.getBuiltinModule('node:path').join(directory, 'lifecycle.log'), value + ',');
        const version = '${version}';
        record('open:' + version);
        return { request: () => version, close: () => record('close:' + version) };
      } };
    }`;
    const digest = createHash('sha256').update(source).digest('hex');
    const item = await pack(pluginManifest('panel', version, { id, contributes: { workspaces: [section] },
      permissions: [{ id: 'view', label: '查看', risk: 'read' }],
      actions: [{ entry: 'workspaces/' + section, id: 'get', permission: 'view', surfaces: ['service', 'desktop'],
        maxBytes: 64, scope: 'shared', write: false }],
      service: { version: 1, digest } }), ['ui.js', ['server/service.mjs', corrupt ? source + ' ' : source]]);
    await writeFile(path.join(buildDir, 'plugin-catalog-v3.json'), signedCatalog(item));
    await store.importFile(path.join(buildDir, item.filename));
  }
  // Use a second reader with notifications suppressed to exercise synchronous
  // visibility independently of the watcher's platform-specific delay.
  const reader = createOfficialPluginStore({ catalogFile, publicKey, directory: store.directory });
  const observer = createPluginServices({
    plugins: { ...reader, onChange: () => () => {} }, directory: sessionDir,
  });
  t.after(() => observer.close());
  observer.start();
  assert.equal(observer.supports(section), false);
  const runtime = createPluginServices({ plugins: store, directory: sessionDir });
  t.after(() => runtime.close());
  runtime.start();
  assert.equal(runtime.supports(section), false);
  await assert.rejects(install('1.0.0', true), /签名/);
  await install('1.0.0');
  assert.equal(observer.registry().workspaces[section], id);
  assert.throws(() => store.publicFile(id, 'server/service.mjs'));
  assert.equal(runtime.publicRoute(section), false);
  assert.deepEqual(await Promise.all([runtime.call(section, 'get'), runtime.call(section, 'get')]), ['1.0.0','1.0.0']);
  assert.deepEqual(await events(), ['open:1.0.0']);
  assert.equal(await runtime.guest({ section, services: {}, json: status => status }), 404);
  await install('1.1.0');
  assert.deepEqual(await runtime.desktop(section, 'get'), { data: '1.1.0' });
  await store.change(id, 'disable');
  assert.equal(observer.registry().workspaces[section], undefined);
  await assert.rejects(runtime.call(section, 'get'), { status: 404 });
  await store.change(id, 'enable');
  assert.equal(observer.registry().workspaces[section], id);
  assert.equal(await runtime.call(section, 'get'), '1.1.0');
  await store.change(id, 'uninstall');
  assert.equal(observer.registry().workspaces[section], undefined);
  await runtime.close();
  assert.deepEqual(await events(), ['open:1.0.0','close:1.0.0','open:1.1.0','close:1.1.0','open:1.1.0','close:1.1.0']);
});
