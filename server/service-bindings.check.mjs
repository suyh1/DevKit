import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, realpath, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { pluginManifest, publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
import { pluginBase } from './plugin-catalog.mjs';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { createPluginServices, serviceBindings } from './plugin-services.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const service = `export function register(bindings) {
  const target = 'suyh1/second/workspaces/panel';
  return {
    dependencies: { monitor: ['get'], notes: ['list'], [target]: ['receive', 'open'] },
    async open({ plugins, managers, directory, section, entryKey }) {
      return {
        request: action => action === 'receive' ? entryKey : ({ managers, plugins, bindings, directory, section, entryKey }),
        async serve(stream, response, url, enabled) {
          const chunks = [];
          for await (const chunk of stream) chunks.push(chunk);
          if (enabled()) return Buffer.concat(chunks).toString();
        },
      };
    },
    desktop: (manager, action, value, context) => ({ data: context }),
    download: 'download',
    command: (manager, [action]) => manager.request(action),
    async shared(manager, action, value, context) {
      const { managers } = manager.request('probe');
      if (action === 'relay-sample') return managers.service(target).request(value.action, value, { review: true });
      if (action === 'download') return value;
      if (action === 'save') {
        await managers.monitor()?.request('get');
        context.access.authorize();
        context.access.ensureCurrentSession();
      }
      return { section: context.section, access: context.services[context.section] };
    }
  };
}`;

async function fixture(t, names = ['panel'], options = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'signed-service-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const read = { surfaces: ['portal'], permission: 'enabled', write: false, scope: 'shared', maxBytes: 64 };
  const reviewer = { id: 'review', label: '核阅', risk: 'write' };
  const actions = JSON.stringify({ 'workspaces/panel': {
    probe: { ...read, surfaces: ['service','cli'] }, open: { ...read, surfaces: ['desktop'] },
    command: { ...read, surfaces: ['cli'] }, download: { ...read, methods: ['GET','POST'] },
    'relay-sample': read, receive: { ...read, surfaces: ['plugin'], permission: reviewer.id, write: true },
    ...(options.publicRoute && { public: { ...read, surfaces: ['anonymous'], methods: ['POST'] } }),
    ...(options.rules ?? {}),
    inspect: read, save: { ...read, permission: reviewer.id, write: true },
  } });
  const files = { 'ui.js': 'export const bindings=[];', 'server/service.mjs': service, 'server/actions.json': actions };
  const entries = [];
  for (const id of names) {
    const manifest = pluginManifest('panel', '1.0.0', {
      id, logicalId: id, assets: { files: Object.keys(files).sort(), web: [] },
      permissions: [reviewer],
      service: { version: 1, digest: digest(service), actionsDigest: options.digest ?? digest(actions),
        ...(options.publicRoute && { publicRoute: true }) },
    });
    const zip = new JSZip();
    zip.file('plugin.json', JSON.stringify(manifest));
    for (const [name, data] of Object.entries(files)) zip.file(name, data, { createFolders: false });
    const bytes = await zip.generateAsync({ type: 'nodebuffer' });
    const filename = id + '-1.0.0.devkit-plugin';
    entries.push({ ...manifest, filename, url: pluginBase + filename, size: bytes.length, sha256: digest(bytes) });
    await writeFile(path.join(directory, filename), bytes);
  }
  await writeFile(path.join(directory, 'plugin-catalog-v3.json'), signedCatalog(...entries));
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
      await assert.rejects(runtime.call('panel', 'probe'), /同名/);
      const initial = await runtime.call(first, 'probe'), alternate = await runtime.call(other, 'probe');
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
      const guest = (section, action = 'inspect') => runtime.guest({
        section, token: 'session', action, services: { panel: { enabled: true, review: true },
          [first]: { enabled: false }, [other]: { enabled: true, review: false } },
        request: { method: 'POST' }, session: { visitor: 'reader' }, body: async () => ({}),
        ensureCurrentSession() {}, json: (status, body) => ({ status, body }),
        audit: { record: (...args) => records.push(args) },
      });
      assert.equal((await guest(first)).status, 404);
      assert.deepEqual((await guest(other)).body, { section: 'panel', access: { enabled: true, review: false } });
      await assert.rejects(guest(other, 'save'), { status: 403 });
      assert.deepEqual(records, [['reader', other + '.inspect', 'ok'], ['reader', other + '.save', 'denied']]);
      await plugins.change(order[0], 'disable');
      assert.equal((await runtime.call(other, 'probe')).directory, alternate.directory);
      await assert.rejects(runtime.call(first, 'probe'), { status: 404 });
    } finally { await runtime.close(); }
  }
});

function visitorRequest(runtime, services, section = 'panel') {
  const records = [];
  let current = true;
  const send = (action, input = {}, overrides = {}) => runtime.guest({
    section, action, services, token: 'signed-in', session: { visitor: 'reader' },
    request: { method: 'POST' }, body: async limit => { assert.equal(limit, 64); return input; },
    ensureCurrentSession() { if (!current) throw Object.assign(Error('revoked'), { status: 401 }); },
    json: (status, data) => ({ status, data }), audit: { record: (...args) => records.push(args) }, ...overrides,
  });
  return { send, records, revoke() { current = false; } };
}

test('a signed service reading the built-in monitor receives only its visitor project scope', async t => {
  const { plugins, directory } = await fixture(t);
  const calls = [];
  const runtime = createPluginServices({ plugins, directory, managers: {
    monitor: () => ({ request: (_action, _payload, access) => calls.push(access) }),
  } });
  try {
    const services = { panel: { enabled: true, review: true }, monitor: { enabled: true }, projects: { enabled: true } };
    const { send } = visitorRequest(runtime, services);
    const projectAllow = new Set(['production:orders']);
    assert.equal((await send('save', {}, { projectAllow })).status, 200);
    assert.equal(calls[0].allowProjects, true);
    assert.deepEqual(calls[0].projectAllow, projectAllow);
    assert.equal(calls[0].allowWebhook, false);
    assert.equal(calls[0].allowEdit, false);
    services.projects.enabled = false;
    assert.equal((await send('save')).status, 200);
    assert.equal(calls[1].allowProjects, false);
  } finally { await runtime.close(); }
});

test('signed operations restrict callers, body, bytes, verbs, deferred writes, audit and session changes', async t => {
  const { plugins, directory } = await fixture(t);
  let beforeWrite = () => {};
  const runtime = createPluginServices({ plugins, directory, managers: {
    monitor: () => ({ request: () => beforeWrite() }),
  } });
  const panel = { enabled: true, review: false };
  const visitor = visitorRequest(runtime, { panel, monitor: { enabled: true } });
  const { send, records } = visitor;
  try {
    await assert.rejects(runtime.call('panel', 'open'), { status: 403 });
    await assert.rejects(runtime.desktop('panel', 'probe'), { status: 403 });
    await assert.rejects(runtime.desktop('panel', 'open', '大'.repeat(22)), { status: 413 });
    await assert.rejects(runtime.command('panel', ['open']), { status: 403 });
    await assert.rejects(runtime.desktop('panel', 'not-a-public-name', { text: 'private input' }), { status: 403 });
    const history = await runtime.auditLog.recent();
    assert.ok(history.some(row => row.action === 'suyh1/panel/workspaces/panel.command' && row.outcome === 'denied'));
    assert.doesNotMatch(JSON.stringify(history), /private input|not-a-public-name/);
    assert.equal((await runtime.command('panel', ['probe'])).section, 'panel');
    await assert.rejects(send('open', {}, { body: assert.fail }), { status: 403 });
    await assert.rejects(send('absent', {}, { body: assert.fail }), { status: 403 });
    assert.equal(records.at(-1)[1], 'suyh1/panel/workspaces/panel.unknown');
    await assert.rejects(send('save', { review: true }, { body: assert.fail }), { status: 403 });
    await assert.rejects(send('inspect', {}, { request: { method: 'GET' }, body: assert.fail }), { status: 405 });
    assert.deepEqual((await send('download', {}, { request: { method: 'GET' }, body: assert.fail,
      url: new URL('https://example.invalid/?file=one') })).data, { file: 'one' });
    assert.deepEqual((await send('download', { file: 'two' })).data, { file: 'two' });
    await assert.rejects(send('inspect', { text: '大'.repeat(20) }), { status: 413 });
    panel.review = true;
    beforeWrite = () => { panel.review = false; };
    await assert.rejects(send('save'), { status: 403 });
    beforeWrite = () => {};
    panel.review = true;
    assert.equal((await send('save')).status, 200);
    beforeWrite = visitor.revoke;
    await assert.rejects(send('save'), { status: 401 });
    assert.deepEqual(records.filter(row => row[1].endsWith('.save')).map(row => row[2]),
      ['denied', 'denied', 'ok', 'denied']);
    assert.ok(records.every(([actor, key]) => actor === 'reader' && key.startsWith('suyh1/panel/workspaces/panel.')));
  } finally { await runtime.close(); }
});

test('cross-package calls check both signed surfaces and the visitor grants of the exact namesake', async t => {
  const { plugins, directory } = await fixture(t, ['first', 'second']);
  const runtime = createPluginServices({ plugins, directory });
  const first = 'suyh1/first/workspaces/panel', second = 'suyh1/second/workspaces/panel';
  const rights = { enabled: true, review: false };
  const { send, records } = visitorRequest(runtime, {
    panel: { enabled: true, review: true }, [first]: { enabled: true, review: true }, [second]: rights,
  }, first);
  try {
    await assert.rejects(send('relay-sample', { action: 'receive' }), { status: 403 });
    rights.review = true;
    assert.equal((await send('relay-sample', { action: 'receive' })).data, second);
    await assert.rejects(send('relay-sample', { action: 'open' }), { status: 403 });
    await assert.rejects(send('relay-sample', { action: 'probe' }), { status: 403 });
    rights.enabled = false;
    await assert.rejects(send('relay-sample', { action: 'receive' }), { status: 403 });
    assert.deepEqual(records.filter(row => row[1] === second + '.receive').map(row => row[2]), ['denied','ok','denied']);
  } finally { await runtime.close(); }
});

test('the public transport requires explicit anonymous access and checks the stream as it arrives', async t => {
  const { plugins, directory } = await fixture(t, ['panel'], { publicRoute: true });
  const runtime = createPluginServices({ plugins, directory });
  let enabled = true;
  const request = (chunks, method = 'POST') => runtime.serve('panel', {
    method, headers: {}, async *[Symbol.asyncIterator]() { yield* chunks; },
  }, {}, new URL('https://example.invalid/panel/'), () => enabled);
  try {
    assert.equal(await request([Buffer.from('a'), Buffer.from('b')]), 'ab');
    assert.equal(await request([Buffer.from('sensitive content')]), 'sensitive content');
    const audit = await runtime.auditLog.recent();
    assert.equal(audit.filter(row => row.action === 'suyh1/panel/workspaces/panel.public').length, 1);
    assert.equal(audit[0].visitor, '匿名访问');
    assert.equal(JSON.stringify(audit).includes('sensitive content'), false);
    await assert.rejects(request([Buffer.alloc(33), Buffer.alloc(32)]), { status: 413 });
    await assert.rejects(request([], 'GET'), { status: 405 });
    await assert.rejects(request((function* () { yield Buffer.alloc(1); enabled = false; yield Buffer.alloc(1); })()),
      { status: 404 });
    await assert.rejects(request([]), { status: 404 });
    await assert.rejects(runtime.desktop('panel', 'public'), { status: 403 });
  } finally { await runtime.close(); }
});

test('signed fixtures reject forged policy bytes, undeclared grants and altered files after installation', async t => {
  await assert.rejects(fixture(t, ['panel'], { digest: 'a'.repeat(64) }), /签名/);
  const invalid = { surfaces: ['portal'], write: true, permission: 'foreign', scope: 'own', maxBytes: 64 };
  await assert.rejects(fixture(t, ['panel'], { rules: { invalid } }), /service.actions/);
  const { plugins } = await fixture(t);
  const pkg = plugins.current('panel');
  assert.throws(() => plugins.publicFile('panel', 'server/actions.json'));
  assert.equal(plugins.serviceAction('panel', pkg.sha256, 'workspaces/panel', 'save').write, true);
  await writeFile(plugins.file('panel', 'server/actions.json'), '{}');
  assert.equal(plugins.current('panel'), undefined);
  assert.equal(plugins.serviceAction('panel', pkg.sha256, 'workspaces/panel', 'save'), undefined);
});

test('declared host picker requires both its plugin permission and an authenticated administrator', async t => {
  const action = 'browse-host-path';
  const rule = { surfaces: ['portal'], permission: 'review', scope: 'own', write: false, maxBytes: 65536 };
  const { plugins, directory } = await fixture(t, ['panel'], { rules: { [action]: rule } });
  const configs = path.join(directory, 'configs');
  await mkdir(configs);
  const runtime = createPluginServices({ plugins, directory: configs });
  try {
    const services = { panel: { enabled: true, review: true } };
    const { send, revoke } = visitorRequest(runtime, services);
    const admin = { session: { visitor: 'operator', remoteAdmin: true } };
    assert.equal((await send(action, {}, { body: async () => ({ remoteAdmin: true }) })).status, 403);
    const input = { kind: 'directory', directory: await realpath(directory) };
    admin.body = async () => input;
    const result = await send(action, input, admin);
    assert.equal(result.status, 200);
    assert.ok(result.data.entries.some(item => item.name === 'profile'));
    assert.ok(!result.data.entries.some(item => item.name === 'configs'));
    const password = { session: { visitor: '', remoteAdmin: true }, body: admin.body };
    assert.deepEqual(await send(action, input, password), result);
    for (const remoteAdmin of [undefined, false, 'true', 1]) {
      const session = { visitor: '', remoteAdmin };
      const body = async () => ({ ...input, remoteAdmin: true, visitor: 'operator' });
      assert.equal((await send(action, input, { session, body })).status, 403);
    }
    await assert.rejects(send(action, input, { ...password, token: '' }), { status: 403 });
    services.panel.review = false;
    await assert.rejects(send(action, input, admin), { status: 403 });
    await assert.rejects(send(action, input, password), { status: 403 });
    services.panel.review = true;
    await assert.rejects(send(action, input, { ...password, body: async () => { revoke(); return input; } }), { status: 401 });
  } finally { await runtime.close(); }
});
