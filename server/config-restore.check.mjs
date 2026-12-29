import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs, { mkdtemp, mkdir, readFile, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { saveConfigArchive, saveSelectedConfigArchive, configRestoreDirectory, inventoryName, inventoryLimit, inventoryRows, historyWarning } from './config-archive.mjs';
import { managedLibraryMarker } from './offline-plugins.mjs';
import { applyConfigRestore, cancelConfigRestore, pendingConfigRestore, prepareConfigRestore, readRestoredPlugins, scheduleRestoreRestart } from './config-restore.mjs';
import { prepareProjectConfigs } from './project-configs.mjs';
import { compareRestoredPlugins } from '../shared/plugin-recovery.mjs';
import { libraryName, limits } from '../shared/plugin-catalog-v3.mjs';
import { publicKey, signedCatalog, pluginManifest } from '../scripts/plugin-fixture.mjs';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { acquireProjectLock } from './project-lock.mjs';
import { createCollabStore } from './collab-store.mjs';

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

test('desktop backup validates the selected location before writing and never replaces an inferred name', async t => {
  const { source, parent, zip } = await fixture(t);
  const folder = { folder: true };
  const save = (selected, options) => saveSelectedConfigArchive(source, selected, undefined, options);
  for (const invalid of [undefined, '', 'relative.zip']) await assert.rejects(save(invalid), /保存位置/);
  await assert.rejects(save(path.join(parent, '不存在'), folder), /文件夹不存在/);
  await assert.rejects(save(zip, folder), /文件夹不存在/);
  await assert.rejects(save(path.join(parent, 'wrong.dkcfg')), /口令/);
  await assert.rejects(save(zip, { password: 'passphrase-for-test' }), /扩展名/);
  const alias = path.join(parent, 'alias');
  await symlink(source, alias, 'junction');
  await assert.rejects(save(alias, folder), /configs 目录以外/);

  await writeFile(zip, '已有备份');
  const outputs = await Promise.all([save(parent, folder), save(parent), save(path.join(parent, 'DevKit-configs'))]);
  assert.deepEqual(outputs.sort(), [2, 3, 4].map(n => path.join(parent, `DevKit-configs (${n}).zip`)));
  for (const file of outputs) {
    const contents = await JSZip.loadAsync(await readFile(file), { checkCRC32: true });
    assert.equal(await contents.file('configs/second.txt').async('string'), 'second');
  }
  assert.equal(await readFile(zip, 'utf8'), '已有备份');
  assert.ok(!(await readdir(parent)).some(name => name.endsWith('.tmp')));
});

test('desktop folder exports work on media without hard links and clean up failed writes', async t => {
  const { source, parent, zip } = await fixture(t);
  const save = () => saveSelectedConfigArchive(source, parent, undefined, { folder: true });
  await writeFile(zip, 'original');
  const rejectLink = code => async () => { throw Object.assign(new Error(code), { code }); };
  await withFsFault(t, 'link', rejectLink('EROFS'), () => assert.rejects(save(), { code: 'EROFS' }));
  assert.ok(!(await readdir(parent)).some(name => name.endsWith('.tmp')));
  const file = await withFsFault(t, 'link', rejectLink('ENOTSUP'), save);
  assert.equal(file, path.join(parent, 'DevKit-configs (2).zip'));
  assert.equal(await readFile(zip, 'utf8'), 'original');
  assert.ok((await JSZip.loadAsync(await readFile(file), { checkCRC32: true })).file('configs/second.txt'));
});

test('nested stores and offline assets stay outside the ZIP while unresolved inventory survives a second backup', async t => {
  const { source, destination, zip, parent } = await fixture(t);
  const directory = path.join(source, 'custom', 'installed'), media = path.join(source, 'offline');
  await mkdir(path.join(directory, 'duo', 'build'), { recursive: true });
  await writeFile(path.join(directory, 'duo', 'build', 'ui.js'), 'plugin');
  await writeFile(path.join(directory, '.offline-source.json'), 'private path');
  await writeFile(path.join(directory, 'duo.json'), 'private settings');
  await mkdir(path.join(media, 'other', 'nested'), { recursive: true });
  await writeFile(path.join(media, 'other', 'nested', 'copy.DEVKIT-PLUGIN'), 'package');
  await writeFile(path.join(media, 'other', libraryName), 'catalog');
  await writeFile(path.join(media, libraryName.toUpperCase()), 'root catalog');
  await mkdir(path.join(media, '.catalogs', 'history'), { recursive: true });
  await writeFile(path.join(media, '.catalogs', 'history', libraryName), 'old receipts');
  await writeFile(path.join(media, 'notes.txt'), 'ordinary document');
  await writeFile(path.join(source, 'custom', 'keep.json'), '{}');
  // A junction or an aliased temporary directory may not match the physical configs path.
  const alias = path.join(parent, 'media-alias');
  await symlink(media, alias, 'junction');
  const first = { directory, offlineFolder: async () => alias, list: () => [
    { id: 'duo', version: '1.0.8', installedVersion: '1.0.1', status: 'disabled' },
    { id: 'echo', installedVersion: '1.0.0', status: 'enabled' },
    { id: 'panel', status: 'available' },
    { id: 'unknown', installedVersion: '1.0.0', status: 'incompatible' },
  ] };
  await saveConfigArchive(source, zip, first);
  const archive = await JSZip.loadAsync(await readFile(zip));
  assert.deepEqual(Object.keys(archive.files).filter(file => /\/installed\/|\.devkit-plugin$|plugin-catalog-v3\.json$/i.test(file)), []);
  const nested = { directory: path.join(destination, 'nested', 'plugins') };
  await assert.rejects(prepareConfigRestore(destination, zip, nested), /分开放置/);
  const linked = path.join(destination, 'linked');
  await symlink(directory, linked, 'junction');
  await assert.rejects(prepareConfigRestore(destination, zip, { directory: linked }), /分开放置/);
  await rm(linked);
  const second = { directory: destination + '.plugins', list: () => [
    { id: 'duo', installedVersion: '1.0.3', status: 'enabled' },
  ] };
  const prepared = await prepareConfigRestore(destination, zip, second);
  const unresolved = { id: 'unknown', version: '1.0.0', enabled: null, incompatible: true };
  assert.match(prepared.pluginWarning, /清单不完整/);
  assert.deepEqual(prepared.pluginInventory, [
    { id: 'duo', version: '1.0.1', enabled: false }, { id: 'echo', version: '1.0.0', enabled: true }, unresolved,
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
    { id: 'duo', version: '1.0.3', enabled: true }, { id: 'echo', version: '1.0.0', enabled: true }, unresolved,
  ] });
});

