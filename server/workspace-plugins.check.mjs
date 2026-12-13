import { fixtureSharing, fixture as serviceFixture, serviceTest, guestFixtures } from '../scripts/service-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { emptySharingServices, visitorServices } from '../shared/sharing.mjs';
const { createKnowledgeBase } = await serviceFixture('documents');
import { configureOfficialPlugins } from './official-plugins.mjs';
import { createProjectHost } from './project-host.mjs';
import { createProjectStore } from './project-store.mjs';
import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
import catalog from '../test/fixtures/v1-signed.json' with { type: 'json' };
import { sharedPluginSnapshot, workspacePluginFor as routeProvider } from './workspace-plugins.mjs';

const legacySections = catalog.plugins.flatMap(p=>p.contributes.workspaces??[]).map(id=>({id,permissions:[]}));
const workspaceIds = catalog.plugins.filter(p=>p.capability==='workspace-ui-v1').map(p=>p.id);
const workspacePluginFor = (section,action) => routeProvider(section,action,createPluginRegistry(catalog.plugins));

test('workspace routes keep base SSH and local tools separate from optional workspaces', () => {
  const sections = emptySharingServices(legacySections);
  for (const id of workspaceIds) {
    if (['documents', 'terminal-tools', 'remote-desktop'].includes(id)) {
      assert.equal(workspacePluginFor(id), undefined, id);
      continue;
    }
    assert.ok(Object.hasOwn(sections, id), id);
    assert.equal(workspacePluginFor(id, 'get'), id);
  }
  for (const section of ['knowledge', 'dev-docs']) assert.equal(workspacePluginFor(section, 'save'), 'documents');
  for (const action of ['open-rdp', 'rdp-open', 'vnc-open']) assert.equal(workspacePluginFor('lan-hosts', action), 'remote-desktop');
  for (const action of ['list', 'terminal-open', 'file-open']) assert.equal(workspacePluginFor('lan-hosts', action), undefined);
  for (const section of ['projects', 'http', 'transfer', 'code-format', 'unknown']) assert.equal(workspacePluginFor(section), undefined);
});

test('guest revisions use the installed digest, active status and the intersection of service and visitor grants', () => {
  const ids = [...workspaceIds, 'linux-manual', 'project-archive', 'project-todos', 'mock-data', 'telnet', 'file-transfer', 'code-format'];
  const active = catalog.plugins.filter(p => ids.includes(p.id) && !['whiteboard', 'relay'].includes(p.id));
  const plugins = { snapshot: () => ({
    registry: createPluginRegistry(active),
    revisions: Object.fromEntries(active.map(p => [p.id, 'installed-' + p.id])),
  }) };
  const publisher = emptySharingServices(legacySections), visitor = emptySharingServices(legacySections);
  for (const grants of [publisher, visitor]) {
    for (const key of ['knowledge', 'lan-hosts', 'whiteboard', 'relay', 'git']) grants[key].enabled = true;
  }
  publisher.git.enabled = false;
  publisher['lan-hosts'].terminal = publisher['lan-hosts'].files = publisher['lan-hosts'].rdp = true;
  visitor['lan-hosts'].files = true;
  const visible = () => sharedPluginSnapshot(plugins, visitorServices(publisher, visitor)).revisions;
  assert.deepEqual(sharedPluginSnapshot(undefined, publisher).revisions, {});
  assert.deepEqual(visible(), { documents: 'installed-documents' });
  visitor['lan-hosts'].rdp = true;
  assert.deepEqual(visible(), { documents: 'installed-documents', 'remote-desktop': 'installed-remote-desktop' });
  visitor['lan-hosts'].terminal = true;
  visitor['lan-hosts'].rdp = false;
  for (const key of ['dev-docs', 'project-todos', 'project-archive', 'mock']) publisher[key].enabled = visitor[key].enabled = true;
  assert.deepEqual(Object.keys(visible()).sort(), [
    'documents', 'file-transfer', 'linux-manual', 'mock-data', 'project-archive', 'project-todos', 'telnet', 'terminal-tools',
  ]);
});

