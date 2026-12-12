import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { pluginManifest, publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
import { createOfficialPluginStore } from './official-plugins.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-plugin-files-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const directory = path.join(root, 'plugins'), folder = path.join(root, 'offline');
  const catalogFile = path.join(root, 'catalog.json');
  await mkdir(folder);
  async function pack(id, files) {
    const manifest = pluginManifest(id, '1.1.0');
    const zip = new JSZip();
    zip.file('plugin.json', JSON.stringify(manifest));
    for (const name of files) zip.file(name, 'fixture', { createFolders: false });
    const bytes = await zip.generateAsync({ type: 'nodebuffer' });
    const filename = id + '-' + manifest.version + '.devkit-plugin';
    await writeFile(path.join(folder, filename), bytes);
    return { ...manifest, filename, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  const documents = await pack('documents', ['ui.js', 'ui.css']);
  const worker = await pack('excel', ['tool.js']);
  await writeFile(catalogFile, signedCatalog(documents, worker));
  const options = { directory, catalogFile, publicKey, devPackages: folder };
  const store = createOfficialPluginStore(options);
  const host = createOfficialPluginStore(options);
  await store.install(documents.id);
  await store.install(worker.id);
  await store.setOfflineFolder(folder);
  return { directory, documents, store, host };
}

function assertDocuments(host, status) {
  const { registry, revisions, styles, plugins } = host.snapshot();
  const enabled = status === 'enabled';
  assert.equal(plugins.find(p => p.id === 'documents').status, status);
  assert.equal(host.has('documents'), enabled);
  assert.equal(!!revisions.documents, enabled);
  assert.deepEqual(styles, enabled ? ['documents'] : []);
  for (const section of ['knowledge', 'dev-docs']) {
    assert.equal(registry.workspaces[section], enabled ? 'documents' : undefined);
  }
  if (!enabled) assert.throws(() => host.publicFile('documents', 'ui.js'));
  assert.equal(registry.tools['excel-inspect'], 'excel');
  assert.ok(revisions.excel);
}

test('missing or invalid package files withdraw all entries until a verified same-version repair', async t => {
  const { directory, documents, store, host } = await fixture(t);
  const dest = path.join(directory, documents.id, documents.sha256);
  assertDocuments(host, 'enabled');
  await host.withPlugin(documents.id, async () => {
    await unlink(path.join(dest, 'ui.js'));
    assertDocuments(host, 'incompatible');
    await assert.rejects(store.install(documents.id), /正在处理任务/);
  });
  await store.installOffline(documents.id, documents.sha256, documents.filename);
  assertDocuments(host, 'enabled');
  assert.equal(await readFile(host.publicFile(documents.id, 'ui.js'), 'utf8'), 'fixture');
  for (const damage of [
    () => unlink(path.join(dest, 'ui.css')),
    () => writeFile(path.join(dest, 'ui.js'), ''),
    () => unlink(path.join(dest, 'plugin.json')),
    () => writeFile(path.join(dest, 'plugin.json'), '{}'),
    () => rm(dest, { recursive: true }),
  ]) {
    await damage();
    assertDocuments(host, 'incompatible');
    await assert.rejects(store.change(documents.id, 'enable'), /匹配/);
    await store.install(documents.id, true);
    assertDocuments(host, 'enabled');
  }
  await store.change(documents.id, 'disable');
  assertDocuments(host, 'disabled');
  await unlink(path.join(dest, 'ui.js'));
  await store.installOffline(documents.id, documents.sha256, documents.filename);
  assertDocuments(host, 'disabled');
  await store.change(documents.id, 'enable');
  assertDocuments(host, 'enabled');
});

test('a corrupt marker affects only its own plugin and can be replaced or uninstalled', async t => {
  const { directory, documents, host, store } = await fixture(t);
  const marker = path.join(directory, documents.id + '.json');
  for (const broken of ['{', 'null', '{"sha256":"../excel","status":"enabled"}',
    JSON.stringify({ sha256: documents.sha256, status: 'wrong' })]) {
    await writeFile(marker, broken);
    assertDocuments(host, 'incompatible');
    await store.install(documents.id);
    assertDocuments(host, 'enabled');
  }
  await writeFile(marker, '{');
  await store.change(documents.id, 'uninstall');
  assertDocuments(host, 'available');
});
