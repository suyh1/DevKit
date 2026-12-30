import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { execFileSync } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  realpath,
  symlink,
  rm,
} from "node:fs/promises";
import { createProjectStore } from "./project-store.mjs";
import { createProjectHost } from "./project-host.mjs";
import { createAuditLog } from "./sharing-visitors.mjs";
import { createNginxManager } from "./nginx-manager.mjs";
import { managedRequest } from "./managed-workspace.mjs";
import { createOpsHub } from "./ops-hub.mjs";
import { restoredServices, sharingDeclarations, sharingProviders, emptySharingServices, sharingServices } from "../shared/sharing.mjs";
import { passwordAdminFromEnvironment, sharingFromEnvironment } from "./sharing-environment.mjs";
import { createApiWorkspace } from './api-workspace.mjs';
import { initialApiState, newApiEndpoint } from '../shared/api-workspace.mjs';

test('the portal exposes only its own worker chunks, caches public builds and revalidates HTML', async () => fixture(async ({root,options,host}) => {
  const dist = path.join(root,'dist'), name = 'assets/view.worker-aBcd_123.js';
  const body = '/* public worker */'.repeat(100);
  await mkdir(path.join(dist,'assets'));
  await writeFile(path.join(dist,name),body);
  await writeFile(path.join(dist,'assets/private.worker-aBcd_123.js'),body);
  await writeFile(path.join(dist,'.vite/manifest.json'),JSON.stringify({
    'portal.html':{file:'portal.html',dynamicImports:['view']},
    view:{file:'assets/view-Bcda_123.js',assets:[name]},
    'index.html':{file:'index.html',assets:['assets/private.worker-aBcd_123.js']},
  }));
  const services = emptySharingServices();
  services.projects.enabled = true;
  const { addresses:[base] } = await host.start({...options,services});
  assert.equal((await fetch(base+'assets/private.worker-aBcd_123.js')).status,404);
  const html = await fetch(base);
  assert.equal(html.headers.get('cache-control'),'no-cache');
  assert.equal((await fetch(base,{headers:{'if-none-match':html.headers.get('etag')}})).status,304);
  const headers = {'accept-encoding':'gzip'};
  const head = await fetch(base+name,{headers,method:'HEAD'});
  assert.equal(head.headers.get('content-encoding'),'gzip');
  assert.equal(await head.text(),'');
  for (const asset of await Promise.all([fetch(base+name,{headers}),fetch(base+name,{headers})])) {
    assert.match(asset.headers.get('cache-control'),/immutable/);
    assert.equal(asset.headers.get('content-encoding'),'gzip');
    assert.equal(asset.headers.get('vary'),'Accept-Encoding');
    assert.equal(await asset.text(),body);
  }
  const uncompressed = await fetch(base+name,{headers:{'accept-encoding':'gzip;q=0, *;q=1'}});
  assert.equal(uncompressed.headers.get('content-encoding'),null);
  assert.equal(await uncompressed.text(),body);
  await writeFile(path.join(dist,name),body.toUpperCase());
  assert.equal(await (await fetch(base+name,{headers})).text(),body.toUpperCase());
}));

test('managed workspaces intersect each forwarded right and keep Nginx configuration reads non-executable', async () => {
  const manager = { request: (action, payload, options) => options };
  const all = { edit: true, control: true, backend: true };
  const none = { edit: false, control: false, backend: false };
  const readOnly = { session: 'guest', allowBackend: false, allowEdit: false, allowControl: false, allowExecution: false };
  for (const invalid of [none, {}, { edit: 'true', control: 1, backend: 'yes' }]) {
    for (const [caller, scopeAccess] of [[invalid, all], [all, invalid]]) {
      const request = action => managedRequest(manager, 'nginx', action, { scope: 'local', scopeAccess }, caller, 'guest');
      assert.deepEqual(await request('documents'), readOnly);
      for (const action of ['save-files', 'command', 'apply-draft', 'unknown']) {
        await assert.rejects(request(action), { status: 403 });
      }
    }
  }
  const admin = { ...all, remoteAdmin: true, deploy: true };
  await assert.rejects(managedRequest(manager, 'nginx', 'dist-targets', { scope: 'local' }, admin, 'guest'), { status: 403 });
  assert.deepEqual(await managedRequest(manager, 'nginx', 'documents', { scope: 'local' }, admin, 'guest'), readOnly);
  const limits = { scope: 'local', scopeAccess: { ...all, control: false } };
  const editor = { ...all, backend: false };
  assert.deepEqual(await managedRequest(manager, 'jar', 'config-save', limits, editor, 'guest'), { ...readOnly, allowEdit: true });
  await assert.rejects(managedRequest(manager, 'jar', 'detect-npm', limits, editor), { status: 403 });
  assert.deepEqual(await managedRequest(manager, 'nginx', 'apply-draft', { scope: 'local', scopeAccess: all }, all, 'guest'),
    { session: 'guest', allowBackend: true, allowEdit: true, allowControl: true, allowExecution: true });
});

test('network settings require distinct profile editing and host control rights', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-net-policy-'));
  const hostsPath = path.join(root, 'hosts');
  const hub = await createOpsHub(root, { hostsPath });
  t.after(async () => { await hub.close(); await rm(root, { recursive: true, force: true }); });
  await writeFile(hostsPath, '127.0.0.1 localhost\n');
  const editor = { access: { edit: true, control: false } };
  const operator = { access: { edit: false, control: true } };
  const profile = { enabled: true, name: 'fixture', content: '127.0.0.1 example.invalid' };
  await assert.rejects(hub.request('net-diag', 'save-profile', profile, operator), { status: 403 });
  const { profiles: [saved] } = await hub.request('net-diag', 'save-profile', profile, editor);
  for (const action of ['preview-hosts', 'apply-hosts', 'kill-port']) {
    await assert.rejects(hub.request('net-diag', action, {}, editor), { status: 403 });
  }
  await assert.rejects(hub.request('net-diag', 'remove-profile', saved, operator), { status: 403 });
  const preview = await hub.request('net-diag', 'preview-hosts', {}, operator);
  assert.match(preview.merged, /example\.invalid/);
  assert.equal(await readFile(hostsPath, 'utf8'), preview.current);
  assert.deepEqual(await hub.request('net-diag', 'remove-profile', saved, editor), { profiles: [] });
});

