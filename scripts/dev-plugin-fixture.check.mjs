import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import JSZip from 'jszip';
import baseline from '../test/fixtures/v1-signed.json' with { type: 'json' };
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
  const catalog = plugins => writeFile(path.join(buildDir, 'dev-plugins.json'), JSON.stringify({ schema: 1, plugins }));
  async function pack(manifest, members) {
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
  const prepare = (ids, loadHost) => prepareDevPlugins({ ids, buildDir, sessionDir, loadHost, reference:baseline });
  return { sessionDir, buildDir, pack, catalog, prepare };
}

test('each session imports a private copy with fresh keys and no release or network fallback', async t => {
  let lastKey;
  for (let i = 0; i < 2; i++) {
    const { pack, catalog, prepare, buildDir } = await fixture(t);
    const docs = await pack(pluginManifest('documents', '1.1.1'), ['ui.js', 'ui.css']);
    const excel = await pack(pluginManifest('excel', '1.1.0'), ['tool.js']);
    await catalog([docs, excel]);
    let store;
    const result = await prepare(['excel', 'documents'], async () => ({
      supportedPluginFor,
      createOfficialPluginStore: options => store = createOfficialPluginStore(options),
    }));
    assert.notEqual(result.publicKey, lastKey);
    lastKey = result.publicKey;
    assert.deepEqual(result.revisions, { documents: docs.sha256, excel: excel.sha256 });
    assert.equal(result.registry.workspaces.knowledge, 'documents');
    assert.equal(result.registry.tools['excel-inspect'], 'excel');
    assert.equal(result.registry.workspaces.git, undefined);
    const signed = JSON.parse(await readFile(result.catalogFile, 'utf8'));
    assert.throws(() => validateCatalog(signed), /签名/);
    const entries = validateCatalog(signed, result.publicKey);
    assert.deepEqual(entries.find(item => item.id === 'git'), baseline.plugins.find(item => item.id === 'git'));
    await assert.rejects(store.install('git'), /网络下载/);
    await assert.rejects(prepare(['excel', 'documents']), { code: 'EEXIST' });
    await writeFile(path.join(buildDir, excel.filename), 'another build');
    assert.equal((await readFile(path.join(result.packagesDir, excel.filename))).length, excel.size);
    assert.equal((await readFile(store.publicFile('excel', 'tool.js'), 'utf8')), 'fixture');
  }
});

test('rejects ambiguous selections, wrong metadata, extra archives and damaged packages before loading the host', async t => {
  const { pack, catalog, prepare, buildDir } = await fixture(t);
  const item = await pack(pluginManifest('excel', '1.1.0'), ['tool.js']);
  const run = () => prepare(['excel'], () => assert.fail('unexpected host load'));
  await catalog([item]);
  await assert.rejects(prepare([]), /插件 ID/);
  await assert.rejects(prepare(['excel', 'excel']), /不重复/);
  await assert.rejects(prepare(['serial-driver-linux-x64']), /平台名/);
  await assert.rejects(prepare(['excel', 'git']), /缺少.*git/);
  await assert.rejects(prepare(['git']), /未选择/);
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
    const copy = await sample.pack(pluginManifest('excel', '1.1.0'), ['tool.js']);
    await sample.catalog([{ ...copy, ...change }]);
    await assert.rejects(sample.prepare(['excel'], () => assert.fail('unexpected host load')), error);
  }
  await catalog([item]);
  await writeFile(path.join(buildDir, 'stale.devkit-plugin'), 'stale');
  await assert.rejects(run(), /多余/);
});

test('guards original ownership, core pages, native adapters and duplicate new slots', async t => {
  const { catalog, prepare } = await fixture(t);
  function descriptor(id, base, contributes) {
    const filename = id + '-1.1.0.devkit-plugin';
    return { ...pluginManifest(base, '1.1.0', { id, contributes, tools: contributes.tools }), filename,
      url: pluginBase + filename, size: 1, sha256: '1'.repeat(64) };
  }
  const panel = (id, slot) => descriptor(id, 'git', { workspaces: [slot] });
  const tool = (id, slot) => descriptor(id, 'excel', { tools: [slot] });
  for (const [items, error] of [
    [[panel('demo-panel', 'projects')], /core/],
    [[panel('demo-panel', 'plugins')], /core/],
    [[panel('demo-panel', 'dev-docs')], /documents/],
    [[panel('git', 'other'), panel('demo-panel', 'git')], /已由 git/],
    [[tool('demo-upper', 'json')], /core/],
    [[tool('demo-upper', 'excel-inspect')], /excel/],
    [[tool('demo-upper', 'shared-test'), tool('other', 'shared-test')], /已由 demo-upper/],
    [[descriptor('demo', 'git', { workspaces: ['demo'], protocols: ['ssh'] })], /扩展点/],
    [[descriptor('demo', 'telnet', { protocols: ['telnet'] })], /不支持/],
    [[descriptor('demo', 'excel', { tools: ['../query'] })], /无效/],
    [[descriptor('demo', 'excel', { tools: ['upper', 'upper'] })], /重复/],
  ]) {
    await catalog(items);
    await assert.rejects(prepare(items.map(item => item.id)), error);
  }
});