async function inventoryArchive(file, content, withData = true) {
  const archive = new JSZip();
  const configs = archive.folder('configs');
  configs.file(inventoryName, content);
  if (withData) configs.file('planning/notes.json', 'ordinary data');
  await writeFile(file, await archive.generateAsync({ type: 'nodebuffer' }));
}

test('backup separates forgotten managed media, V3 receipts and historical packages from ordinary files', async t => {
  const { source, zip } = await fixture(t);
  const hash = 'a'.repeat(64);
  const media = [
    'forgotten/' + managedLibraryMarker, 'forgotten/official-plugins.json',
    'forgotten/.staging/' + hash + '.part', 'forgotten/.catalogs/' + hash + '/' + libraryName,
    'manual/' + libraryName, 'manual/tools/demo.devkit-plugin',
    'legacy/official-plugins.json', 'legacy/nested/file.DEVKIT-PLUGIN',
  ];
  const ordinary = ['forgotten/notes.txt', 'manual/unknown.json', 'documents/official-plugins.json', 'legacy/notes.md'];
  for (const name of [...media, ...ordinary]) {
    const file = path.join(source,name);
    await mkdir(path.dirname(file),{recursive:true});
    await writeFile(file,'preserve');
  }
  await saveConfigArchive(source,zip,{offlineFolder:async()=>'',list:()=>[]});
  const archive = await JSZip.loadAsync(await readFile(zip));
  for (const name of media) assert.equal(archive.file('configs/' + name),null,name);
  for (const name of ordinary) assert.equal(await archive.file('configs/' + name).async('string'),'preserve',name);
});

test('restore retains current and forgotten nested libraries, reports conflicting files and skips imported archives', async t => {
  const {destination,zip} = await fixture(t);
  const current = path.join(destination,'work','library');
  const old = path.join(destination,'forgotten');
  await mkdir(current,{recursive:true});
  await mkdir(old);
  await writeFile(path.join(current,'readme.txt'),'target content');
  await writeFile(path.join(old,managedLibraryMarker),'managed');
  await writeFile(path.join(old,'local.devkit-plugin'),'target package');
  const archive = await JSZip.loadAsync(await readFile(zip));
  archive.file('configs/work/library/readme.txt','source conflict');
  archive.file('configs/work/other.txt','recovered');
  archive.file('configs/forgotten/remote.devkit-plugin','source package');
  archive.file('configs/old-media/official-plugins.json','historical');
  archive.file('configs/old-media/source.devkit-plugin','legacy');
  archive.file('configs/old-media/user.txt','ordinary');
  await writeFile(zip,await archive.generateAsync({type:'nodebuffer'}));
  const plugins = { offlineFolder:async()=>current };
  const preview = await prepareConfigRestore(destination,zip,plugins);
  assert.deepEqual(new Set(preview.offlineLibraries),new Set([current,old]));
  assert.deepEqual(new Set(preview.offlineConflicts),new Set(['work/library/readme.txt','forgotten/remote.devkit-plugin',
    'old-media/official-plugins.json','old-media/source.devkit-plugin']));
  assert.equal(preview.files,4);
  const pending = await preview.queue();
  assert.deepEqual(pending.offlineLibraries,preview.offlineLibraries);
  const restored = await applyConfigRestore(destination,plugins);
  assert.deepEqual(restored.offlineConflicts,preview.offlineConflicts);
  assert.equal(await readFile(path.join(current,'readme.txt'),'utf8'),'target content');
  assert.equal(await readFile(path.join(old,'local.devkit-plugin'),'utf8'),'target package');
  await assert.rejects(readFile(path.join(old,'remote.devkit-plugin')), {code:'ENOENT'});
  assert.equal(await readFile(path.join(destination,'work','other.txt'),'utf8'),'recovered');
  assert.deepEqual(await readdir(path.join(destination,'old-media')),['user.txt']);
  assert.equal(await readFile(path.join(restored.backup,'original.txt'),'utf8'),'original');
});