test('port actions reject outdated listener signatures before any signal', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-port-change-'));
  const sample = { protocol: 'TCP', address: '127.0.0.1', pid: 2147483646, port: 56789, process: 'fixture' };
  const hub = await createOpsHub(root, { readPorts: async () => [sample] });
  t.after(async () => { await hub.close(); await rm(root, { recursive: true, force: true }); });
  const kill = t.mock.method(process, 'kill', () => { throw Error('unexpected signal'); });
  for (const change of [{ pid: sample.pid - 1 }, { protocol: 'UDP' }, { address: '::1' }, { port: 56790 }, { process: 'changed' }]) {
    await assert.rejects(hub.request('net-diag', 'kill-port', { ...sample, ...change }), { status: 409 });
  }
  await assert.rejects(hub.request('net-diag', 'kill-port', { pid: sample.pid }), { status: 409 });
  assert.equal(kill.mock.callCount(), 0);
});

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
test('TLS listens on the configured endpoint and sends a Secure cookie', { skip: !process.env.DEVKIT_TEST_OPENSSL }, async () => fixture(async ({ root, host, options }) => {
  const key = path.join(root, 'test.key'), cert = path.join(root, 'test.crt');
  execFileSync(process.env.DEVKIT_TEST_OPENSSL, ['req', '-x509', '-newkey', 'rsa:2048', '-noenc', '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const services = emptySharingServices(); services.projects.enabled = true;
  const state = await host.start({ ...options, services, tls: { cert, key, hostname: '127.0.0.1' } });
  const [url] = state.addresses;
  assert.match(url, /^https:\/\//);
  const payload = JSON.stringify({ password: options.password }), ca = await readFile(cert);
  const response = await new Promise((resolve, reject) => {
    const req = https.request(new URL('/api/sharing/login', url), { ca, method: 'POST', headers: { Origin: url.slice(0, -1), 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } }, res => { res.resume(); res.once('end', () => resolve(res)); });
    req.once('error', reject); req.end(payload);
  });
  assert.equal(response.statusCode, 200);
  assert.match(response.headers['set-cookie'][0], /; Secure/);
  assert.ok(response.headers['strict-transport-security']);
  assert.equal((await host.audit())[0].sourceAddress, '127.0.0.1');
}));
async function fixture(work, pluginServices) {
  const root = await realpath(
    await mkdtemp(path.join(tmpdir(), "devkit-policy-")),
  );
  let store, host, echo, library;
  try {
    const dist = path.join(root, "dist");
    await mkdir(path.join(dist, ".vite"), { recursive: true });
    await writeFile(path.join(dist, "portal.html"), "portal");
    await writeFile(
      path.join(dist, ".vite/manifest.json"),
      JSON.stringify({ "portal.html": { file: "portal.html" } }),
    );
    store = await createProjectStore(path.join(root, "configs"));
    let failSave = false, readLog;
    const calls = [],
      nginx = {
        request: async (action, payload, options) => {
          calls.push({ action, payload, options });
          return { action };
        },
      };
    library = await createApiWorkspace(path.join(root, 'configs'));
    host = await createProjectHost(
      {
        ...store,
        saveSettings: (value) =>
          failSave
            ? Promise.reject(new Error("fixture settings write failed"))
            : store.saveSettings(value),
      },
      dist,
      { pluginServices, fileShares: () => ({}), nginx: () => nginx, logs: () => ({ request: () => readLog() }), library: () => ({
        get: () => library.get(),
        save: async () => ({ saved: true }),
        restore: async () => ({ restored: true }),
      }) },
    );
    echo = http.createServer((_req, res) => {
      res.setHeader("Content-Type", "text/plain");
      res.end("host response");
    });
    await new Promise((resolve) => echo.listen(0, "127.0.0.1", resolve));
    let origin, cookie;
    const options = {
      host: "127.0.0.1",
      port: await freePort(),
      password: "policy-test-only",
    };
    const call = (
      route,
      payload,
      method = payload === undefined ? "GET" : "POST",
      token = cookie,
      headers = {},
    ) =>
      fetch(origin + route, {
        method,
        headers: {
          ...headers,
          Cookie: token || "",
          Connection: "close",
          Origin: origin,
          ...(payload !== undefined
            ? { "Content-Type": "application/json" }
            : {}),
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
    const start = async (services) => {
      await host.start({ ...options, services });
      origin = host.status().addresses[0].slice(0, -1);
      const login = await call("/api/sharing/login", {
        password: options.password,
      });
      assert.equal(login.status, 200);
      cookie = login.headers.get("set-cookie").split(";")[0];
      return login.json();
    };
    await work({
      root,
      store,
      host,
      library,
      calls,
      options,
      call,
      start,
      interceptLogRead: read => { readLog = read; },
      echoUrl: `http://127.0.0.1:${echo.address().port}`,
      failSave: (value) => {
        failSave = value;
      },
    });
  } finally {
    await host?.stop();
    if (echo) {
      echo.closeAllConnections();
      await new Promise((resolve) => echo.close(resolve));
    }
    await store?.close();
    await library?.close();
    assert.equal(path.dirname(root), await realpath(tmpdir()));
    assert.ok(path.basename(root).startsWith("devkit-policy-"));
    await rm(root, { recursive: true, force: true });
  }
}

test('revoking a log grant discards the body of an already authorized read', () =>
  fixture(async ({ start, call, host, options, interceptLogRead }) => {
    const services = emptySharingServices();
    services.logs = { ...services.logs, enabled: true, jar: true };
    await start(services);
    const accepted = Promise.withResolvers(), completion = Promise.withResolvers();
    interceptLogRead(() => { accepted.resolve(); return completion.promise; });
    const pending = call('/api/logs/read', { sources: [{ id: 'a'.repeat(64) }] });
    try {
      await accepted.promise;
      services.logs.jar = false;
      await host.start({ ...options, password: '', services });
    } finally {
      completion.resolve({ results: [{ text: 'revoked-pending-secret' }] });
    }
    const response = await pending;
    assert.equal(response.status, 401);
    assert.doesNotMatch(await response.text(), /revoked-pending-secret/);
  }));

test('HTTP documentation-only visitors receive a credential-free library; sending and editing preserve existing access', () =>
  fixture(async ({ start, call, library }) => {
    const endpoint = newApiEndpoint('protected');
    endpoint.name = 'Protected example';
    endpoint.path = '/users';
    endpoint.server = 'https://user:server-secret@example.test/?access_token=query-secret&page=2';
    endpoint.auth = { ...endpoint.auth, type: 'bearer', token: 'bearer-secret', password: 'auth-password', value: 'auth-value' };
    endpoint.parameters = ['session', 'region'].map((name, index) => ({
      id: name, name, location: index ? 'query' : 'cookie', type: 'string', required: false, enabled: true, description: '', example: index ? 'shanghai' : 'cookie-secret',
    }));
    endpoint.bodyKind = 'json';
    endpoint.body = JSON.stringify({ password: 'escaped"body-secret', page: 2 });
    endpoint.requestSchema = JSON.stringify({ type: 'object', properties: { password: { type: 'string', default: 'schema-secret' } } });
    endpoint.responses = [{ id: 'ok', status: '200', description: '', contentType: 'application/json', schema: '', example: '{"token":"response-secret","cookie":{"ignored":"nested-example-secret"},"id":9223372036854775807}' }];
    await library.save({ ...initialApiState(), projects: [{
      id: 'project', name: 'Project', description: '', baseUrl: 'https://example.test/', groups: [], endpoints: [endpoint],
      environments: [{ id: 'prod', name: 'Prod', baseUrl: '', variables: [{ key: 'ACCOUNT', value: 'environment-secret', enabled: true }] }],
    }] }, 0);
    const services = emptySharingServices(); services.http.enabled = true;
    await start(services);
    const view = await (await call('/api/http/get-library', {})).json();
    const safe = view.state.projects[0].endpoints[0];
    assert.doesNotMatch(JSON.stringify(view), /bearer-secret|auth-password|auth-value|server-secret|query-secret|cookie-secret|body-secret|schema-secret|response-secret|environment-secret|nested-example-secret/);
    assert.match(safe.responses[0].example, /9223372036854775807/);
    assert.match(safe.server, /page=2/);
    assert.equal(safe.parameters[1].example, 'shanghai');
    assert.equal(JSON.parse(safe.body).page, 2);
    assert.equal((await call('/api/http/send', {})).status, 403);
    for (const http of [{ enabled: true, edit: true, send: false }, { enabled: true, edit: false, send: true }]) {
      await start({ ...services, http });
      const result = await (await call('/api/http/get-library', {})).json();
      assert.equal(result.state.projects[0].endpoints[0].auth.token, 'bearer-secret');
    }
  }));

test("fresh defaults, migration and environment overrides never grant hidden service permissions", () => {
  assert.deepEqual(sharingServices(), emptySharingServices());
  const old = sharingServices({
    canEdit: true,
    shareNginx: true,
    shareHttp: false,
    nginxControl: true,
  });
  assert.deepEqual(old, {
    projects: { enabled: true, edit: true, probe: true, configBackup: false },
    'file-shares': { enabled: false },
    transfer: { enabled: false, edit: false },
    nginx: { enabled: true, edit: true, control: true, deploy: false },
    http: { enabled: false, edit: false, send: false },
    jar: { enabled: false, edit: false, control: false, backend: false },
    monitor: { enabled: false, edit: false, control: false },
    logs: { enabled: false, jar: false, nginx: false, export: false, raw: false },
    'lan-hosts': { enabled: false, edit: false, diagnose: false, terminal: false, files: false, discover: false, wake: false },
    'net-diag': { enabled: false, edit: false, control: false },
  });
  const disabled = emptySharingServices();
  const retired = { enabled: true, edit: true };
  assert.deepEqual(sharingServices({ services: { ...old, releases: retired, snippets: retired } }), old);
  assert.throws(() => sharingServices({ services: { ...old, unknown: retired } }), /共享服务设置无效/);
  disabled.nginx = { enabled: false, edit: true, control: true };
  assert.deepEqual(sharingServices({ services: disabled }).nginx, {
    enabled: false,
    deploy: false,
    edit: false,
    control: false,
  });
  assert.equal(
    sharingServices({ canEdit: false, shareNginx: true, nginxControl: true })
      .nginx.control,
    false,
  );
  const cli = sharingFromEnvironment(
    {
      DEVKIT_SHARE_PROJECTS: "false",
      DEVKIT_SHARE_HTTP: "true",
      DEVKIT_HTTP_SEND: "true",
      DEVKIT_HTTP_EDIT: "false",
      DEVKIT_SHARE_LAN_HOSTS: "true",
      DEVKIT_SHARE_FILE_SHARES: "true",
    },
    { services: old },
  );
  assert.deepEqual(cli.projects, { enabled: false, edit: false, probe: false, configBackup: false });
  assert.deepEqual(cli.http, { enabled: true, edit: false, send: true });
  assert.deepEqual(cli['lan-hosts'], { ...old['lan-hosts'], enabled: true });
  assert.deepEqual(cli['file-shares'], { enabled: true });
  const extension = { id:'test-panel', owner:'fixture/example', permissions:[{key:'annotate'}] };
  const env={DEVKIT_SHARE_TEST_PANEL:'true',DEVKIT_TEST_PANEL_ANNOTATE:'true'};
  assert.equal(sharingFromEnvironment(env)['test-panel'],undefined);
  assert.deepEqual(sharingFromEnvironment(env,{},[extension])['test-panel'],{enabled:true,annotate:true});
  assert.throws(()=>sharingFromEnvironment(env,{},[{...extension,permissions:[{key:'annotate'},{key:'aNnotate'}]}]),/重复/);
  assert.throws(
    () => sharingFromEnvironment({ DEVKIT_HTTP_SEND: "yes" }),
    /true.*false/,
  );
  assert.throws(
    () =>
      sharingServices({
        services: {
          ...emptySharingServices(),
          http: { enabled: true, send: "true" },
        },
      }),
    /布尔值/,
  );
});

test('only host access history gets the actual peer of login, denial and logout', () =>
  fixture(async ({ host, options, call, start }) => {
    const services = emptySharingServices();
    services.projects.enabled = true;
    const session = await start(services);
    assert.ok(!JSON.stringify(session).includes('sourceAddress'));
    const origin = new URL(host.status().addresses[0]).origin;
    const spoof = '203.0.113.71';
    const response = await fetch(origin + '/api/sharing/login', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Forwarded: 'for=' + spoof, 'X-Forwarded-For': spoof, 'X-Real-IP': spoof },
      body: JSON.stringify({ password: 'rejected-password', sourceAddress: spoof }),
    });
    assert.equal(response.status, 401);
    assert.ok(!(await response.text()).includes('sourceAddress'));
    for (const route of ['/api/sharing/audit', '/api/projects/sharing-audit', '/sharing/sharing-audit.jsonl']) {
      const denied = await call(route);
      assert.equal(denied.status, route.startsWith('/api/projects/') ? 403 : 404);
      assert.ok(!(await denied.text()).includes('sourceAddress'));
    }
    assert.equal((await call('/api/projects/logout', {})).status, 200);
    const rows = await host.audit();
    assert.deepEqual(rows.map(r => [r.action, r.outcome, r.sourceAddress]), [
      ['session.logout', 'ok', '127.0.0.1'],
      ['session.login', 'denied', '127.0.0.1'],
      ['session.login', 'ok', '127.0.0.1'],
    ]);
    for (const secret of [options.password, 'rejected-password', spoof, 'devkit_project_session']) {
      assert.ok(!JSON.stringify(rows).includes(secret));
    }
  }));

test('audit keeps optional addresses compatible across rotation and the 100-row history limit', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-audit-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'audit.jsonl');
  const log = createAuditLog(file);
  const old = { at: '2025-01-01T00:00:00.000Z', visitor: '', action: 'session.login', outcome: 'ok', detail: '192.0.2.42' };
  await writeFile(file, JSON.stringify(old) + '\n' + JSON.stringify({ ...old, sourceAddress: 'secret@host' }) + '\n');
  assert.deepEqual(await log.recent(), [old, old]);
  for (const value of [undefined, 42, {}, 'a.b.c', '1.2.3.4:443', '999.2.3.4', 'fe80::1%private', '::1\nsecret']) {
    await log.record('', 'session.login', 'denied', undefined, value);
    assert.ok(!Object.hasOwn((await log.recent())[0], 'sourceAddress'));
  }
  await log.record('a', 'session.login', 'ok', undefined, '::ffff:127.0.0.1');
  await log.record('b', 'session.logout', 'ok', 'x'.repeat(256 * 1024), '2001:db8::123');
  await log.record('c', 'session.login', 'ok', undefined, '::1');
  assert.deepEqual((await log.recent()).slice(0, 3).map(row => row.sourceAddress), ['::1', '2001:db8::123', '127.0.0.1']);
  await log.record('', 'local', 'ok', 'x'.repeat(256 * 1024));
  for (let i = 0; i < 101; i++) await log.record('', 'local', 'ok', i);
  const recent = await log.recent();
  assert.equal(recent.length, 100);
  assert.equal(recent.at(-1).detail, 1);
  assert.ok(!(await readFile(file + '.previous', 'utf8')).includes('2001:db8::123'));
});

test('named grants intersect publication permissions and removing one visitor revokes only that session', async () => fixture(async ({ host, store, options, call, start }) => {
  const global = emptySharingServices();
  global.projects.enabled = true;
  global.http.enabled = true;
  await start(global);
  const project = emptySharingServices(), http = emptySharingServices();
  project.projects = { enabled: true, edit: true, probe: true };
  http.http = { enabled: true, edit: true, send: true };
  const visitors = [
    { name: '访客A', password: 'named-test-A', services: project },
    { name: '访客B', password: 'named-test-B', services: http },
  ];
  await host.start({ ...options, password: '', services: global, allowDefault: false, visitors });
  assert.equal((await call('/api/sharing/login', { password: options.password })).status, 401);
  async function login(visitor) {
    const response = await call('/api/sharing/login', { visitor: visitor.name, password: visitor.password }, 'POST', '');
    assert.equal(response.status, 200);
    return { cookie: response.headers.get('set-cookie').split(';')[0], session: await response.json() };
  }
  const a = await login(visitors[0]), b = await login(visitors[1]);
  assert.ok(a.session.draftIdentity);
  assert.notEqual(a.session.draftIdentity, b.session.draftIdentity);
  const same = await login(visitors[1]);
  assert.equal(same.session.draftIdentity, b.session.draftIdentity);
  assert.deepEqual(a.session.services.projects, { enabled: true, edit: false, probe: false, configBackup: false });
  assert.equal(a.session.services.http.enabled, false);
  assert.equal(b.session.services.http.send, false);
  assert.equal((await call('/api/projects/state', undefined, 'GET', b.cookie)).status, 404);
  await host.start({ ...options, password: '', services: global, allowDefault: false, visitors: [{ name: visitors[1].name, services: http }] });
  assert.equal((await call('/api/projects/state', undefined, 'GET', a.cookie)).status, 401);
  assert.equal((await call('/api/http/get-library', {}, 'POST', b.cookie)).status, 200);
  await host.start({ ...options, password: '', services: global, allowDefault: false, visitors: [visitors[1]] });
  assert.equal((await call('/api/http/get-library', {}, 'POST', b.cookie)).status, 401);
  const reauthenticated = await login(visitors[1]);
  assert.equal(reauthenticated.session.draftIdentity, b.session.draftIdentity);
  const replacement = { ...visitors[1], password: 'new-test-password' };
  await host.start({ ...options, password: '', services: global, allowDefault: false, visitors: [replacement] });
  const next = await login(replacement);
  assert.notEqual(next.session.draftIdentity, b.session.draftIdentity);
  assert.equal((await call('/api/http/get-library', {}, 'POST', reauthenticated.cookie)).status, 401);
  await host.start({ ...options, password: '', services: global, allowDefault: false, visitors: [{ ...replacement, hasPassword: false }] });
  assert.equal((await call('/api/http/get-library', {}, 'POST', next.cookie)).status, 401);
  assert.notEqual((await login(replacement)).session.draftIdentity, next.session.draftIdentity);
  await host.start({ ...options, services: global, allowDefault: true, visitors: [replacement] });
  const anonymous = await call('/api/sharing/login', { password: options.password }, 'POST', '');
  const previous = await anonymous.json();
  await host.start({ ...options, services: global, allowDefault: true, visitors: [replacement] });
  assert.equal((await call('/api/http/get-library', {}, 'POST', anonymous.headers.get('set-cookie').split(';')[0])).status, 401);
  const resume = await call('/api/sharing/login', { password: options.password }, 'POST', '');
  assert.ok(previous.draftIdentity);
  assert.equal((await resume.json()).draftIdentity, previous.draftIdentity);
  assert.equal((await call('/api/sharing/login', { password: options.password, visitor: '  ' }, 'POST', '')).status, 401);
  const records = await host.audit();
  assert.ok(records.some(item => item.visitor === visitors[0].name && item.outcome === 'revoked' && !Object.hasOwn(item, 'sourceAddress')));
  assert.ok(!JSON.stringify(records).includes(visitors[1].password));
  assert.ok(!JSON.stringify(await store.settings()).includes(visitors[1].password));
}));

test('the last visitor can be revoked and saved without reopening a listener', () =>
  fixture(async ({ host, store, options, start, call, failSave }) => {
    const services = emptySharingServices();
    services.projects.enabled = true;
    await start(services);
    const login = { visitor: 'reviewer', password: 'visitor-test-only' };
    const config = { ...options, password: '', autoStart: true, allowDefault: false, services };
    await host.start({ ...config, visitors: [{ name: login.visitor, password: login.password, services }] });
    const session = await call('/api/sharing/login', login);
    assert.equal(session.status, 200);
    const cookie = session.headers.get('set-cookie').split(';')[0];
    const revoke = { ...config, visitors: [{ name: login.visitor, services: emptySharingServices() }] };
    await assert.rejects(host.start(revoke), /至少一名访客/);
    failSave(true);
    await assert.rejects(host.saveStopped(revoke), /write failed/);
    assert.equal(host.status().running, true);
    assert.equal((await call('/api/projects/state', undefined, 'GET', cookie)).status, 200);
    assert.equal((await store.settings()).visitors[0].services.projects.enabled, true);
    failSave(false);
    const stopped = await host.saveStopped(revoke);
    assert.equal(stopped.running, false);
    assert.equal(stopped.autoStart, false);
    assert.equal(stopped.visitors[0].services.projects.enabled, false);
    const saved = await store.settings();
    assert.equal(saved.autoStart, false);
    assert.equal(saved.visitors[0].services.projects.enabled, false);
    assert.ok((await host.audit()).some(row => row.visitor === login.visitor && row.outcome === 'revoked'));
    await assert.rejects(host.start(saved), /至少一名访客/);
    await host.saveStopped({ ...config, autoStart: false, visitors: [] });
    assert.deepEqual((await store.settings()).visitors, []);
    const scheduled = await host.saveStopped({ ...config, allowDefault: true, visitors: [] });
    assert.equal(scheduled.running, false);
    assert.equal(scheduled.autoStart, true);
    const restarted = await host.start({ ...config, allowDefault: true });
    assert.deepEqual(restarted.visitors, []);
    assert.equal((await call('/api/projects/state', undefined, 'GET', cookie)).status, 401);
  }));

test('stop reports persisted auto-start state if writing the preference fails', () =>
  fixture(async ({ host, store, options, failSave }) => {
    const services = emptySharingServices();
    services.http.enabled = true;
    await host.start({ ...options, services, autoStart: true });
    failSave(true);
    await assert.rejects(host.stop(true), /write failed/);
    assert.equal(host.status().running, false);
    assert.equal(host.status().autoStart, true);
    assert.equal((await store.settings()).autoStart, true);
    failSave(false);
    await host.stop(true);
    assert.equal(host.status().autoStart, false);
  }));

test('project state and snapshots hide denied associations and preserve them on projected saves', () =>
  fixture(async ({ store, start, call }) => {
    const data = await store.get();
    data.profiles[0].projects = [{
      id:'sample',name:'Orders',code:'orders',description:'',group:'',url:'https://example.test',query:[],enabled:true,
      resources:{version:2,jar:['a:one','b:two'],nginx:['secret:edge'],monitor:'hidden-monitor'},
    }];
    const saved = await store.save(data,data.revision);
    const backup = await store.backup('portal projection');
    const services = emptySharingServices();
    Object.assign(services.projects, { enabled: true, edit: true });
    services.jar.enabled = true;
    await start(services);
    const state = await (await call('/api/projects/state')).json();
    assert.deepEqual(state.profiles[0].projects[0].resources,{version:2,jar:['a:one','b:two']});
    const snapshot = await (await call('/api/projects/snapshot',{id:backup})).json();
    assert.doesNotMatch(JSON.stringify(snapshot),/secret:edge|hidden-monitor/);
    const attempt = {data:state,revision:saved.revision};
    assert.equal((await call('/api/projects/state',attempt,'PUT')).status,409);
    const edited = attempt.data.profiles[0].projects[0];
    edited.resources.nginx = ['denied'];
    const write = () => call('/api/projects/state',{...attempt,resourceVersion:2},'PUT');
    assert.equal((await write()).status,403);
    delete edited.resources.nginx;
    edited.resources.jar.shift();
    const result = await write();
    assert.equal(result.status,200);
    assert.doesNotMatch(await result.text(),/secret:edge|hidden-monitor/);
    assert.deepEqual((await store.get()).profiles[0].projects[0].resources,
      {version:2,jar:['b:two'],nginx:['secret:edge'],monitor:'hidden-monitor'});
    assert.equal((await write()).status,409);
    const restored=await store.restore(backup,saved.revision+1);
    assert.deepEqual(restored.profiles[0].projects[0].resources,data.profiles[0].projects[0].resources);
  }));

test("each service can be the only service and disabled routes remain inaccessible after login", () =>
  fixture(async ({ host, start, call, options }) => {
    assert.deepEqual(host.status().services, emptySharingServices());
    await assert.rejects(
      host.start({ ...options, services: emptySharingServices() }),
      /至少/,
    );
    for (const id of ["projects", "nginx", "http"]) {
      const services = emptySharingServices();
      services[id].enabled = true;
      const auth = await start(services);
      assert.deepEqual(auth.services, services);
      assert.equal(
        (await call("/api/projects/state")).status,
        id === "projects" ? 200 : 404,
      );
      assert.equal(
        (await call("/api/nginx/get", {})).status,
        id === "nginx" ? 200 : 404,
      );
      assert.equal(
        (await call("/api/http/get-library", {})).status,
        id === "http" ? 200 : 404,
      );
      for (const [service, route] of [
        ["projects", "state"],
        ["relay", "list"],
        ["projects", "snapshots"],
        ["projects", "restore"],
        ["projects", "probe"],
        ["nginx", "command"],
        ["http", "send"],
      ])
        if (service !== id)
          assert.equal(
            (await call(`/api/${service}/${route}`, {})).status,
            404,
          );
      assert.equal((await call("/api/sharing/session")).status, 200);
      assert.equal((await call("/api/sharing/logout", {})).status, 200);
      assert.equal(
        (await call("/api/sharing/session")).headers.get("set-cookie"),
        null,
      );
    }
  }));

test("edit, probe, HTTP send and Nginx operation are independently enforced on the host", () =>
  fixture(async ({ start, call, calls, echoUrl, store }) => {
    const data = await store.get();
    data.profiles[0].projects.push({
      id: "probe",
      code: "probe",
      name: "probe",
      group: "",
      description: "",
      url: echoUrl,
      query: [],
      enabled: true,
    });
    await store.save(data, data.revision);
    let services = emptySharingServices();
    services.projects = { enabled: true, edit: false, probe: true };
    await start(services);
    assert.equal(
      (
        await call("/api/projects/probe", {
          profileId: data.profiles[0].id,
          projectIds: ["probe"],
        })
      ).status,
      200,
    );
    assert.equal(
      (await call("/api/projects/state", { data, revision: 1 }, "PUT")).status,
      403,
    );
    services = emptySharingServices();
    services.http = { enabled: true, edit: false, send: true };
    await start(services);
    const sent = await call("/api/http/send", {
      id: "send-only",
      request: { url: echoUrl },
    });
    assert.equal(sent.status, 200);
    assert.equal((await sent.json()).body, "host response");
    assert.equal((await call("/api/http/save-library", {})).status, 403);
    services.http = { enabled: true, edit: true, send: false };
    await start(services);
    assert.equal((await call("/api/http/save-library", {})).status, 200);
    assert.equal(
      (
        await call("/api/http/send", {
          id: "no-send",
          request: { url: echoUrl },
        })
      ).status,
      403,
    );
    services = emptySharingServices();
    services.nginx = { enabled: true, edit: false, control: true };
    await start(services);
    assert.equal(
      (await call("/api/nginx/command", { command: "test" })).status,
      200,
    );
    assert.equal((await call("/api/nginx/upsert", {})).status, 403);
    services.nginx = { enabled: true, edit: true, control: false };
    await start(services);
    assert.equal((await call("/api/nginx/upsert", {})).status, 200);
    assert.equal((await call("/api/nginx/detect", {})).status, 403);
    assert.equal((await call("/api/nginx/command", {})).status, 403);
    await call("/api/nginx/statuses", {});
    assert.equal(calls.at(-1).options.allowExecution, false);
  }));

test("failed rebind, empty selections and failed persistence keep the previous host and sessions intact", () =>
  fixture(async ({ start, call, host, options, store, failSave }) => {
    const services = emptySharingServices();
    services.projects.enabled = true;
    await start(services);
    const before = await store.settings();
    const occupied = net.createServer();
    await new Promise((resolve) => occupied.listen(0, "127.0.0.1", resolve));
    try {
      await assert.rejects(
        host.start({ ...options, port: occupied.address().port, services }),
        /EADDRINUSE/,
      );
      assert.equal(host.status().running, true);
      assert.equal(host.status().port, options.port);
      assert.equal((await call("/api/projects/state")).status, 200);
      await assert.rejects(
        host.start({ ...options, services: emptySharingServices() }),
        /至少/,
      );
      failSave(true);
      const changed = structuredClone(services);
      changed.projects.edit = true;
      await assert.rejects(
        host.start({ ...options, services: changed }),
        /fixture settings/,
      );
      await assert.rejects(
        host.start({ ...options, port: await freePort(), services: changed }),
        /fixture settings/,
      );
      assert.equal((await call("/api/projects/state")).status, 200);
      assert.deepEqual(host.status().services.projects, { enabled: true, edit: false, probe: false, configBackup: false });
      assert.deepEqual(await store.settings(), before);
      await assert.rejects(host.start({...options,host:'0.0.0.0',services:changed}), /fixture settings/);
      assert.equal(host.status().host,'127.0.0.1');
      assert.equal(host.status().running,true);
      assert.equal((await call('/api/projects/state')).status,200);
      assert.deepEqual(await store.settings(),before);
      failSave(false);
      await host.start({...options,host:'0.0.0.0',services});
      assert.equal(host.status().host,'0.0.0.0');
      assert.equal(host.status().port,options.port);
      assert.equal((await call('/api/projects/state')).status,401);
      await start(services);
      assert.equal(host.status().host,'127.0.0.1');
      assert.equal((await call('/api/projects/state')).status,200);
    } finally {
      failSave(false);
      await new Promise((resolve) => occupied.close(resolve));
    }
  }));

test("Nginx read-only inspection never launches the configured executable and cannot bypass execution grants", async () => {
  const root = await realpath(
    await mkdtemp(path.join(tmpdir(), "devkit-policy-")),
  );
  let manager,
    detections = 0;
  try {
    const main = path.join(root, "nginx.conf"),
      executable = path.join(
        root,
        process.platform === "win32" ? "fake.exe" : "fake",
      );
    await writeFile(main, "events {} http {}");
    await writeFile(executable, "not executable");
    manager = await createNginxManager(path.join(root, "configs"), {
      detect: async () => {
        detections++;
        return { found: false, output: "fixture no binary" };
      },
    });
    const registered = await manager.request(
      "upsert",
      {
        revision: 0,
        instance: {
          name: "read-only",
          main,
          executable,
          prefix: root,
          files: [],
          platform: "any",
        },
      },
      { allowExecution: false },
    );
    const status = await manager.request(
      "statuses",
      {},
      { allowExecution: false },
    );
    assert.equal(status[0].state, "unknown");
    assert.equal(detections, 0);
    await assert.rejects(
      manager.request("detect", {}, { allowExecution: false }),
      /运行管理权限/,
    );
    const document = (
      await manager.request("documents", { id: registered.instances[0].id })
    ).files[0];
    await assert.rejects(
      manager.request(
        "save-files",
        {
          id: registered.instances[0].id,
          files: [
            { ...document, content: "pid logs/new.pid; events {} http {}" },
          ],
        },
        { allowExecution: false },
      ),
      /未确认停止/,
    );
    assert.equal(detections, 0);
    assert.equal(await readFile(main, "utf8"), "events {} http {}");
    await manager.request("statuses");
    assert.equal(detections, 1);
  } finally {
    await manager?.close();
    assert.equal(path.dirname(root), await realpath(tmpdir()));
    assert.ok(path.basename(root).startsWith("devkit-policy-"));
    await rm(root, { recursive: true, force: true });
  }
});

test('logout is idempotent for anonymous and invalidated sessions, including closed projects and old route aliases', () => fixture(async ({start,call,host,options}) => {
  const services=emptySharingServices(); services.http.enabled=true;
  await start(services);
  await host.start({...options,services});
  for(const route of ['/api/sharing/logout','/api/projects/logout']) {
    const result=await call(route,{},'POST');
    assert.equal(result.status,200);
    assert.match(result.headers.get('set-cookie'),/Max-Age=0/);
  }
  const anonymous=await call('/api/sharing/logout',{},'POST','');
  assert.equal(anonymous.status,200);
  assert.equal((await (await call('/api/sharing/session')).json()).authenticated,false);
}));

test('whole-workbench ZIP requires its own grant and contains the host configs tree', () =>
  fixture(async ({ start, call, store, host }) => {
    const services = emptySharingServices();
    Object.assign(services.projects, { enabled: true, edit: true });
    await start(services);
    const route = '/api/sharing/configs.zip';
    assert.equal((await call(route, undefined, 'GET', '')).status, 401);
    assert.equal((await call(route)).status, 403);
    services.projects.configBackup = true;
    await start(services);
    await host.audit();
    await mkdir(path.join(store.directory, '自定义', '空目录'), { recursive: true });
    await writeFile(path.join(store.directory, '自定义', '备注.txt'), '备份内容');
    if (process.platform !== 'win32') {
      await symlink(path.dirname(store.directory), path.join(store.directory, '外部目录'));
    }
    const response = await call(route);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/zip');
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await response.arrayBuffer());
    assert.equal(await zip.file('configs/自定义/备注.txt').async('text'), '备份内容');
    assert.ok(zip.files['configs/自定义/空目录/'].dir);
    assert.ok(zip.file('configs/sharing/sharing.json'));
    assert.match(await zip.file('configs/sharing/sharing-audit.jsonl').async('text'), /"sourceAddress":"127\.0\.0\.1"/);
    assert.equal(zip.file('configs/.lock'), null);
    assert.ok(!Object.keys(zip.files).some(name => name.startsWith('configs/外部目录')));
    const { saveConfigArchive } = await import('./config-archive.mjs');
    await assert.rejects(saveConfigArchive(store.directory, path.join(store.directory, '自定义', 'backup.zip')), /以外的位置/);
  }));

test('session grants follow the signed provider, never a previous occupant or an unbound field', async()=>{
  const {createPluginRegistry}=await import('../shared/workspace-plugins.mjs');
  const {sharingFromEnvironment}=await import('./sharing-environment.mjs');
  const grant=(publisher,slot,key='inspect')=>({
    format:2,publisher,logicalId:'display',id:slot,contributes:{protocols:[slot]},
    permissions:[{id:key,label:'Inspect',risk:'read'}],
    portalAccess:[{section:'lan-hosts',group:'protocols',slot,grants:[key],routes:[]}],
  });
  const original=grant('one','first'),other=grant('two','second');
  const declared=item=>sharingDeclarations(createPluginRegistry([item]));
  const schema=declared(original);
  const env={DEVKIT_SHARE_LAN_HOSTS:'true',DEVKIT_LAN_HOSTS_INSPECT:'true',DEVKIT_LAN_HOSTS_DIAGNOSE:'true'};
  const services=sharingFromEnvironment(env,{},schema);
  const stored={services,providers:sharingProviders(schema)};
  assert.equal(services['lan-hosts'].inspect,true);
  assert.equal(restoredServices(stored,schema)['lan-hosts'].inspect,true);
  assert.equal(restoredServices({services},schema)['lan-hosts'].inspect,false);
  assert.equal(restoredServices(stored,declared(other))['lan-hosts'].inspect,false);
  assert.equal(restoredServices(stored,declared(other))['lan-hosts'].diagnose,true);
  assert.equal(Object.hasOwn(restoredServices(stored,{})['lan-hosts'],'inspect'),false);
  assert.throws(()=>sharingServices({services},{}),/无效/);
  assert.throws(()=>declared(grant('two','second','terminal')),/内置权限/);
  assert.throws(()=>createPluginRegistry([original,other]),/重复/);
});

test('port collectors distinguish empty, complete, partial and failed samples on each supported platform', async () => {
  const { listListeningPorts } = await import('./listening-ports.mjs');
  const command = stdout => ({ stdout: Buffer.from(stdout), stderr: Buffer.alloc(0) });
  const missing = async () => { throw Object.assign(new Error('fixture missing command'), { code: 'ENOENT' }); };
  for (const platform of ['win32', 'linux', 'darwin']) {
    const empty = await listListeningPorts(platform, async () => command(''));
    assert.equal(empty.sampleState, 'complete');
    assert.deepEqual(empty.ports, []);
    assert.equal((await listListeningPorts(platform, missing)).sampleState, 'failed');
  }
  const windows = await listListeningPorts('win32', async name => name === 'netstat'
    ? command(' TCP [::]:8080 [::]:0 LISTENING 281\n UDP 0.0.0.0:8030 *:* 281') : command('"example.exe","281","Console"'));
  assert.equal(windows.sampleState, 'complete');
  assert.deepEqual(windows.ports.map(row => row.protocol), ['UDP', 'TCP']);
  assert.equal(windows.ports[1].process, 'example.exe');
  const partial = await listListeningPorts('win32', async name => name === 'netstat' ? command(' TCP [::]:8080 [::]:0 LISTENING 281') : missing());
  assert.equal(partial.sampleState, 'partial');
  assert.equal(partial.ports[0].process, '');
  const linux = await listListeningPorts('linux', async () => command('Netid State Recv-Q Send-Q Local Address:Port Peer Address:Port Process\ntcp LISTEN 0 10 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=345,fd=4))'));
  assert.equal(linux.sampleState, 'complete');
  assert.equal(linux.ports[0].pid, 345);
  const shared = await listListeningPorts('linux', async () =>
    command('tcp LISTEN 0 10 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=345,fd=4),("node",pid=346,fd=4))'));
  assert.deepEqual(shared.ports.map(row => row.pid), [345, 346]);
  const unbound = await listListeningPorts('darwin', async (_, args) =>
    command(args.includes('-iUDP') ? 'node 123 test 5u IPv4 234 0t0 UDP *:*' : ''));
  assert.equal(unbound.sampleState, 'complete');
  assert.equal(unbound.ports.length, 0);
  const lsof = async (name, args) => {
    if (name === 'ss') return missing();
    if (args.includes('-iUDP')) throw Object.assign(new Error('timeout'), { killed: true });
    return command('COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\nnode 123 test 5u IPv4 234 0t0 TCP 127.0.0.1:3080 (LISTEN)');
  };
  for (const platform of ['linux', 'darwin']) {
    const fallback = await listListeningPorts(platform, lsof);
    assert.equal(fallback.sampleState, 'partial');
    assert.equal(fallback.coverage, 'TCP');
    assert.match(fallback.warning, /超时/);
    assert.equal(fallback.ports[0].port, 3080);
  }
});

test('port confirmation expires on a failed sample, session change or PID reuse and never signals an old process', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-port-id-'));
  const row = { protocol: 'TCP', address: '127.0.0.1', pid: 2147483646, port: 56789, process: 'fixture' };
  let created = 'one', unavailable = false;
  const hub = await createOpsHub(root, {
    readPorts: async () => { if (unavailable) throw Error('fixture'); return [row]; },
    inspectProcess: async pid => ({ pid, created }),
  });
  t.after(async () => { await hub.close(); await rm(root, { recursive: true, force: true }); });
  const kill = t.mock.method(process, 'kill', () => { throw Error('unexpected signal'); });
  const request = (action, payload, session = 'a') => hub.request('net-diag', action, payload, { session });
  const fresh = async () => ({ ...row, sampleId: (await request('get', { section: 'ports' })).sampleId });
  const first = await fresh();
  await assert.rejects(request('check-port', first, 'b'), { status: 409 });
  const verified = { ...first, ...await request('check-port', first) };
  created = 'two';
  await assert.rejects(request('kill-port', verified), /进程启动身份/);
  const second = await fresh();
  const stale = { ...second, ...await request('check-port', second) };
  unavailable = true;
  const failed = await request('get', { section: 'ports' });
  assert.equal(failed.sampleState, 'failed');
  unavailable = false;
  await assert.rejects(request('kill-port', stale), { status: 409 });
  await assert.rejects(request('kill-port', await fresh()), { status: 409 });
  assert.equal(kill.mock.callCount(), 0);
});