test('real installer refuses a mismatched inner manifest even after verification of the archive digest', async t => {
  const { pack, catalog, prepare } = await fixture(t);
  const excel = await pack(pluginManifest('excel', '1.1.0', { contributes: { tools: ['other-tool'] } }), ['tool.js']);
  await catalog([{ ...excel, contributes: { tools: excel.tools } }]);
  await assert.rejects(prepare(['excel']), /清单.*不匹配/);
});

test('unmodified release contracts register new signed workers, styled panels and expanded tools', async t => {
  const { pack, catalog, prepare } = await fixture(t);
  const upper = await pack(pluginManifest('excel', '1.0.0', {
    id: 'demo-upper', tools: ['demo-upper'], contributes: { tools: ['demo-upper'] },
  }), ['tool.js']);
  const panel = await pack(pluginManifest('git', '1.0.0', {
    id: 'demo-panel', contributes: { workspaces: ['demo-panel'] },
  }), ['ui.js', 'ui.css']);
  const entry = { id: 'demo-upper', group: 'tools' };
  for (const desktop of [[{ ...entry, id: 'foreign' }], [{ ...entry, commands: ['bad\ncommand'] }],
    [{ ...entry, sample: 'a'.repeat(8193) }], [entry, entry]])
    assert.equal(supportedPluginFor({ ...upper, desktop }, 'win32-x64'), false);
  const duplicate = { ...upper, id: 'other', filename: 'other-1.0.0.devkit-plugin',
    url: pluginBase + 'other-1.0.0.devkit-plugin' };
  assert.throws(() => validateCatalog(JSON.parse(signedCatalog(upper, duplicate)), publicKey), /重复声明入口/);
  const tools = ['excel-inspect', 'excel-preview'];
  const excel = await pack(pluginManifest('excel', '1.1.0', { tools, contributes: { tools } }), ['tool.js']);
  const git = await pack(pluginManifest('git', '1.1.0', { contributes: { workspaces: ['other-git'] } }), ['ui.js', 'ui.css']);
  await catalog([upper, panel, excel, git]);
  const result = await prepare(['demo-panel', 'demo-upper', 'excel', 'git'], loadDevHost);
  assert.equal(result.registry.workspaces['demo-panel'], 'demo-panel');
  assert.equal(result.registry.workspaces['other-git'], 'git');
  assert.equal(result.registry.workspaces.git, undefined);
  assert.deepEqual(result.registry.tools, { 'excel-inspect': 'excel', 'excel-preview': 'excel', 'demo-upper': 'demo-upper' });
  assert.equal(result.registry.workspaces.projects, 'core');
  assert.equal(supportedPluginFor(upper, 'win32-x64'), true);
  assert.equal(supportedPluginFor(panel, 'win32-x64'), true);
  assert.equal(supportedPluginFor(excel, 'win32-x64'), true);
  await assert.rejects(readFile(path.join(result.staging,'official-plugins.json')),{code:'ENOENT'});
  assert.notDeepEqual(JSON.parse(await readFile(result.catalogFile,'utf8')),baseline);
});

