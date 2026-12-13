import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { pluginManifest, publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
import { pluginBase } from './plugin-catalog.mjs';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { createPluginServices, serviceBindings } from './plugin-services.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const service = `export function register(bindings) {
  return {
    dependencies: { monitor: ['get'], notes: ['list'] },
    async open({ plugins, managers, directory, section, entryKey }) {
      return { request: () => ({ managers, plugins, bindings, directory, section, entryKey }) };
    },
    desktop: (manager, action, value, context) => ({ data: context }),
    shared: (manager, action, value, context) => ({ section: context.section, access: context.services[context.section] })
  };
}`;

async function fixture(t, names = ['panel']) {
  const directory = await mkdtemp(path.join(tmpdir(), 'signed-service-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const files = { 'ui.js': 'export const bindings=[];', 'server/service.mjs': service };
  const entries = [];
  for (const id of names) {
    const manifest = pluginManifest('panel', '1.0.0', {
      id, logicalId: id, assets: { files: Object.keys(files).sort(), web: [] },
      service: { version: 1, digest: digest(service) },
    });
    const zip = new JSZip();
    zip.file('plugin.json', JSON.stringify(manifest));
    for (const [name, data] of Object.entries(files)) zip.file(name, data, { createFolders: false });
    const bytes = await zip.generateAsync({ type: 'nodebuffer' });
    const filename = id + '-1.0.0.devkit-plugin';
    entries.push({ ...manifest, filename, url: pluginBase + filename, size: bytes.length, sha256: digest(bytes) });
    await writeFile(path.join(directory, filename), bytes);
  }
  await writeFile(path.join(directory, 'official-plugins.json'), signedCatalog(...entries));
  const plugins = createOfficialPluginStore({ directory: path.join(directory, 'profile'), publicKey, fetchPackage: () => assert.fail() });
  for (const { filename } of entries) await plugins.importFile(path.join(directory, filename));
  return { plugins, directory };
}

test('signed service registration and open expose a read-only package view and declared operations', async t => {
  const { plugins, directory } = await fixture(t);
  const runtime = createPluginServices({ plugins, directory, managers: {
    profile: directory, privateApi: () => 'private',
    monitor: () => ({ request: action => action, close: assert.fail }),
    lan: () => ({
      displayHosts: { find: () => ({ mode: 'screen', secret: 'credential' }) },
      hostRequest: async () => [{ id: 'one', keyPath: 'private', encryptedKey: 'private' }],
      sharedHosts: () => [{ id: 'one', fingerprint: 'private' }], close: assert.fail,
    }),
  } });
  try {
    const { managers, plugins: view, bindings } = await runtime.call('panel', 'probe');
    assert.equal(bindings.officialPlugins, view);
    assert.ok(Object.isFrozen(view) && Object.isFrozen(managers));
    assert.deepEqual(Object.keys(view).sort(), ['current', 'file', 'has', 'onChange', 'withPlugin']);
    assert.deepEqual(view.current('panel'), { sha256: plugins.current('panel').sha256 });
    assert.equal(view.file('panel', 'server/service.mjs'), plugins.file('panel', 'server/service.mjs'));
    assert.throws(() => view.file('panel', '../plugin.json'), { status: 403 });
    assert.equal(managers.profile, undefined);
    assert.equal(managers.privateApi, undefined);
    assert.throws(() => managers.profileFile('../other.json'), { status: 403 });
    assert.equal(managers.monitor().request('get'), 'get');
    assert.throws(() => managers.monitor().request('stop'), { status: 403 });
    assert.throws(() => managers.service('notes').request('write'), { status: 403 });
    const lan = managers.lan();
    assert.equal(lan.close, undefined);
    assert.equal(lan.displayHosts.find('one'), undefined);
    assert.throws(() => lan.displayHosts.password({ id: 'one' }), { status: 403 });
    assert.equal(lan.sharedHosts()[0].fingerprint, undefined);
    const [summary] = await lan.hostRequest('list');
    assert.equal(summary.keyPath, undefined);
    assert.equal(summary.encryptedKey, undefined);
    await assert.rejects(lan.hostRequest('remove'), { status: 403 });
  } finally { await runtime.close(); }
});

test('server package view denies unrelated executables, even with the same local filename', () => {
  const pkg = { id: 'another', kind: 'workspace', sha256: 'new', assets: { files: ['server/module.mjs'] } };
  const { officialPlugins } = serviceBindings({ current: () => pkg, file: assert.fail }, { id: 'panel', sha256: 'old' });
  assert.throws(() => officialPlugins.file(pkg.id, 'server/module.mjs'), { status: 403 });
});

test('parallel service leases survive exclusive lock handover and release every marker', async t => {
  const { plugins } = await fixture(t);
  let calls = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let i = 0; i < 12; i++) await plugins.withPlugin('panel', () => { calls++; });
  }));
  assert.equal(calls, 48);
  assert.equal((await readdir(path.join(plugins.directory, 'panel'))).some(name => name === '.lock' || name.startsWith('use-')), false);
  await plugins.change('panel', 'disable');
  assert.equal(plugins.has('panel'), false);
});

test('namesake backends keep storage, desktop dialogs, visitor grants and audit scopes separate', async t => {
  for (const order of [['first', 'second'], ['second', 'first']]) {
    const { plugins, directory } = await fixture(t, order);
    const runtime = createPluginServices({ plugins, directory });
    try {
      const full = id => 'suyh1/' + id + '/workspaces/panel';
      const [first, other] = order.map(full);
      await assert.rejects(runtime.call('panel'), /同名/);
      const initial = await runtime.call(first), alternate = await runtime.call(other);
      assert.equal(initial.directory, directory);
      assert.equal(initial.section, 'panel');
      assert.equal(initial.entryKey, first);
      assert.equal(alternate.section, 'panel');
      assert.equal(alternate.entryKey, other);
      assert.equal(path.dirname(alternate.directory), path.join(directory, 'plugin-data'));
      const window = { private: true }, options = { properties: ['openDirectory'] };
      const { data } = await runtime.desktop(other, 'open', {}, {
        window, dialog: { showOpenDialog: (...args) => args, showMessageBox: assert.fail },
      });
      assert.equal(data.window, undefined);
      assert.equal(data.section, 'panel');
      assert.equal(data.entryKey, other);
      assert.equal(data.dialog.showMessageBox, undefined);
      assert.deepEqual(data.dialog.showOpenDialog(options), [window, options]);
      const records = [];
      const guest = section => runtime.guest({
        section, action: 'save', services: { panel: { enabled: true, edit: true },
          [first]: { enabled: false }, [other]: { enabled: true, edit: false } },
        request: { method: 'POST' }, session: { visitor: 'reader' }, body: async () => ({}),
        ensureCurrentSession() {}, json: (status, body) => ({ status, body }),
        audit: { record: (...args) => records.push(args) },
      });
      assert.equal((await guest(first)).status, 404);
      assert.deepEqual((await guest(other)).body, { section: 'panel', access: { enabled: true, edit: false } });
      assert.deepEqual(records, [['reader', other + '.save', 'ok']]);
      await plugins.change(order[0], 'disable');
      assert.equal((await runtime.call(other)).directory, alternate.directory);
      await assert.rejects(runtime.call(first), { status: 404 });
    } finally { await runtime.close(); }
  }
});