test('Hosts toggles do not rewrite shared drafts and stale versions cannot replace or remove newer text', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-hosts-versions-'));
  const hostsPath = path.join(root, 'hosts');
  let denied = false;
  const hub = await createOpsHub(root, { hostsPath, writeHosts: async (file, text) => {
    if (denied) throw Object.assign(new Error('fixture'), { code: 'EACCES' });
    return writeFile(file, text);
  } });
  t.after(async () => { await hub.close(); await rm(root, { recursive: true, force: true }); });
  const original = '127.0.0.1 localhost\n';
  await writeFile(hostsPath, original);
  const ask = (action, input) => hub.request('net-diag', action, input);
  const stale = (await ask('save-profile', { name: 'test', enabled: true, content: '127.0.0.1 first.invalid' })).profiles[0];
  const latest = (await ask('save-profile', { ...stale, content: '127.0.0.1 second.invalid' })).profiles[0];
  const toggled = (await ask('toggle-profile', { ...stale, enabled: false })).profiles[0];
  assert.equal(toggled.content, latest.content);
  for (const action of ['save-profile', 'remove-profile']) await assert.rejects(ask(action, stale), { status: 409 });
  for (const action of ['toggle-profile', 'preview-hosts-backup', 'restore-hosts']) {
    await assert.rejects(hub.request('net-diag', action, {}, { access: { edit: false, control: false } }), { status: 403 });
  }
  await ask('toggle-profile', { id: stale.id, enabled: true });
  const approve = preview => ({ before: preview.current, expected: preview.merged });
  const change = await ask('preview-hosts');
  await ask('apply-hosts', approve(change));
  const undo = await ask('preview-hosts-backup');
  assert.equal(undo.merged, original);
  denied = true;
  await assert.rejects(ask('restore-hosts', approve(undo)), { status: 403 });
  assert.equal((await ask('preview-hosts-backup')).merged, original);
  denied = false;
  await writeFile(hostsPath, 'changed externally');
  await assert.rejects(ask('restore-hosts', approve(undo)), { status: 409 });
  await ask('restore-hosts', approve(await ask('preview-hosts-backup')));
  assert.equal(await readFile(hostsPath, 'utf8'), original);
  assert.equal((await ask('preview-hosts-backup')).merged, 'changed externally');
});