test('a library at the configs root preserves its media without preventing restore, including after a failed switch', async t => {
  const {destination,zip} = await fixture(t);
  const folder = path.join(destination,'files');
  await mkdir(folder);
  await writeFile(path.join(destination,libraryName),'local receipt');
  await writeFile(path.join(folder,'one.devkit-plugin'),'local archive');
  const preview = await prepareConfigRestore(destination,zip);
  assert.deepEqual(preview.offlineLibraries,[destination]);
  await preview.queue();
  let fault = false;
  await withFsFault(t,'rename',async (original,from,to)=>{
    if (!fault && path.basename(from)===libraryName) { fault=true; throw Error('locked media'); }
    return original(from,to);
  },()=>assert.rejects(applyConfigRestore(destination),/locked media/));
  assert.equal(await readFile(path.join(folder,'one.devkit-plugin'),'utf8'),'local archive');
  assert.equal(await readFile(path.join(destination,'original.txt'),'utf8'),'original');
  await applyConfigRestore(destination);
  assert.equal(await readFile(path.join(folder,'one.devkit-plugin'),'utf8'),'local archive');
  assert.equal(await readFile(path.join(destination,libraryName),'utf8'),'local receipt');
  assert.equal(await readFile(path.join(destination,'second.txt'),'utf8'),'second');
});

test('a new managed library after preview requires a new review before the switch', async t => {
  const {destination,zip} = await fixture(t);
  const preview = await prepareConfigRestore(destination,zip);
  await preview.queue();
  const folder = path.join(destination,'new-library');
  await mkdir(folder);
  await writeFile(path.join(folder,managedLibraryMarker),'managed');
  await assert.rejects(applyConfigRestore(destination),/重新预览/);
  await cancelConfigRestore(destination,preview.backup);
  assert.equal(await readFile(path.join(destination,'original.txt'),'utf8'),'original');
  assert.equal(await readFile(path.join(folder,managedLibraryMarker),'utf8'),'managed');
});

test('installation reminders outlive catalog limits and never prevent the primary configuration backup', async t => {
  const {source,destination,zip} = await fixture(t);
  const store = {list:()=>[{id:'local',status:'enabled',installedVersion:'1.0.0'}]};
  const inventory = path.join(source,configRestoreDirectory,inventoryName);
  for (const count of [limits.count, inventoryRows]) {
    const plugins = Array.from({length:count},(_,i)=>({id:'prior-'+i,version:'1.0.0',enabled:false}));
    await writeFile(inventory,JSON.stringify({schema:1,plugins}));
    const warnings=[];
    await saveConfigArchive(source,zip,store,undefined,{onWarning:value=>warnings.push(value)});
    const preview = await prepareConfigRestore(destination,zip);
    assert.equal(preview.pluginInventory.length,Math.min(count+1,inventoryRows));
    assert.ok(preview.pluginInventory.some(row=>row.id==='local'));
    assert.deepEqual(warnings,count===inventoryRows ? [historyWarning] : []);
    assert.equal(preview.pluginWarning,warnings[0]);
    await preview.queue();
    assert.equal((await applyConfigRestore(destination)).pluginWarning,warnings[0]);
    assert.equal((await readRestoredPlugins(destination)).pluginWarning,warnings[0]);
    assert.equal(await readFile(path.join(destination,'second.txt'),'utf8'),'second');
  }
});

