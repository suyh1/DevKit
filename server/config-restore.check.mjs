import { fixture as serviceFixture, serviceTest } from '../scripts/service-fixture.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { saveConfigArchive, configRestoreDirectory, inventoryName, inventoryLimit } from './config-archive.mjs';
import { applyConfigRestore, cancelConfigRestore, pendingConfigRestore, prepareConfigRestore, readRestoredPlugins } from './config-restore.mjs';
import { mockFixture } from '../scripts/service-fixture.mjs';
const { createCronManager } = await serviceFixture('cron-jobs');
const { createKnowledgeBase } = await serviceFixture('documents');
import { compareRestoredPlugins } from '../shared/plugin-recovery.mjs';
import { publicKey, signedCatalog, pluginManifest } from '../scripts/plugin-fixture.mjs';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { acquireProjectLock } from './project-lock.mjs';
const { createTodoPluginHost } = await serviceFixture('project-todos');

const signedPackages = process.env.DEVKIT_TEST_PLUGINS === '1';

async function pluginMigration(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-plugin-restore-'));
  const source = path.join(root, 'desktop', 'configs'), target = path.join(root, 'service', 'configs');
  const zip = path.join(root, 'DevKit-configs.zip');
  const opened = [];
  t.after(async () => {
    for (const resource of opened) await resource.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const store = directory => createOfficialPluginStore({
    directory, catalogFile: fileURLToPath(new URL('../test/fixtures/v1-signed.json', import.meta.url)),
    fetchPackage: () => assert.fail('restoring configs must not download plugins'),
  });
  const desktop = store(path.join(root, 'desktop', 'official-plugins')), service = store(target + '.plugins');
  const library = path.join(root, 'desktop-media');
  await mkdir(library);
  await desktop.setOfflineFolder(library);
  async function install(plugins, ...ids) {
    const { testPackage } = await import('../scripts/test-plugins.mjs');
    for (const id of ids) await plugins.importFile(await testPackage(id));
  }
  async function restore(files) {
    const records = desktop.list().filter(item => item.installedVersion).map(item => ({
      id: item.id, version: item.installedVersion, enabled: item.status === 'enabled',
    }));
    await saveConfigArchive(source, zip, desktop);
    const archive = await JSZip.loadAsync(await readFile(zip));
    assert.deepEqual(Object.values(archive.files).filter(entry => !entry.dir).map(entry => entry.name).sort(),
      [...files, inventoryName].map(file => 'configs/' + file).sort());
    assert.deepEqual(JSON.parse(await archive.file('configs/' + inventoryName).async('text')), { schema: 1, plugins: records });
    const pending = await prepareConfigRestore(target, zip, service);
    assert.equal(pending.files, files.length);
    assert.deepEqual(pending.pluginInventory, records);
    assert.deepEqual((await pending.queue()).pluginInventory, records);
    assert.deepEqual((await pendingConfigRestore(target)).pluginInventory, records);
    assert.deepEqual(await readRestoredPlugins(target), {});
    assert.deepEqual((await applyConfigRestore(target, service)).pluginInventory, records);
    assert.deepEqual(await readRestoredPlugins(target), { pluginInventory: records });
    await assert.rejects(readFile(path.join(target, inventoryName)), { code: 'ENOENT' });
    if (process.platform !== 'win32') assert.equal((await stat(path.join(target, configRestoreDirectory, inventoryName))).mode & 0o777, 0o600);
    for (const file of files) assert.deepEqual(await readFile(path.join(target, file)), await readFile(path.join(source, file)));
    assert.equal(await service.offlineFolder(), '');
    assert.ok(service.list().every(item => item.status === 'available'));
    await assert.rejects(readdir(service.directory), { code: 'ENOENT' });
  }
  return { source, target, desktop, service, install, restore, track(resource) { opened.push(resource); return resource; } };
}

serviceTest('configs ZIP retains document history and job settings without starting overdue jobs on a host missing the plugins', async t => {
  const { source, target, desktop, service, install, restore, track } = await pluginMigration(t);
  if (signedPackages) await install(desktop, 'documents', 'cron-jobs');
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-01-01T00:00:00Z') });
  const docs = await createKnowledgeBase(source);
  const first = await docs.request('create', { title: '服务交接', body: '初稿' });
  const edited = await docs.request('save', { ...first, body: '交接完成' });
  const cron = await createCronManager(source, desktop);
  let original;
  try {
    const task = { schedule: '* * * * *', command: 'echo ready', timezone: 'UTC' };
    await cron.request('upsert', { ...task, name: '暂不执行', enabled: false });
    original = await cron.request('upsert', { ...task, name: '巡检', enabled: true });
  } finally { await cron.close(); }
  await restore(['planning/knowledge.json', 'cron-jobs/state.json']);
  const restored = track(await createCronManager(target, service));
  assert.equal(restored.pausedJobCount, 1);
  t.mock.timers.tick(180_000);
  assert.deepEqual(await restored.request('get'), original);
  const library = await createKnowledgeBase(target);
  assert.deepEqual(await library.request('list'), [edited]);
  assert.equal((await library.request('history', edited))[0].body, first.body);
  if (signedPackages) {
    await install(service, 'documents', 'cron-jobs');
    assert.deepEqual(await service.withPlugin('documents', () => library.request('list')), [edited]);
    assert.equal(restored.pausedJobCount, 0);
    t.mock.timers.tick(1000);
    const { jobs, history } = await restored.request('get');
    assert.deepEqual(jobs, [{ ...original.jobs[0], nextRunAt: '2026-01-01T00:04:00.000Z' }, original.jobs[1]]);
    assert.deepEqual(history, []);
  }
});

serviceTest('signed todo and Mock packages reopen migrated records after a separate installation on the new host', {
  skip: !signedPackages,
}, async t => {
  const { source, target, desktop, service, install, restore, track } = await pluginMigration(t);
  await install(desktop, 'project-todos', 'mock-data');
  const todos = track(createTodoPluginHost(source, desktop));
  const { documents } = await todos.request('create', { name: '迁移核对', body: '☐ 确认目标主机' });
  await desktop.change('project-todos', 'disable');
  const collab = track(await mockFixture(source, desktop));
  const mock = await collab.request('mock', 'create', {
    name: '订单详情', method: 'GET', path: '/orders/:id', published: true, active: 0,
    scenarios: [{ name: '已创建', status: 200, delay: 0, body: '{"created":true}', format: 'json' }],
  });
  await restore(['planning/todo-lists.json', 'collaboration/mock.json']);
  const targetTodos = track(createTodoPluginHost(target, service));
  const targetCollab = track(await mockFixture(target, service));
  assert.throws(() => targetTodos.request('get'), { status: 404 });
  await assert.rejects(targetCollab.request('mock', 'list'), { status: 404 });
  await install(service, 'project-todos', 'mock-data');
  assert.equal(desktop.has('project-todos'), false);
  assert.equal(targetTodos.available, true);
  assert.deepEqual((await targetTodos.request('get')).documents, documents);
  const reopened = await targetCollab.request('mock', 'read', { id: mock.id });
  assert.equal(reopened.key, mock.key);
  assert.deepEqual(reopened.scenarios, mock.scenarios);
});

async function fixture(t) {
  const parent = await mkdtemp(path.join(tmpdir(), 'devkit-restore-test-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const source = path.join(parent, 'source');
  const destination = path.join(parent, 'target');
  const zip = path.join(parent, 'DevKit-configs.zip');
  await mkdir(path.join(source, 'projects', 'empty'), { recursive: true });
  await writeFile(path.join(source, 'projects', '配置信息.json'), '{"message":"测试"}');
  await writeFile(path.join(source, 'second.txt'), 'second');
  await mkdir(path.join(source, configRestoreDirectory));
  await writeFile(path.join(source, configRestoreDirectory, 'older-backup.txt'), 'excluded');
  await saveConfigArchive(source, zip);
  await mkdir(destination);
  await writeFile(path.join(destination, 'original.txt'), 'original');
  return { source, destination, zip, parent };
}

test('nested stores and offline assets stay outside the ZIP while unresolved inventory survives a second backup', async t => {
  const { source, destination, zip, parent } = await fixture(t);
  const directory = path.join(source, 'custom', 'installed'), media = path.join(source, 'offline');
  await mkdir(path.join(directory, 'documents', 'build'), { recursive: true });
  await writeFile(path.join(directory, 'documents', 'build', 'ui.js'), 'plugin');
  await writeFile(path.join(directory, '.offline-source.json'), 'private path');
  await writeFile(path.join(directory, 'documents.json'), 'private settings');
  await mkdir(path.join(media, 'other', 'nested'), { recursive: true });
  await writeFile(path.join(media, 'other', 'nested', 'copy.DEVKIT-PLUGIN'), 'package');
  await writeFile(path.join(media, 'other', 'official-plugins.json'), 'catalog');
  await writeFile(path.join(media, 'notes.txt'), 'ordinary document');
  await writeFile(path.join(source, 'custom', 'keep.json'), '{}');
  // A junction or an aliased temporary directory may not match the physical configs path.
  const alias = path.join(parent, 'media-alias');
  await symlink(media, alias, 'junction');
  const first = { directory, offlineFolder: async () => alias, list: () => [
    { id: 'documents', version: '1.0.8', installedVersion: '1.0.1', status: 'disabled' },
    { id: 'mock-data', installedVersion: '1.0.0', status: 'enabled' },
    { id: 'relay', status: 'available' },
    { id: 'whiteboard', installedVersion: '1.0.0', status: 'incompatible' },
  ] };
  await saveConfigArchive(source, zip, first);
  const archive = await JSZip.loadAsync(await readFile(zip));
  assert.deepEqual(Object.keys(archive.files).filter(file => /\/installed\/|\.devkit-plugin$|official-plugins\.json$/i.test(file)), []);
  const nested = { directory: path.join(destination, 'nested', 'plugins') };
  await assert.rejects(prepareConfigRestore(destination, zip, nested), /分开放置/);
  const linked = path.join(destination, 'linked');
  await symlink(directory, linked, 'junction');
  await assert.rejects(prepareConfigRestore(destination, zip, { directory: linked }), /分开放置/);
  await rm(linked);
  const second = { directory: destination + '.plugins', list: () => [
    { id: 'documents', installedVersion: '1.0.3', status: 'enabled' },
  ] };
  const prepared = await prepareConfigRestore(destination, zip, second);
  const unresolved = { id: 'whiteboard', version: '1.0.0', enabled: null, incompatible: true };
  assert.match(prepared.pluginWarning, /清单不完整/);
  assert.deepEqual(prepared.pluginInventory, [
    { id: 'documents', version: '1.0.1', enabled: false }, { id: 'mock-data', version: '1.0.0', enabled: true }, unresolved,
  ]);
  await prepared.queue();
  await assert.rejects(applyConfigRestore(destination, nested), /分开放置/);
  assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
  assert.deepEqual((await applyConfigRestore(destination, second)).pluginInventory, prepared.pluginInventory);
  assert.equal(await readFile(path.join(destination, 'offline', 'notes.txt'), 'utf8'), 'ordinary document');
  assert.equal(await readFile(path.join(destination, 'custom', 'keep.json'), 'utf8'), '{}');
  const again = path.join(parent, 'again.zip');
  await saveConfigArchive(destination, again, second);
  const reexported = await JSZip.loadAsync(await readFile(again));
  assert.deepEqual(JSON.parse(await reexported.file('configs/' + inventoryName).async('text')), { schema: 1, warning: true, plugins: [
    { id: 'documents', version: '1.0.3', enabled: true }, { id: 'mock-data', version: '1.0.0', enabled: true }, unresolved,
  ] });
});

async function inventoryArchive(file, content, withData = true) {
  const archive = new JSZip();
  const configs = archive.folder('configs');
  configs.file(inventoryName, content);
  if (withData) configs.file('planning/knowledge.json', 'ordinary data');
  await writeFile(file, await archive.generateAsync({ type: 'nodebuffer' }));
}

test('inventory rows are bounded, deduplicated, sanitized and cleared on the next legacy restore', async t => {
  const { destination, zip, parent } = await fixture(t);
  const file = path.join(parent, 'with-inventory.zip');
  const good = { id: 'documents', version: '1.0.3', enabled: false };
  await inventoryArchive(file, JSON.stringify({ schema: 1, plugins: [
    { ...good, name: 'untrusted label', url: 'https://example.invalid/ignored' }, { ...good, enabled: true },
    { ...good, id: '../escape' }, { ...good, id: 'a'.repeat(65) }, { ...good, id: 'relay', enabled: 1 },
    { ...good, id: 'cron-jobs', version: 'latest' }, null,
  ] }));
  const prepared = await prepareConfigRestore(destination, file);
  assert.deepEqual(prepared.pluginInventory, [good]);
  assert.match(prepared.pluginWarning, /插件清单/);
  const expected = { pluginInventory: [good], pluginWarning: prepared.pluginWarning };
  assert.equal((await prepared.queue()).pluginWarning, prepared.pluginWarning);
  assert.equal((await pendingConfigRestore(destination)).pluginWarning, prepared.pluginWarning);
  assert.equal((await applyConfigRestore(destination)).pluginWarning, prepared.pluginWarning);
  assert.deepEqual(await readRestoredPlugins(destination), expected);
  const legacy = await prepareConfigRestore(destination, zip);
  assert.ok(!Object.hasOwn(legacy, 'pluginInventory'));
  await legacy.queue();
  assert.deepEqual(await readRestoredPlugins(destination), expected);
  await applyConfigRestore(destination);
  assert.deepEqual(await readRestoredPlugins(destination), {});
});

test('invalid inventories only warn, and inventory-only ZIPs cannot replace business data', async t => {
  const { destination, zip } = await fixture(t);
  await inventoryArchive(zip, '{"schema":1,"plugins":[]}', false);
  await assert.rejects(prepareConfigRestore(destination, zip), /configs ZIP/);
  assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
  for (const content of ['{', '{"schema":2,"plugins":[]}', '{"schema":1,"plugins":{}}',
    JSON.stringify({ schema: 1, plugins: Array(1025).fill(null) }), Buffer.alloc(inventoryLimit + 1)]) {
    await inventoryArchive(zip, content);
    const prepared = await prepareConfigRestore(destination, zip);
    assert.equal(prepared.files, 1);
    assert.equal(prepared.pluginInventory, undefined);
    assert.match(prepared.pluginWarning, /插件清单/);
    await prepared.queue();
    await applyConfigRestore(destination);
    assert.deepEqual(await readRestoredPlugins(destination), { pluginWarning: prepared.pluginWarning });
    assert.equal(await readFile(path.join(destination, 'planning', 'knowledge.json'), 'utf8'), 'ordinary data');
  }
});

test('restores an exported ZIP after shutdown and keeps the old files', async t => {
  const { destination, zip } = await fixture(t);
  const prepared = await prepareConfigRestore(destination, zip);
  t.after(prepared.discard);
  await prepared.queue();
  assert.equal((await pendingConfigRestore(destination)).files, 2);
  assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
  const unlock = await acquireProjectLock(destination);
  await assert.rejects(applyConfigRestore(destination), /正在被另一实例使用/);
  await unlock();
  assert.deepEqual(await applyConfigRestore(destination), { filename: 'DevKit-configs.zip', backup: prepared.backup });
  assert.equal(await readFile(path.join(destination, 'projects', '配置信息.json'), 'utf8'), '{"message":"测试"}');
  assert.deepEqual(await readdir(path.join(destination, 'projects', 'empty')), []);
  assert.equal(await readFile(path.join(prepared.backup, 'original.txt'), 'utf8'), 'original');
  await assert.rejects(readFile(path.join(destination, 'original.txt')), { code: 'ENOENT' });
  assert.equal(await pendingConfigRestore(destination), undefined);
});

test('cancels a queued restore and rejects an invalid ZIP without changing the original config', async t => {
  const { destination, zip, parent } = await fixture(t);
  const prepared = await prepareConfigRestore(destination, zip);
  t.after(prepared.discard);
  await prepared.queue();
  await cancelConfigRestore(destination);
  const invalid = path.join(parent, 'invalid.zip');
  await writeFile(invalid, 'This is not a ZIP');
  await assert.rejects(prepareConfigRestore(destination, invalid));
  assert.equal(await pendingConfigRestore(destination), undefined);
  assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
});

test('resumes after an interruption while replacing files', async t => {
  const { destination, zip } = await fixture(t);
  const prepared = await prepareConfigRestore(destination, zip);
  t.after(prepared.discard);
  await prepared.queue();
  const pending = path.join(destination, configRestoreDirectory, 'pending');
  await mkdir(prepared.backup);
  await rename(path.join(destination, 'original.txt'), path.join(prepared.backup, 'original.txt'));
  await mkdir(path.join(pending, 'installing'));
  await rename(path.join(pending, 'configs', 'second.txt'), path.join(destination, 'second.txt'));
  await assert.rejects(cancelConfigRestore(destination), /恢复已经开始/);
  const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL('./start.mjs', import.meta.url)), '--restore-configs', zip], {
    env: { ...process.env, DEVKIT_PROJECT_DATA: destination },
    timeout: 15000,
  });
  assert.match(stdout, /继续恢复 DevKit-configs\.zip/);
  assert.match(stdout, /已恢复 DevKit-configs\.zip/);
  assert.equal(await pendingConfigRestore(destination), undefined);
  assert.equal(await readFile(path.join(destination, 'second.txt'), 'utf8'), 'second');
  assert.equal(await readFile(path.join(prepared.backup, 'original.txt'), 'utf8'), 'original');
});

test('backup distinguishes absent, incompatible, missing files and unreadable plugin installs without activating them', async t => {
  const { source, destination, zip, parent } = await fixture(t);
  const directory = path.join(parent, 'store');
  const plugins = createOfficialPluginStore({ directory, publicKey, catalogFile: path.join(parent, 'catalog.json') });
  const entry = (id, version, hex, extra = {}) => ({
    ...pluginManifest(id, version, extra), filename: id + '-' + version + '.devkit-plugin', sha256: hex.repeat(64), size: 100,
  });
  const old = entry('cron-jobs', '1.0.2', '1', { contributes: undefined });
  const missing = entry('documents', '1.1.1', '2');
  await writeFile(path.join(parent, 'catalog.json'), signedCatalog(entry('cron-jobs','1.1.0','3'), missing, entry('relay','1.1.0','4')));
  await saveConfigArchive(source, zip, plugins);
  const empty = await prepareConfigRestore(destination, zip);
  assert.deepEqual(empty.pluginInventory, []);
  assert.equal(empty.pluginWarning, undefined);
  await empty.discard();
  await mkdir(directory);
  await writeFile(path.join(directory, 'cron-jobs.json'), JSON.stringify({
    status: 'disabled', sha256: old.sha256, proof: JSON.parse(signedCatalog(old)),
  }));
  await writeFile(path.join(directory, 'documents.json'), JSON.stringify({ status: 'enabled', sha256: missing.sha256 }));
  await writeFile(path.join(directory, 'relay.json'), '{');
  await saveConfigArchive(source, zip, plugins);
  const preview = await prepareConfigRestore(destination, zip);
  assert.match(preview.pluginWarning, /清单不完整/);
  assert.deepEqual(preview.pluginInventory, [
    { id: 'cron-jobs', version: '1.0.2', incompatible: true, enabled: false },
    { id: 'documents', version: '1.1.1', incompatible: true, enabled: true },
    { id: 'relay', version: null, incompatible: true, enabled: null },
  ]);
  const rows = compareRestoredPlugins(preview.pluginInventory, plugins.list());
  assert.match(rows[0].detail, /1\.0\.2.*停用/);
  assert.match(rows[2].detail, /版本未知.*启停未知/);
  await preview.queue();
  await applyConfigRestore(destination, plugins);
  assert.ok(plugins.list().every(plugin => plugin.status === 'incompatible'));
  assert.deepEqual((await readRestoredPlugins(destination)).pluginInventory, preview.pluginInventory);
});

test('delisted and unreadable markers survive backup without a cached catalog or a running plugin', async t => {
  const { source, destination, zip, parent } = await fixture(t);
  const directory = path.join(parent, 'store');
  const catalogFile = path.join(parent, 'catalog.json');
  const old = { ...pluginManifest('cron-jobs', '1.0.2', { contributes: undefined }),
    filename: 'cron-jobs-1.0.2.devkit-plugin', sha256: '1'.repeat(64), size: 100 };
  await writeFile(catalogFile, signedCatalog({ ...pluginManifest('mermaid', '1.1.0'),
    filename: 'mermaid-1.1.0.devkit-plugin', sha256: '2'.repeat(64), size: 100 }));
  await mkdir(directory);
  await writeFile(path.join(directory, 'cron-jobs.json'), JSON.stringify({
    status: 'disabled', sha256: old.sha256, proof: JSON.parse(signedCatalog(old)),
  }));
  await writeFile(path.join(directory, 'documents.json'), '{');
  const plugins = createOfficialPluginStore({ directory, publicKey, catalogFile });
  await saveConfigArchive(source, zip, plugins);
  const preview = await prepareConfigRestore(destination, zip);
  assert.match(preview.pluginWarning, /清单不完整/);
  assert.deepEqual(preview.pluginInventory.toSorted((a, b) => a.id.localeCompare(b.id)), [
    { id: 'cron-jobs', version: '1.0.2', incompatible: true, enabled: false },
    { id: 'documents', version: null, incompatible: true, enabled: null },
  ]);
  await preview.discard();
});

test('cross-platform re-export keeps one local driver and three independent SSH targets', async t => {
  const { parent, source, zip } = await fixture(t);
  const platforms = ['win32-x64','linux-x64','linux-arm64','darwin-arm64'];
  const installed = (id, status = 'enabled') => ({ id, status, installedVersion: '1.1.0' });
  const remote = ['linux-x64','linux-arm64','win32-x64'].map(target => installed('ssh-node-' + target));
  let current = source;
  for (const [index, platform] of [...platforms, platforms[0]].entries()) {
    const local = installed('serial-driver-' + platform, index % 2 ? 'disabled' : 'enabled');
    const foreign = { id: 'serial-driver-' + platforms[(index + 1) % platforms.length],
      localOnly: true, status: 'incompatible', recordedVersion: '1.0.0', preference: 'disabled' };
    const list = () => [local, ...(index ? [] : remote), foreign];
    const target = path.join(parent, 'migration-' + index);
    await mkdir(target);
    await saveConfigArchive(current, zip, { directory: path.join(parent, 'plugins'), list });
    const preview = await prepareConfigRestore(target, zip);
    const records = preview.pluginInventory;
    assert.equal(records.length, 4);
    assert.equal(records[0].id, local.id);
    assert.equal(records[0].enabled, local.status === 'enabled');
    if (index) assert.ok(records[0].sourceId && records[0].sourceId !== local.id);
    assert.deepEqual(records.slice(1).map(row => row.id), remote.map(row => row.id));
    const legacy = { ...records[0], id: 'serial-driver-' + platforms[(index + 1) % platforms.length], enabled: !records[0].enabled };
    for (const inventory of [[legacy, ...records], [...records, legacy]]) {
      const rows = compareRestoredPlugins(inventory, [foreign, local, ...remote]);
      assert.equal(rows.length, 4);
      assert.equal(rows[0].id, local.id);
      assert.ok(rows.every(row => row.issue === 'matched'));
    }
    await preview.queue();
    await applyConfigRestore(target);
    current = target;
  }
});

serviceTest('the last frame template stays deleted after restart and ZIP migration, with no stale endpoint binding', async t => {
  const { createProtocolLab } = await serviceFixture('protocol-lab');
  const { source, destination, zip } = await fixture(t);
  const lab = await createProtocolLab(source);
  const [builtin] = (await lab.request('get')).specs;
  assert.equal(builtin.id, 'builtin-modbus');
  await lab.request('save-profile', { name: 'local', protocol: 'tcp-server', specId: builtin.id });
  const removed = await lab.request('remove-spec', { id: builtin.id });
  assert.deepEqual(removed.specs, []);
  assert.equal(removed.profiles[0].specId, '');
  await lab.close();
  async function checkEmpty(root) {
    const reopened = await createProtocolLab(root);
    const { specs, profiles } = await reopened.request('get');
    assert.deepEqual(specs, []);
    assert.equal(profiles[0].specId, '');
    await reopened.close();
  }
  await checkEmpty(source);
  await saveConfigArchive(source, zip);
  await (await prepareConfigRestore(destination, zip)).queue();
  await applyConfigRestore(destination);
  await checkEmpty(destination);
  const file = path.join(source, 'protocol-lab/state.json');
  await writeFile(file, '{"profiles":[]}');
  const legacy = await createProtocolLab(source);
  assert.deepEqual((await legacy.request('get')).specs, [builtin]);
  await legacy.close();
  await writeFile(file, '{"specs":null}');
  await assert.rejects(createProtocolLab(source), /帧模板配置格式无效/);
});