test('named administrator grants are explicit, independent of the general password and revoked live', async () =>
  fixture(async ({ host, store, options, call, start }) => {
    const services = emptySharingServices();
    services.projects.enabled = true;
    const regular = await start(services);
    assert.equal(regular.remoteAdmin, undefined);
    const visitor = { name: 'operator', services, password: 'test-operator-only', remoteAdmin: true };
    await host.start({ ...options, password: '', services, visitors: [visitor] });
    assert.equal(host.status().visitors[0].remoteAdmin, true);
    assert.equal((await store.settings()).visitors[0].remoteAdmin, true);
    const login = (body) => call('/api/sharing/login', body, 'POST', '');
    const anonymous = await login({ password: options.password, remoteAdmin: true });
    assert.equal((await anonymous.json()).remoteAdmin, undefined);
    const response = await login({ visitor: visitor.name, password: visitor.password });
    const cookie = response.headers.get('set-cookie').split(';')[0];
    const data = await response.json();
    assert.equal(data.remoteAdmin, true);
    assert.equal(data.services.nginx.enabled, false);
    assert.equal((await call('/api/nginx/get', {}, 'POST', cookie)).status, 404);
    assert.equal((await (await call('/api/sharing/session', undefined, 'GET', cookie)).json()).remoteAdmin, true);
    await host.start({ ...options, password: '', services, visitors: [{ name: visitor.name, services, remoteAdmin: 'true' }] });
    assert.equal((await call('/api/projects/state', undefined, 'GET', cookie)).status, 401);
    const ordinary = await (await login({ visitor: visitor.name, password: visitor.password, remoteAdmin: true })).json();
    assert.equal(ordinary.remoteAdmin, undefined);
    assert.notEqual(ordinary.draftIdentity, data.draftIdentity);
  }));