async function freePort() {
  const server = http.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

serviceTest('a running portal serves only signed and authorized resources, preserves independent document access and stays offline', {
  skip: process.env.DEVKIT_TEST_PLUGINS !== '1',
}, async t => {
  const { testPackage } = await import('../scripts/test-plugins.mjs');
  const ids = ['documents', 'linux-manual', 'mock-data', 'project-archive', 'terminal-tools', 'remote-desktop', 'telnet', 'file-transfer'];
  const packages = await Promise.all(ids.map(testPackage));
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-workspace-plugins-'));
  const configs = path.join(root, 'configs'), dist = path.join(root, 'dist');
  let host;
  t.after(async () => {
    await host?.stop();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  await mkdir(path.join(dist, '.vite'), { recursive: true });
  await writeFile(path.join(dist, 'portal.html'), 'portal');
  await writeFile(path.join(dist, '.vite/manifest.json'), JSON.stringify({ 'portal.html': { file: 'portal.html' } }));
  const downloads = [];
  const plugins = configureOfficialPlugins(path.join(root, 'plugins'), {
    catalogFile:path.resolve('test/fixtures/v1-signed.json'),
    fetchPackage: async url => { downloads.push(url); throw new Error('Offline portal'); },
  });
  const knowledge = await createKnowledgeBase(configs), docs = await createKnowledgeBase(configs, 'dev-docs');
  const lanCalls = [];
  const lan = { release() {}, sharedHosts: () => [], hostRequest(action) { lanCalls.push(action); return {}; } };
  host = await createProjectHost(await createProjectStore(configs), dist, {
    pluginServices: guestFixtures({ knowledge: ['documents', knowledge], 'dev-docs': ['documents', docs] }), lan: () => lan,
  });
  const services = emptySharingServices(fixtureSharing), viewer = emptySharingServices(fixtureSharing), writer = emptySharingServices(fixtureSharing);
  services.knowledge = { enabled: true, edit: true };
  services['dev-docs'] = { enabled: true, edit: true };
  services['lan-hosts'] = { enabled: true, terminal: true, files: true, rdp: true };
  services['project-archive'].enabled = services.mock.enabled = true;
  viewer.knowledge.enabled = true;
  viewer['lan-hosts'] = { enabled: true, files: true };
  writer['dev-docs'] = { enabled: true, edit: true };
  writer['lan-hosts'] = { enabled: true, terminal: true };
  const { addresses: [address] } = await host.start({
    host: '127.0.0.1', port: await freePort(), password: 'publisher-test', services, visitors: [
      { name: 'viewer', password: 'viewer-test', services: viewer },
      { name: 'writer', password: 'writer-test', services: writer },
    ],
  });
  const origin = new URL(address).origin, catalog = '/api/official-plugins', assets = '/official-plugins/assets/';
  const get = (route, cookie = '') => fetch(origin + route, { headers: { Cookie: cookie } });
  const post = (route, cookie = '', body = {}, source = origin) => fetch(origin + '/api/' + route, {
    method: 'POST', headers: { Cookie: cookie, Origin: source, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  async function login(visitor = '') {
    const response = await post('sharing/login', '', { visitor, password: (visitor || 'publisher') + '-test' });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  }
  async function expectPlugins(cookie, expected) {
    const response = await get(catalog, cookie);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { installed, revisions, registry, styles } = await response.json();
    assert.deepEqual(registry.tools, {});
    assert.equal(registry.workspaces['lan-hosts'], 'core');
    assert.equal(registry.workspaces.knowledge, expected.includes('documents') && cookie !== editor ? 'documents' : undefined);
    assert.equal(registry.workspaces['dev-docs'], expected.includes('documents') && cookie !== reader ? 'documents' : undefined);
    assert.equal(registry.features['linux-manual'], expected.includes('linux-manual') ? 'linux-manual' : undefined);
    assert.equal(registry.protocols.ftp, expected.includes('file-transfer') ? 'file-transfer' : undefined);
    assert.deepEqual(styles.sort(), expected.filter(id => id === 'documents' || id === 'project-archive').sort());
    assert.deepEqual(installed.sort(), [...expected].sort());
    assert.deepEqual(revisions, Object.fromEntries(expected.map(id => [id, plugins.current(id).sha256])));
  }
  const owner = await login(), reader = await login('viewer'), editor = await login('writer');
  await expectPlugins(owner, []);
  assert.equal((await post('knowledge/list', owner)).status, 404);
  assert.equal((await get(assets + 'documents/ui.js', owner)).status, 404);
  for (const file of packages) await plugins.importFile(file);
  assert.equal((await get(catalog)).status, 401);
  assert.equal((await get(assets + 'documents/ui.js')).status, 401);
  assert.equal((await post('official-plugins', owner)).status, 405);
  await expectPlugins(owner, ids);
  await expectPlugins(reader, ['documents']);
  await expectPlugins(editor, ['documents', 'linux-manual', 'terminal-tools', 'telnet']);
  for (const name of ['ui.js', 'ui.css']) {
    const response = await get(assets + 'documents/' + name, reader);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(response.headers.get('content-security-policy'), /connect-src 'self';/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile(plugins.publicFile('documents', name)));
  }
  for (const name of ['terminal-tools/ui.js', 'remote-desktop/ui.js', 'project-archive/ui.js']) {
    assert.equal((await get(assets + name, owner)).status, 200, name);
    assert.equal((await get(assets + name, reader)).status, 404, name);
  }
  for (const name of ['telnet/server/driver.mjs', 'file-transfer/server/driver.mjs', 'project-archive/server/project-archive.mjs',
    'linux-manual/manual.json', 'mock-data/tool.js', 'mock-data/server/mock-service.mjs', 'documents/package.json']) {
    assert.equal((await get(assets + name, owner)).status, 404, name);
  }
  const article = { title: '部署手册', body: '部署步骤' };
  assert.equal((await post('knowledge/create', reader, article)).status, 403);
  assert.equal((await post('dev-docs/list', reader)).status, 404);
  assert.equal((await post('knowledge/list', editor)).status, 404);
  assert.equal((await post('dev-docs/create', editor, article, 'https://example.invalid')).status, 403);
  assert.equal((await post('dev-docs/create', editor, article)).status, 200);
  assert.deepEqual(await (await post('knowledge/list', reader)).json(), []);
  assert.equal((await post('knowledge/create', owner, article)).status, 200);
  for (const action of ['terminal-open', 'terminal-read', 'file-open', 'vnc-open']) {
    assert.equal((await post('lan-hosts/' + action, reader)).status, 403, action);
  }
  assert.equal((await post('lan-hosts/file-open', editor)).status, 403);
  assert.equal((await post('lan-hosts/terminal-open', editor)).status, 200);
  assert.deepEqual(lanCalls, ['terminal-open']);

  await plugins.change('documents', 'disable');
  await expectPlugins(reader, []);
  assert.equal((await get(assets + 'documents/ui.js', reader)).status, 404);
  assert.equal((await post('knowledge/list', reader)).status, 404);
  assert.equal((await post('dev-docs/create', editor, article)).status, 404);
  await plugins.change('documents', 'enable');
  assert.deepEqual((await (await post('knowledge/list', reader)).json()).map(page => page.body), [article.body]);
  await post('sharing/logout', reader);
  assert.equal((await get(assets + 'documents/ui.js', reader)).status, 401);
  assert.deepEqual(downloads, []);
});