test('installed metadata, styles and ownership follow a new panel across independent releases', async t => {
  const { pack, buildDir, sessionDir } = await fixture(t);
  const catalogFile = path.join(sessionDir, 'base.json');
  await writeFile(catalogFile, signedCatalog(baseline.plugins[0]));
  const options = { catalogFile, publicKey, directory: path.join(sessionDir, 'isolated') };
  const store = createOfficialPluginStore(options);
  const install = async (id, version, label, files) => {
    const entry = { group: 'workspaces', id: 'external-slot', commands: [label] };
    const item = await pack(pluginManifest('git', version, { id, desktop: [entry],
      contributes: { workspaces: [entry.id] } }), files);
    await writeFile(path.join(buildDir, 'official-plugins.json'), signedCatalog(item));
    await store.importFile(path.join(buildDir, item.filename));
  };
  const id = 'independent';
  await install(id, '1.0.0', 'first', ['ui.js', 'ui.css']);
  assert.deepEqual(createOfficialPluginStore(options).snapshot().desktop[0].commands, ['first']);
  assert.deepEqual(store.snapshot().styles, [id]);
  assert.ok(store.publicFile(id, 'ui.css'));
  assert.throws(() => store.publicFile(id, 'plugin.json'));
  assert.equal(sharedPluginSnapshot(store, {}).registry.workspaces['external-slot'], undefined);
  await assert.rejects(install('second', '1.0.0', 'other', ['ui.js']), /入口/);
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
  assert.equal(store.snapshot().registry.workspaces['external-slot'], 'second');
});

test('logical multi-platform IDs require every target and install one local driver and all remote runtimes', async t => {
  const { pack, catalog, prepare } = await fixture(t);
  const targets = [];
  for (const item of baseline.plugins.filter(p => ['driver', 'runtime'].includes(p.kind))) {
    const files = item.kind === 'runtime' ? ['runtime.gz'] : ['server/driver.mjs', 'server/serial.cjs', 'server/binding.node'];
    if (item.kind === 'driver' && item.id.includes('-linux-')) files.push('server/binding-musl.node');
    targets.push(await pack(pluginManifest(item.id, item.version), files));
  }
  const ids = ['serial-driver', 'ssh-node'];
  await catalog(targets.slice(1));
  await assert.rejects(prepare(ids), /缺少插件/);
  await catalog(targets);
  const driver = 'serial-driver-' + process.platform + '-' + process.arch;
  if (!targets.some(item => item.id === driver)) return assert.rejects(prepare(ids), /当前平台/);
  const { plugins, allPackages } = await prepare(ids);
  assert.equal(allPackages.length, 7);
  assert.deepEqual(plugins.filter(p => p.kind === 'driver').map(p => p.id), [driver]);
  assert.equal(plugins.filter(p => p.kind === 'runtime').length, 3);
});

test('a signed service can add a private backend, rotate, and retire without a host registration', async t => {
  const { pack, buildDir, sessionDir } = await fixture(t);
  const catalogFile = path.join(sessionDir, 'base.json');
  await writeFile(catalogFile, signedCatalog(baseline.plugins[0]));
  const store = createOfficialPluginStore({ catalogFile, publicKey, directory: path.join(sessionDir, 'isolated') });
  const section = 'custom-panel', id = 'dynamic-test', events = [];
  async function install(version, corrupt = false) {
    const source = `export function register() {
      return { open: async ({ managers }) => {
        const version = '${version}';
        managers.record('open:' + version);
        return { request: () => version, close: () => managers.record('close:' + version) };
      } };
    }`;
    const digest = createHash('sha256').update(source).digest('hex');
    const item = await pack(pluginManifest('git', version, { id, contributes: { workspaces: [section] },
      service: { version: 1, digest } }), ['ui.js', ['server/service.mjs', corrupt ? source + ' ' : source]]);
    await writeFile(path.join(buildDir, 'official-plugins.json'), signedCatalog(item));
    await store.importFile(path.join(buildDir, item.filename));
  }
  const runtime = createPluginServices({ plugins: store, directory: sessionDir, managers: { record: x => events.push(x) } });
  t.after(() => runtime.close());
  runtime.start();
  assert.equal(runtime.supports(section), false);
  await assert.rejects(install('1.0.0', true), /签名/);
  await install('1.0.0');
  assert.throws(() => store.publicFile(id, 'server/service.mjs'));
  assert.equal(runtime.publicRoute(section), false);
  assert.deepEqual(await Promise.all([runtime.call(section), runtime.call(section)]), ['1.0.0','1.0.0']);
  assert.deepEqual(events, ['open:1.0.0']);
  assert.equal(await runtime.guest({ section, services: {}, json: status => status }), 404);
  await install('1.1.0');
  assert.deepEqual(await runtime.desktop(section, 'get'), { data: '1.1.0' });
  await store.change(id, 'disable');
  await assert.rejects(runtime.call(section), { status: 404 });
  await store.change(id, 'enable');
  assert.equal(await runtime.call(section), '1.1.0');
  await store.change(id, 'uninstall');
  await runtime.close();
  assert.deepEqual(events, ['open:1.0.0','close:1.0.0','open:1.1.0','close:1.1.0','open:1.1.0','close:1.1.0']);
});