test('general password admin needs opt-in, no visitors, and a fresh login for each change', () =>
  fixture(async ({ root, store, host, call, options, start, failSave }) => {
    const services = emptySharingServices();
    services['file-shares'].enabled = true;
    const ordinary = await start(services);
    assert.equal(host.status().passwordRemoteAdmin, false);
    const settings = { ...options, services, password: '', visitors: [] };
    const login = async () => {
      const res = await call('/api/sharing/login', {
        password: options.password, passwordRemoteAdmin: true, remoteAdmin: true, passwordAdminId: 'a'.repeat(64),
      }, 'POST', '', { 'X-DevKit-Plugin-Snapshot': '1' });
      assert.equal(res.status, 200);
      return { cookie: res.headers.get('set-cookie').split(';')[0], data: await res.json() };
    };
    const list = (cookie, path = root) =>
      call('/api/file-shares/manage-browse', { path, kind: 'directory', remoteAdmin: true }, 'POST', cookie);
    await host.start({ ...settings, passwordRemoteAdmin: 'true' });
    assert.equal((await list()).status, 403);
    const before = await login();
    assert.equal(before.data.remoteAdmin, undefined);
    assert.equal(before.data.pluginSnapshot.access.remoteAdmin, undefined);
    const enabled = { ...settings, passwordRemoteAdmin: true };
    const status = await host.start(enabled);
    assert.equal(status.passwordRemoteAdmin, true);
    assert.deepEqual(status.visitors, []);
    assert.equal((await list(before.cookie)).status, 401);
    const { cookie, data } = await login();
    assert.notEqual(data.draftIdentity, ordinary.draftIdentity);
    const session = await (await call('/api/sharing/session', undefined, 'GET', cookie)).json();
    const snapshot = await (await call('/api/official-plugins', undefined, 'GET', cookie)).json();
    for (const row of [data, session, data.pluginSnapshot.access, snapshot.access]) {
      assert.equal(row.visitor, '');
      assert.equal(row.remoteAdmin, true);
      assert.equal(row.passwordAdminId, undefined);
      assert.equal(row.draftIdentity, data.draftIdentity);
    }
    assert.notEqual(snapshot.version, before.data.pluginSnapshot.version);
    assert.equal((await list(cookie)).status, 200);
    assert.equal((await list(cookie, store.directory)).status, 403);
    assert.equal((await call('/api/nginx/get', {}, 'POST', cookie)).status, 404);
    failSave(true);
    await assert.rejects(host.start({ ...settings, passwordRemoteAdmin: false }), /write failed/);
    assert.equal((await list(cookie)).status, 200);
    failSave(false);
    await host.stop();
    const saved = await store.settings();
    assert.equal(saved.passwordRemoteAdmin, true);
    assert.equal((await host.start(saved)).passwordRemoteAdmin, true);
    const live = await login();
    assert.equal((await list(live.cookie)).status, 200);
    await host.start({ ...settings, passwordRemoteAdmin: false });
    assert.equal((await list(live.cookie)).status, 401);
    assert.equal((await list((await login()).cookie)).status, 403);
    const changes = (await host.audit()).filter(row => row.action === 'password.remote-admin');
    assert.deepEqual(changes.map(row => [row.visitor, row.outcome]), [['', 'revoked'], ['', 'granted']]);
  }));