test('inventory rows are bounded, deduplicated, sanitized and cleared on the next legacy restore', async t => {
  const { destination, zip, parent } = await fixture(t);
  const file = path.join(parent, 'with-inventory.zip');
  const good = { id: 'duo', version: '1.0.3', enabled: false };
  await inventoryArchive(file, JSON.stringify({ schema: 1, plugins: [
    { ...good, name: 'untrusted label', url: 'https://example.invalid/ignored' }, { ...good, enabled: true },
    { ...good, id: '../escape' }, { ...good, id: 'a'.repeat(65) }, { ...good, id: 'panel', enabled: 1 },
    { ...good, id: 'clockwork', version: 'latest' }, null,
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

test('backup inventory can describe a full V3 library without granting installation rights', async t => {
  const { source, destination, zip } = await fixture(t);
  const plugins = Array.from({ length: limits.count }, (_, i) => ({
    id: 'fixture-' + i, installedVersion: '1.0.0', status: i % 2 ? 'enabled' : 'disabled',
  }));
  await saveConfigArchive(source, zip, { list: () => plugins });
  const preview = await prepareConfigRestore(destination, zip);
  assert.equal(preview.pluginWarning, undefined);
  assert.equal(preview.pluginInventory.length, limits.count);
  assert.deepEqual(preview.pluginInventory.at(-1), { id: 'fixture-' + (limits.count - 1), version: '1.0.0', enabled: true });
  await preview.discard();
});

test('invalid inventories only warn, and inventory-only ZIPs cannot replace business data', async t => {
  const { destination, zip } = await fixture(t);
  await inventoryArchive(zip, '{"schema":1,"plugins":[]}', false);
  await assert.rejects(prepareConfigRestore(destination, zip), /configs ZIP/);
  assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
  for (const content of ['{', '{"schema":2,"plugins":[]}', '{"schema":1,"plugins":{}}',
    JSON.stringify({ schema: 1, plugins: Array(limits.count + 1).fill(null) }), Buffer.alloc(inventoryLimit + 1)]) {
    await inventoryArchive(zip, content);
    const prepared = await prepareConfigRestore(destination, zip);
    assert.equal(prepared.files, 1);
    assert.equal(prepared.pluginInventory, undefined);
    assert.match(prepared.pluginWarning, /插件清单/);
    await prepared.queue();
    await applyConfigRestore(destination);
    assert.deepEqual(await readRestoredPlugins(destination), { pluginWarning: prepared.pluginWarning });
    assert.equal(await readFile(path.join(destination, 'planning', 'notes.json'), 'utf8'), 'ordinary data');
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

// The test process only touches the temporary fixture. Restore builtin bindings
// immediately so a fault cannot leak into a later restore.
async function withFsFault(t, name, inject, run) {
  const original = fs[name];
  const mock = t.mock.method(fs, name, (...args) => inject(original, ...args));
  syncBuiltinESMExports();
  try { return await run(); }
  finally { mock.mock.restore(); syncBuiltinESMExports(); }
}

test('a changed index cannot race its new sibling out of the ZIP, and incomplete long texts never replace current configs', async t => {
  const { source, destination, zip } = await fixture(t);
  const store = await createCollabStore(source);
  t.after(() => store.close());
  const send = text => store.request('transfer', 'send', { text, hours: 1 });
  const text = '测试🍵'.repeat(3000);
  await send('small');
  // The archive enumerates canonical paths. macOS can expose its temporary
  // directory through /var while realpath resolves it under /private/var.
  const inbox = await fs.realpath(path.join(source, 'collaboration'));
  let added;
  await withFsFault(t, 'readdir', async (read, folder, options) => {
    const entries = await read(folder, options);
    if (!added && folder === inbox) added = await send(text);
    return entries;
  }, () => assert.rejects(saveConfigArchive(source, zip), { code: 'ESTALE' }));
  assert.ok(added?.id, 'the concurrent transfer was published after the listing');
  await store.close();
  await saveConfigArchive(source, zip);
  const bytes = await readFile(zip);
  const part = 'configs/collaboration/transfer-text-' + added.id + '.json';
  for (const corrupt of [false, true]) {
    const archived = await JSZip.loadAsync(bytes);
    if (corrupt) archived.file(part, JSON.stringify('x'.repeat(4096)));
    else archived.remove(part);
    await writeFile(zip, await archived.generateAsync({ type: 'nodebuffer' }));
    await assert.rejects(prepareConfigRestore(destination, zip), /快传索引或长文字/);
    assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
  }
  await writeFile(zip, bytes);
  const prepared = await prepareConfigRestore(destination, zip);
  await prepared.queue();
  await applyConfigRestore(destination);
  const restored = await createCollabStore(destination);
  try {
    const list = await restored.request('transfer', 'list');
    assert.equal(list.find(row => row.id === added.id).text, text);
  } finally { await restored.close(); }
});

test('insufficient space aborts preview without queuing or modifying the active configuration', async t => {
  const { destination, zip } = await fixture(t);
  await withFsFault(t, 'statfs', async () => ({ bavail: 0n, bsize: 4096n }), () =>
    assert.rejects(prepareConfigRestore(destination, zip), /磁盘空间不足/));
  assert.equal(await pendingConfigRestore(destination), undefined);
  assert.deepEqual(await readdir(path.join(destination, configRestoreDirectory)), []);
  assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
});

for (const phase of ['backup', 'install', 'commit']) {
  test('switch failure during ' + phase + ' restores the originals and leaves a complete retry', async t => {
    const { source, destination, zip, parent } = await fixture(t);
    const file = phase === 'install' ? path.join(parent, 'test.dkcfg') : zip;
    const password = file === zip ? undefined : 'test-only-sample-password';
    if (password) await saveConfigArchive(source, file, undefined, password);
    await writeFile(path.join(destination, 'second.txt'), 'old second');
    const prepared = await prepareConfigRestore(destination, file, undefined, password);
    await prepared.queue();
    const pending = path.join(destination, configRestoreDirectory, 'pending');
    const next = path.join(pending, 'configs');
    let count = 0;
    const match = from => phase === 'commit' ? from === pending
      : path.dirname(from) === (phase === 'backup' ? destination : next) && ++count === 2;
    await withFsFault(t, 'rename', async (move, from, to) => {
      if (match(from)) throw Object.assign(new Error('test fault'), { code: 'ENOSPC' });
      return move(from, to);
    }, () => assert.rejects(applyConfigRestore(destination), /已保留原配置/));
    assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
    assert.equal(await readFile(path.join(destination, 'second.txt'), 'utf8'), 'old second');
    assert.equal(await readFile(path.join(next, 'second.txt'), 'utf8'), 'second');
    assert.deepEqual((await readdir(next)).sort(), ['projects', 'second.txt']);
    assert.equal((await pendingConfigRestore(destination)).files, 2);
    assert.equal((await applyConfigRestore(destination)).backup, prepared.backup);
    assert.equal(await readFile(path.join(prepared.backup, 'second.txt'), 'utf8'), 'old second');
    assert.equal(await readFile(path.join(destination, 'second.txt'), 'utf8'), 'second');
  });
}

test('a second failure during rollback keeps the original, blocks cancellation and supports recovery', async t => {
  const { destination, zip } = await fixture(t);
  const prepared = await prepareConfigRestore(destination, zip);
  await prepared.queue();
  const pending = path.join(destination, configRestoreDirectory, 'pending');
  await withFsFault(t, 'rename', async (move, from, to) => {
    if (from === pending || path.dirname(to) === path.join(pending, 'configs')) throw new Error('test fault');
    return move(from, to);
  }, () => assert.rejects(prepareProjectConfigs(destination, [], undefined, () => assert.fail()), /未能完整还原/));
  await assert.rejects(cancelConfigRestore(destination), /恢复已经开始/);
  assert.equal(await readFile(path.join(prepared.backup, 'original.txt'), 'utf8'), 'original');
  let message;
  const storage = await withFsFault(t, 'rename', async (move, from, to) => {
    if (from === pending) throw new Error('test fault');
    return move(from, to);
  }, () => prepareProjectConfigs(destination, [], undefined, error => { message = error; }));
  assert.match(message, /已保留原配置/);
  assert.equal(storage.restoredConfig, undefined);
  assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
  await cancelConfigRestore(destination);
  assert.equal(await pendingConfigRestore(destination), undefined);
});

test('an interrupted install with a missing staged root rolls back instead of committing a partial archive', async t => {
  const { destination, zip } = await fixture(t);
  const prepared = await prepareConfigRestore(destination, zip);
  await prepared.queue();
  const pending = path.join(destination, configRestoreDirectory, 'pending');
  await mkdir(prepared.backup);
  await rename(path.join(destination, 'original.txt'), path.join(prepared.backup, 'original.txt'));
  await mkdir(path.join(pending, 'installing'));
  await rename(path.join(pending, 'configs', 'projects'), path.join(destination, 'projects'));
  await rm(path.join(pending, 'configs', 'second.txt'));
  await assert.rejects(applyConfigRestore(destination), /清单已变化/);
  assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
  await assert.rejects(stat(path.join(destination, 'projects')), { code: 'ENOENT' });
  await cancelConfigRestore(destination);
});

test('desktop restart scheduling can retry or keep the pending archive without touching current data', async t => {
  const { destination, zip } = await fixture(t);
  await (await prepareConfigRestore(destination, zip)).queue();
  const fail = () => { throw new Error('test fault'); };
  assert.equal(await scheduleRestoreRestart(fail, async () => false), false);
  let calls = 0;
  assert.equal(await scheduleRestoreRestart(() => { if (++calls === 1) fail(); }, async prompt => {
    assert.match(prompt.confirm, /重试/);
    assert.doesNotMatch(prompt.detail, /test fault/);
    return true;
  }), true);
  assert.equal(calls, 2);
  assert.equal((await pendingConfigRestore(destination)).files, 2);
  assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
});

test('resumes a legacy interruption while replacing files without a root manifest', async t => {
  const { destination, zip } = await fixture(t);
  const prepared = await prepareConfigRestore(destination, zip);
  t.after(prepared.discard);
  await prepared.queue();
  const pending = path.join(destination, configRestoreDirectory, 'pending');
  const metadata = path.join(pending, 'restore.json');
  const legacy = JSON.parse(await readFile(metadata, 'utf8'));
  delete legacy.roots;
  await writeFile(metadata, JSON.stringify(legacy));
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
  const plugins = createOfficialPluginStore({ directory, publicKey, catalogFile: path.join(parent, libraryName) });
  const entry = (id, version, hex, extra = {}) => ({
    ...pluginManifest(id, version, extra), filename: id + '-' + version + '.devkit-plugin', sha256: hex.repeat(64), size: 100,
  });
  const old = entry('clockwork', '1.0.2', '1', { apiVersion: 99 });
  const missing = entry('duo', '1.1.1', '2');
  await writeFile(path.join(parent, libraryName), signedCatalog(entry('clockwork','1.1.0','3'), missing, entry('panel','1.1.0','4')));
  await saveConfigArchive(source, zip, plugins);
  const empty = await prepareConfigRestore(destination, zip);
  assert.deepEqual(empty.pluginInventory, []);
  assert.equal(empty.pluginWarning, undefined);
  await empty.discard();
  await mkdir(directory);
  await writeFile(path.join(directory, 'clockwork.json'), JSON.stringify({
    status: 'disabled', sha256: old.sha256, proof: JSON.parse(signedCatalog(old)).receipts[0],
  }));
  await writeFile(path.join(directory, 'duo.json'), JSON.stringify({ status: 'enabled', sha256: missing.sha256 }));
  await writeFile(path.join(directory, 'panel.json'), '{');
  await saveConfigArchive(source, zip, plugins);
  const preview = await prepareConfigRestore(destination, zip);
  assert.match(preview.pluginWarning, /清单不完整/);
  assert.deepEqual(preview.pluginInventory, [
    { id: 'clockwork', version: '1.0.2', incompatible: true, enabled: false },
    { id: 'duo', version: '1.1.1', incompatible: true, enabled: true },
    { id: 'panel', version: null, incompatible: true, enabled: null },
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
  const catalogFile = path.join(parent, libraryName);
  const old = { ...pluginManifest('clockwork', '1.0.2', { apiVersion: 99 }),
    filename: 'clockwork-1.0.2.devkit-plugin', sha256: '1'.repeat(64), size: 100 };
  await writeFile(catalogFile, signedCatalog({ ...pluginManifest('sketch', '1.1.0'),
    filename: 'sketch-1.1.0.devkit-plugin', sha256: '2'.repeat(64), size: 100 }));
  await mkdir(directory);
  await writeFile(path.join(directory, 'clockwork.json'), JSON.stringify({
    status: 'disabled', sha256: old.sha256, proof: JSON.parse(signedCatalog(old)).receipts[0],
  }));
  await writeFile(path.join(directory, 'duo.json'), '{');
  const plugins = createOfficialPluginStore({ directory, publicKey, catalogFile });
  await saveConfigArchive(source, zip, plugins);
  const preview = await prepareConfigRestore(destination, zip);
  assert.match(preview.pluginWarning, /清单不完整/);
  assert.deepEqual(preview.pluginInventory.toSorted((a, b) => a.id.localeCompare(b.id)), [
    { id: 'clockwork', version: '1.0.2', incompatible: true, enabled: false },
    { id: 'duo', version: null, incompatible: true, enabled: null },
  ]);
  await preview.discard();
});

test('cross-platform re-export keeps one local driver and three independent SSH targets', async t => {
  const { parent, source, zip } = await fixture(t);
  const platforms = ['win32-x64','linux-x64','linux-arm64','darwin-arm64'];
  const installed = (id, status = 'enabled') => ({ id, status, installedVersion: '1.1.0' });
  const remote = ['linux-x64','linux-arm64','win32-x64'].map(target => installed('agent-runtime-' + target));
  let current = source;
  for (const [index, platform] of [...platforms, platforms[0]].entries()) {
    const local = {...installed('socket-driver-' + platform, index % 2 ? 'disabled' : 'enabled'),kind:'driver',logicalId:'socket-driver'};
    const foreign = { id: 'socket-driver-' + platforms[(index + 1) % platforms.length],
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
    const legacy = { ...records[0], id: 'socket-driver-' + platforms[(index + 1) % platforms.length], enabled: !records[0].enabled };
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


test('encrypted archive authenticates before extraction, rejects corruption and keeps the legacy ZIP path', async t => {
  const { source, destination, parent, zip } = await fixture(t);
  const password = '仅在此测试中使用的一次性强口令';
  const file = path.join(parent, 'snapshot.dkcfg');
  await assert.rejects(saveConfigArchive(source, file, undefined, 'abc'), /口令/);
  await saveConfigArchive(source, file, undefined, password);
  const bytes = await readFile(file);
  assert.equal(bytes.subarray(0, 5).toString(), 'DKCFG');
  assert.equal(bytes.includes(Buffer.from('second.txt')), false);
  assert.equal(bytes.includes(Buffer.from(password)), false);
  await assert.rejects(prepareConfigRestore(destination, file), /桌面端/);
  await assert.rejects(prepareConfigRestore(destination, file, undefined, password+'x'), /已损坏/);
  assert.equal(await pendingConfigRestore(destination), undefined);
  for (const size of [0, 6, 40, bytes.length - 1]) {
    await writeFile(file, bytes.subarray(0, size));
    await assert.rejects(prepareConfigRestore(destination, file, undefined, password), /有效的|不完整|已损坏/);
    assert.equal(await pendingConfigRestore(destination), undefined);
    assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
  }
  for (const i of [5, 7, 37, bytes.length - 1]) {
    const modified = Buffer.from(bytes);
    modified[i] ^= 1;
    await writeFile(file, modified);
    await assert.rejects(prepareConfigRestore(destination, file, undefined, password), /版本|已损坏/);
  }
  assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
  await writeFile(file, bytes);
  const preview = await prepareConfigRestore(destination, file, undefined, password);
  assert.equal(preview.files, 2);
  await preview.discard();
  await assert.rejects(prepareConfigRestore(destination, zip, undefined, password), /有效的/);
  await (await prepareConfigRestore(destination, zip)).discard();
  const retry = await prepareConfigRestore(destination, file, undefined, password);
  await retry.queue(); await retry.discard();
  await applyConfigRestore(destination);
  assert.equal(await readFile(path.join(destination, 'second.txt'), 'utf8'), 'second');
});

test('monitor history archives pin a generation through deletion; incomplete segments fail before restore', async t => {
  const { source, destination, zip } = await fixture(t);
  const { configArchive } = await import('./config-archive.mjs');
  const { createMonitorManager } = await import('./monitor-manager.mjs');
  const options = { auto: false, probe: async () => 'HTTP 200' };
  const folder = path.join(source, 'monitor');
  const index = path.join(folder, 'monitors.json');
  await mkdir(folder);
  const id = 'archive-site';
  const samples = Array.from({ length: 1440 }, (_, i) => ({
    at: new Date(Date.now() - 1000 * (1440 - i)).toISOString(), ok: true, elapsed: i,
  }));
  await writeFile(index, JSON.stringify({
    schemaVersion: 1, revision: 1, monitors: [
      { id, name: 'archive site', type: 'http', url: 'http://127.0.0.1/', enabled: true },
    ],
    runtime: { [id]: { state: 'up', streak: 0, samples, incidents: [] } }, notifications: [],
  }));
  const manager = await createMonitorManager(source, options);
  t.after(() => manager.close());
  const checked = (await manager.request('check', { id })).monitors[0];
  const metadata = JSON.parse(await readFile(index, 'utf8'));
  const segment = metadata.runtime[id].sampleFile;
  assert.equal(metadata.schemaVersion, 2);
  assert.ok(segment);
  const stream = await configArchive(source);
  try {
    await manager.request('remove', { id, revision: 1 });
    assert.equal((await manager.request('get')).monitors.length, 0);
    await writeFile(zip, stream);
  } finally { stream.destroy(); }
  const archive = await JSZip.loadAsync(await readFile(zip));
  assert.ok(archive.file('configs/monitor/' + segment));
  assert.deepEqual(JSON.parse(await archive.file('configs/monitor/monitors.json').async('string')), metadata);
  assert.equal(JSON.parse(await readFile(index, 'utf8')).monitors.length, 0);
  const prepared = await prepareConfigRestore(destination, zip);
  await prepared.queue();
  await applyConfigRestore(destination);
  const restored = await createMonitorManager(destination, options);
  try {
    assert.deepEqual((await restored.request('get')).monitors[0], checked);
  } finally { await restored.close(); }
  archive.remove('configs/monitor/' + segment);
  await writeFile(zip, await archive.generateAsync({ type: 'nodebuffer' }));
  await assert.rejects(prepareConfigRestore(destination, zip), /分卷缺失/);
  assert.equal(await pendingConfigRestore(destination), undefined);
  const reopened = await createMonitorManager(destination, options);
  try {
    assert.deepEqual((await reopened.request('get')).monitors[0].samples, checked.samples);
  } finally { await reopened.close(); }
});

test('backup holds one project and monitor generation across saves and verifies all references before switching', async t => {
  const { source, destination, zip } = await fixture(t);
  const { configArchive } = await import('./config-archive.mjs');
  const { createProjectStore } = await import('./project-store.mjs');
  const { createMonitorManager } = await import('./monitor-manager.mjs');
  const options = { auto: false, probe: async () => 'HTTP 200' };
  const projects = await createProjectStore(source);
  const current = await projects.get();
  const snapshot = await projects.backup('initial');
  const folder = path.join(source, 'monitor');
  await mkdir(folder);
  const id = 'backup-test', samples = Array.from({ length: 120 }, (_, i) => ({
    at: new Date(Date.now() - (120 - i) * 1000).toISOString(), ok: true, elapsed: i,
  }));
  await writeFile(path.join(folder, 'monitors.json'), JSON.stringify({
    schemaVersion: 1, revision: 1, monitors: [{ id, name: 'demo', type: 'http', url: 'http://localhost/', enabled: true }],
    runtime: { [id]: { state: 'up', streak: 0, samples, incidents: [] } },
  }));
  const manager = await createMonitorManager(source, options);
  let expected;
  try {
    await manager.request('check', { id });
    expected = (await manager.request('check', { id })).monitors[0].samples;
    const stream = await configArchive(source);
    try {
      const updated = structuredClone(current);
      updated.profiles[0].name = 'renamed';
      await projects.save(updated, 0);
      await manager.request('check', { id });
      await writeFile(zip, stream);
    } finally { stream.destroy(); }
  } finally {
    await manager.close();
    await projects.close();
  }
  const original = await readFile(zip);
  const archive = await JSZip.loadAsync(original);
  const first = JSON.parse(await archive.file('configs/projects/projects.json').async('string')).snapshots[0];
  assert.equal(first.id, snapshot);
  const { sampleFile, sampleTail } = JSON.parse(await archive.file('configs/monitor/monitors.json').async('string')).runtime[id];
  assert.ok(sampleTail);
  for (const name of ['projects/projects.json', 'projects/' + first.file, 'monitor/monitors.json', 'monitor/' + sampleFile, 'monitor/' + sampleTail]) {
    const damaged = await JSZip.loadAsync(original);
    damaged.remove('configs/' + name);
    await writeFile(zip, await damaged.generateAsync({ type: 'nodebuffer' }));
    await assert.rejects(prepareConfigRestore(destination, zip), /快照文件缺失|分卷缺失|索引缺失/);
    assert.equal(await pendingConfigRestore(destination), undefined);
  }
  await writeFile(zip, original);
  await (await prepareConfigRestore(destination, zip)).queue();
  const staged = path.join(destination, configRestoreDirectory, 'pending', 'configs', 'projects', first.file);
  await rm(staged);
  await assert.rejects(applyConfigRestore(destination), error => error.rolledBack && /快照文件缺失/.test(error.message));
  assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
  await cancelConfigRestore(destination);
  await (await prepareConfigRestore(destination, zip)).queue();
  await applyConfigRestore(destination);
  const restored = await createProjectStore(destination);
  try {
    assert.deepEqual(await restored.get(), current);
    assert.deepEqual(await restored.snapshot(snapshot), current);
  } finally { await restored.close(); }
  const monitors = await createMonitorManager(destination, options);
  try {
    assert.deepEqual((await monitors.request('get')).monitors[0].samples, expected);
  } finally { await monitors.close(); }
});

test('a project backup made after journal publication recovers without the partially replaced profile files', async t => {
  const { source, destination, zip } = await fixture(t);
  const { createProjectStore, profileFilename } = await import('./project-store.mjs');
  const store = await createProjectStore(source);
  const state = await store.get();
  const updated = structuredClone(state);
  updated.profiles[0].name = 'pending rename';
  updated.revision++;
  try {
    await store.backup('before pending save');
  } finally { await store.close(); }
  const directory = path.join(source, 'projects');
  const index = JSON.parse(await readFile(path.join(directory, 'projects.json'), 'utf8'));
  const [snapshot] = index.snapshots;
  await writeFile(path.join(directory, '.projects-pending.json'), JSON.stringify({ current: updated, snapshots: [snapshot] }));
  await writeFile(path.join(directory, profileFilename(state.profiles[0].id)), '{broken');
  await saveConfigArchive(source, zip);
  await (await prepareConfigRestore(destination, zip)).queue();
  await applyConfigRestore(destination);
  const restored = await createProjectStore(destination);
  try {
    assert.deepEqual(await restored.get(), updated);
    assert.deepEqual(await restored.snapshot(snapshot.id), state);
    await assert.rejects(stat(path.join(destination, 'projects', '.projects-pending.json')), { code: 'ENOENT' });
  } finally { await restored.close(); }
});

test('legacy flat project backups reject missing profiles, bad journals and migration collisions before any switch', async t => {
  const { destination, zip } = await fixture(t);
  const { initialState } = await import('../shared/projects.mjs');
  const { createProjectStore, profileFilename } = await import('./project-store.mjs');
  const state = initialState(), profile = state.profiles[0], name = profileFilename(profile.id);
  const archive = new JSZip(), root = archive.folder('configs');
  const generate = async () => {
    await writeFile(zip, await archive.generateAsync({ type: 'nodebuffer' }));
    return prepareConfigRestore(destination, zip);
  };
  const index = JSON.stringify({ current: { ...state, profiles: [{ id: profile.id }] }, snapshots: [] });
  root.file('projects.json', index);
  await assert.rejects(generate(), /档案.*无法读取/);
  root.file(name, JSON.stringify(profile));
  root.file('projects/' + name, JSON.stringify(profile));
  await assert.rejects(generate(), /新旧配置同名/);
  root.remove('projects/' + name);
  root.file('projects/projects.json', index);
  await assert.rejects(generate(), /新旧配置同名/);
  root.remove('projects/projects.json');
  root.file('.projects-pending.json', index);
  await assert.rejects(generate());
  root.remove('.projects-pending.json');
  await (await generate()).queue();
  const staged = path.join(destination, configRestoreDirectory, 'pending', 'configs');
  await writeFile(path.join(staged, name), '{broken');
  await assert.rejects(applyConfigRestore(destination), error => error.rolledBack && /档案.*无法读取/.test(error.message));
  assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
  await cancelConfigRestore(destination);
  await (await generate()).queue();
  await applyConfigRestore(destination);
  const store = await createProjectStore(destination);
  try { assert.deepEqual(await store.get(), state); }
  finally { await store.close(); }
});

test('mixed flat and grouped project files work across interrupted migration and restore, including flat pending journals', async t => {
  const { source, destination, zip } = await fixture(t);
  const { createProjectStore, profileFilename } = await import('./project-store.mjs');
  const store = await createProjectStore(source);
  const expected = await store.get();
  const id = await store.backup('before migration');
  await store.close();
  const directory = path.join(source, 'projects');
  const index = JSON.parse(await readFile(path.join(directory, 'projects.json'), 'utf8'));
  const snapshot = index.snapshots[0].file;
  const name = profileFilename(expected.profiles[0].id);
  const archive = new JSZip(), root = archive.folder('configs');
  root.file('projects.json', JSON.stringify(index));
  root.file('projects/' + snapshot, await readFile(path.join(directory, snapshot)));
  root.file(name, JSON.stringify(expected.profiles[0]));
  await writeFile(zip, await archive.generateAsync({ type: 'nodebuffer' }));
  const prepared = await prepareConfigRestore(destination, zip);
  await prepared.queue();
  const pending = path.join(destination, configRestoreDirectory, 'pending');
  await mkdir(prepared.backup);
  await rename(path.join(destination, 'original.txt'), path.join(prepared.backup, 'original.txt'));
  await mkdir(path.join(pending, 'installing'));
  for (const entry of ['projects', name])
    await rename(path.join(pending, 'configs', entry), path.join(destination, entry));
  await applyConfigRestore(destination);
  const restored = await createProjectStore(destination);
  try {
    assert.deepEqual(await restored.get(), expected);
    assert.deepEqual(await restored.snapshot(id), expected);
  } finally { await restored.close(); }
  const current = structuredClone(expected);
  current.profiles[0].name = 'recovered';
  current.revision++;
  root.file('.projects-pending.json', JSON.stringify({ current, snapshots: index.snapshots }));
  root.remove(name);
  await writeFile(zip, await archive.generateAsync({ type: 'nodebuffer' }));
  await (await prepareConfigRestore(destination, zip)).queue();
  await applyConfigRestore(destination);
  const recovered = await createProjectStore(destination);
  try {
    assert.deepEqual(await recovered.get(), current);
    assert.deepEqual(await recovered.snapshot(id), expected);
  } finally { await recovered.close(); }
});