test('password grants do not change or replace named visitor grants and are cleared in visitors-only mode', () =>
  fixture(async ({ host, store, call, start, options, root }) => {
    const services = emptySharingServices();
    services['file-shares'].enabled = true;
    await start(services);
    const visitor = { name: 'guest', services, password: 'ordinary-visitor' };
    const settings = { ...options, password: '', services, visitors: [{ name: visitor.name, services }] };
    await host.start({ ...settings, visitors: [visitor] });
    const guest = await call('/api/sharing/login', { visitor: visitor.name, password: visitor.password }, 'POST', '');
    const cookie = guest.headers.get('set-cookie').split(';')[0];
    const enabled = { ...settings, passwordRemoteAdmin: true };
    await host.start(enabled);
    const view = await (await call('/api/sharing/session', undefined, 'GET', cookie)).json();
    assert.equal(view.authenticated, true);
    assert.equal(view.remoteAdmin, undefined);
    assert.equal((await call('/api/file-shares/manage-browse', { path: root, kind: 'directory' }, 'POST', cookie)).status, 403);
    const login = async (fields = {}) => call('/api/sharing/login', { password: options.password, ...fields }, 'POST', '');
    assert.equal((await login({ visitor: visitor.name })).status, 401);
    assert.equal((await login({ visitor: '   ' })).status, 401);
    assert.equal((await (await login()).json()).remoteAdmin, true);
    const named = await call('/api/sharing/login', { visitor: visitor.name, password: visitor.password, remoteAdmin: true }, 'POST', '',
      { 'X-DevKit-Plugin-Snapshot': '1' });
    assert.equal((await named.json()).pluginSnapshot.access.remoteAdmin, undefined);
    await host.start({ ...enabled, allowDefault: false });
    assert.equal((await store.settings()).passwordRemoteAdmin, false);
    assert.equal((await login()).status, 401);
    await host.start({ ...settings, allowDefault: true });
    assert.equal((await (await login()).json()).remoteAdmin, undefined);
  }));

test('standalone password management is opt-in and never inherited by a password override', () => {
  const saved = { passwordRemoteAdmin: true };
  assert.equal(passwordAdminFromEnvironment({}), false);
  assert.equal(passwordAdminFromEnvironment({}, saved), true);
  assert.equal(passwordAdminFromEnvironment({ DEVKIT_PROJECT_PASSWORD: 'replacement' }, saved), false);
  assert.equal(passwordAdminFromEnvironment({ DEVKIT_PASSWORD_REMOTE_ADMIN: 'false' }, saved), false);
  assert.equal(passwordAdminFromEnvironment({ DEVKIT_PASSWORD_REMOTE_ADMIN: 'true' }), true);
  assert.throws(() => passwordAdminFromEnvironment({ DEVKIT_PASSWORD_REMOTE_ADMIN: '1' }), /true/);
});

test('only a verified password administrator receives a private plugin scope, scoped to that password', async () => {
  const seen = [];
  await fixture(async ({ host, call, options, start }) => {
    const services = emptySharingServices();
    services.projects.enabled = true;
    await start(services);
    const observe = async (credentials) => {
      const fake = 'a'.repeat(64);
      const response = await call('/api/sharing/login', { ...credentials, passwordAdminId: fake }, 'POST', '');
      assert.equal(response.status, 200);
      assert.equal((await response.json()).passwordAdminId, undefined);
      const cookie = response.headers.get('set-cookie').split(';')[0];
      assert.equal((await call('/api/projects/inspect', { passwordAdminId: fake }, 'POST', cookie)).status, 200);
      assert.notEqual(seen.at(-1), fake);
      return seen.at(-1);
    };
    const password = { password: options.password };
    assert.equal(await observe(password), undefined);
    const named = { name: 'named', password: 'separate-password', services, remoteAdmin: true };
    const enabled = { ...options, services, visitors: [named], passwordRemoteAdmin: true };
    await host.start(enabled);
    const id = await observe(password);
    assert.match(id, /^[a-f0-9]{64}$/);
    assert.equal(await observe(password), id);
    assert.equal(await observe({ visitor: named.name, password: named.password }), undefined);
    await host.start({ ...enabled, password: 'changed-password' });
    assert.notEqual(await observe({ password: 'changed-password' }), id);
    assert.ok(!JSON.stringify(await host.audit()).includes(id));
  }, {
    supports: section => section === 'projects',
    guest: ({ session, json }) => {
      seen.push(session.passwordAdminId);
      json(200, {});
    },
  });
});
