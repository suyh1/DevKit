import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, readFile, realpath, rename, rm, writeFile, symlink } from 'node:fs/promises';
import { createNginxManager } from './nginx-manager.mjs';
import { createProjectHost } from './project-host.mjs';
import { createProjectStore } from './project-store.mjs';
import { createLanWorkspaces } from './lan-workspaces.mjs';
import { createSharedWorkspaces } from './shared-workspaces.mjs';
import { emptySharingServices } from '../shared/sharing.mjs';
import { managedRequest, fullAccess } from './managed-workspace.mjs';

const digest = (value) => createHash('sha256').update(value).digest('hex');
const all = { edit: true, control: true, deploy: true };
async function fixture(t, hooks = {}) {
  const work = await mkdtemp(
    path.join(
      await realpath(process.env.RUNNER_TEMP || (process.platform === 'win32' ? process.cwd() : tmpdir())),
      'devkit-deploy-',
    ),
  );
  const prefix = path.join(work, 'nginx'),
    directory = path.join(prefix, 'html'),
    main = path.join(prefix, 'nginx.conf');
  const web = path.join(prefix, 'sites', 'web.conf');
  await mkdir(path.dirname(web), { recursive: true });
  await mkdir(directory);
  await writeFile(main, 'http { include sites/*.conf; }');
  await writeFile(
    web,
    'server { listen 8080; server_name test.example; root html; location / { } location /assets/ { alias assets/; } location ~ /foo { root $host; } }',
  );
  const config = path.join(work, 'configs');
  const manager = await createNginxManager(config, hooks);
  t.after(async () => {
    await manager.close();
    await rm(work, { recursive: true, force: true });
  });
  const instance = { name: 'test', platform: 'any', main, prefix, files: [], executable: '' };
  const {
    instances: [{ id }],
  } = await manager.request('upsert', { revision: 0, instance });
  const { revision } = await managedRequest(manager, 'nginx', 'dist-targets', { id });
  function call(action, data = {}, access = fullAccess, session = 'one') {
    return managedRequest(manager, 'nginx', 'dist-' + action, { id, revision, directory, ...data }, access, session);
  }
  const home = path.join(directory, 'index.html'),
    other = path.join(directory, 'manifest.json');
  await writeFile(home, 'original');
  await writeFile(other, '{}');
  return { call, directory, home, other, main, web, work, manager, id, revision };
}
const files = ['index.html', 'manifest.json', 'assets/new-321.js'].map((name, i) => ({
  name,
  size: 4,
  hash: digest('new' + i),
}));
async function upload(call) {
  const { token, plan, changed, takeover } = await call('plan', { files });
  await call('chunk', {
    token,
    chunks: changed.map((i) => ({ name: files[i].name, offset: 0, data: Buffer.from('new' + i).toString('base64') })),
  });
  return { token, plan, confirm: true, takeover };
}

test('static include paths, aliases, inherited roots, warnings and stale grants', async (t) => {
  const { call, web, directory } = await fixture(t);
  const scan = await call('targets');
  assert.equal(scan.targets[0].directory, directory);
  assert.equal(scan.targets[0].address, 'http://test.example:8080/');
  assert.equal(scan.targets[1].directory, path.resolve(directory, '..', 'assets'));
  assert.match(scan.warnings.join(''), /正则/);
  for (const access of [
    { ...all, edit: false },
    { ...all, control: false },
    { ...all, deploy: 1 },
  ])
    await assert.rejects(call('targets', {}, access), { status: 403 });
  await assert.rejects(call('targets', { scope: 'local', scopeAccess: { edit: true, control: true } }, all), {
    status: 403,
  });
  await assert.rejects(call('grant', { scope: 'local', scopeAccess: fullAccess }, all), { status: 403 });
  await assert.rejects(call('plan', { files }, all), { status: 403 });
  await call('grant');
  const { token } = await call('plan', { files }, all);
  await assert.rejects(call('list', { token }, all, 'stolen'), /会话/);
  await call('cancel', { token }, all);
  await writeFile(web, 'server { root other; }');
  assert.equal((await call('targets', {}, all)).targets.length, 0);
  await assert.rejects(call('plan', { files }, all), /变化/);
});

test('deploy, protect user uploads, reject duplicate commit and restore previous version', async (t) => {
  const { call, directory, home, other } = await fixture(t);
  const keep = path.join(directory, 'uploads', 'avatar.png');
  await mkdir(path.dirname(keep));
  await writeFile(keep, 'photo');
  const request = await upload(call);
  await assert.rejects(call('plan', { files }), /未完成/);
  await assert.rejects(call('commit', { ...request, takeover: [] }), /逐项确认/);
  const result = await call('commit', { ...request, remember: true });
  assert.equal((await call('targets')).directory, directory);
  assert.equal(await readFile(home, 'utf8'), 'new0');
  await assert.rejects(call('commit', request), /过期/);
  assert.equal((await call('status', request)).id, result.id);
  const { token, plan } = await call('rollback', { backup: result.id });
  await call('commit', { token, plan, confirm: true });
  assert.equal(await readFile(home, 'utf8'), 'original');
  assert.equal(await readFile(other, 'utf8'), '{}');
  assert.equal(await readFile(keep, 'utf8'), 'photo');
  await call('protect', { backup: result.id, protect: true });
  await assert.rejects(call('delete', { backup: result.id }), /保护/);
});

test('entry switch failure restores overwritten files without deleting unrelated files', async (t) => {
  const { call, home, other } = await fixture(t, {
    beforeDeployPublish(name) {
      if (name === 'index.html') throw Error('模拟写入失败');
    },
  });
  await assert.rejects(call('commit', await upload(call)), /已恢复/);
  assert.equal(await readFile(home, 'utf8'), 'original');
  assert.equal(await readFile(other, 'utf8'), '{}');
  const [failed] = await call('history');
  assert.equal(failed.failed, true);
  assert.equal(failed.size, 10);
});

test('rejects protected directories, links, invalid manifests, incomplete uploads, external changes', async (t) => {
  const { call, home, directory, main } = await fixture(t);
  for (const p of [path.parse(directory).root, path.dirname(directory), path.dirname(main)])
    await assert.rejects(call('plan', { directory: p, files }));
  await assert.rejects(call('plan', { directory: directory + path.sep + '..' + path.sep + 'html', files }), /绝对/);
  for (const name of [
    '../index.html',
    'uploads/a.js',
    'a.exe',
    'runtime-config.js',
    'AUX.html',
    '/test.js',
    'test\\b.js',
    'INDEX.HTML',
  ])
    await assert.rejects(call('plan', { files: [...files, { ...files[0], name }] }));
  const incomplete = await call('plan', { files });
  await assert.rejects(call('commit', { ...incomplete, confirm: true }), /未完成/);
  const request = await upload(call);
  await writeFile(home, 'changed');
  await assert.rejects(call('commit', request), /变化/);
  assert.equal(await readFile(home, 'utf8'), 'changed');
  await symlink(path.dirname(main), path.join(directory, 'assets'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(call('plan', { files }), /链接/);
});

test('dist recovery retains external edits and prevents losing pending deployments', async (t) => {
  let other;
  const setup = await fixture(t, {
    async beforeDeployPublish(name) {
      if (name === 'index.html') {
        await writeFile(other, 'external');
        throw Error('模拟中断');
      }
    },
  });
  ({ other } = setup);
  const { call, home, manager, directory } = setup;
  const request = await upload(call);
  await assert.rejects(call('commit', request), /人工核对/);
  assert.equal((await call('targets')).pending, directory);
  assert.equal(await readFile(other, 'utf8'), 'external');
  const {
    instances: [{ id }],
  } = await manager.request('get');
  await assert.rejects(manager.request('remove', { id, revision: 1 }), /未完成/);
  const vault = path.join(setup.work, '.devkit-frontend-' + digest(path.join(setup.work, 'configs')).slice(0, 16));
  const journal = path.join(vault, request.token, 'attempt.json');
  await rename(journal, journal + '.saved');
  await assert.rejects(call('recover'), /恢复范围不明/);
  assert.equal((await call('targets')).pending, directory);
  await rename(journal + '.saved', journal);
  await assert.rejects(call('recover'), /人工核对/);
  await writeFile(other, 'new1');
  await call('recover');
  assert.equal((await call('targets')).pending, undefined);
  assert.equal(await readFile(other, 'utf8'), '{}');
  assert.equal(await readFile(home, 'utf8'), 'original');
});
test('dist list filters and revocation during publication restore original content', async (t) => {
  let manager;
  const setup = await fixture(t, {
    beforeDeployPublish(name) {
      if (name === 'index.html') manager.releaseSession('one');
    },
  });
  ({ manager } = setup);
  const { call, other, home } = setup;
  const request = await upload(call);
  const result = await call('list', { token: request.token, filter: 'takeover', query: 'manifest' });
  assert.equal(result.count, 1);
  await assert.rejects(call('commit', request), /已恢复/);
  assert.equal(await readFile(other, 'utf8'), '{}');
  assert.equal(await readFile(home, 'utf8'), 'original');
});
test('dist preview refuses an overlapping root from another registered instance', async (t) => {
  const { call, work, directory, manager } = await fixture(t);
  const main = path.join(work, 'other.conf');
  await writeFile(main, 'http { server { root nginx/html; } }');
  const instance = { name: 'other', platform: 'any', main, prefix: work, files: [], executable: '' };
  await manager.request('upsert', { revision: 1, instance });
  const { revision } = await call('targets');
  await assert.rejects(call('plan', { files, revision, directory }), /重叠/);
});

test('dist HTTP portal requires a live same-origin session, scoped rights and confirmation, even for admins', async (t) => {
  const { work, manager, id, directory, revision, home, call } = await fixture(t);
  const dist = path.join(work, 'dist');
  await mkdir(path.join(dist, '.vite'), { recursive: true });
  await writeFile(path.join(dist, '.vite', 'manifest.json'), JSON.stringify({ 'portal.html': { file: 'portal.html' } }));
  const listener = createServer();
  await new Promise((resolve, reject) => listener.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const services = { ...emptySharingServices(), nginx: { enabled: true, ...all } };
  const password = 'fixture-password';
  const visitor = { name: 'editor', password: 'visitor-password', services };
  const settings = { host: '127.0.0.1', port, services, passwordRemoteAdmin: true };
  const store = await createProjectStore(path.join(work, 'configs'));
  let host;
  try {
    host = await createProjectHost(store, dist, { nginx: () => manager });
    await host.start({ ...settings, password, visitors: [visitor] });
    const post = async (route, payload, cookie = '', source = origin) => {
      const response = await fetch(origin + '/api/' + route, {
        method: 'POST', redirect: 'error',
        headers: { Origin: source, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw Object.assign(Error(result.error), { status: response.status });
      return { result, cookie: response.headers.get('set-cookie')?.split(';')[0] };
    };
    const session = (cookie) => async (action, data = {}, source) =>
      (await post('nginx/dist-' + action, { id, revision, directory, ...data }, cookie, source)).result;
    const login = async (payload) => {
      const { cookie } = await post('sharing/login', payload);
      assert.ok(cookie);
      return session(cookie);
    };
    await assert.rejects(session('')('targets'), { status: 401 });
    const admin = await login({ password });
    const editor = await login({ visitor: visitor.name, password: visitor.password });
    await assert.rejects(admin('targets', {}, 'http://other.invalid'), { status: 403 });
    const scan = await admin('targets');
    assert.equal(scan.remoteAdmin, true);
    assert.equal(scan.targets[0].directory, directory);
    assert.deepEqual(scan.grants, []);
    await assert.rejects(admin('grant'), { status: 403 });
    const spoof = { remoteAdmin: true, deployOwner: true, scope: 'local', scopeAccess: fullAccess };
    assert.deepEqual((await editor('targets', spoof)).targets, []);
    await assert.rejects(editor('plan', { ...spoof, files }), { status: 403 });
    const request = await upload(admin);
    assert.equal(await readFile(home, 'utf8'), 'original');
    await assert.rejects(admin('commit', { ...request, confirm: false }));
    await assert.rejects(editor('commit', request));
    assert.equal(await readFile(home, 'utf8'), 'original');
    const result = await admin('commit', request);
    assert.equal(await readFile(home, 'utf8'), 'new0');
    assert.equal((await admin('status', request)).id, result.id);
    await assert.rejects(editor('history'), { status: 403 });
    const rollback = await admin('rollback', { backup: result.id });
    await admin('commit', { token: rollback.token, plan: rollback.plan, confirm: true, takeover: rollback.takeover });
    assert.equal(await readFile(home, 'utf8'), 'original');
    assert.deepEqual((await editor('targets')).grants, []);
    await call('grant');
    assert.deepEqual((await editor('targets')).grants, [directory]);
    const pending = await editor('plan', { files });
    await call('revoke');
    await assert.rejects(editor('list', { token: pending.token }));
    await host.start({ ...settings, services: { ...services, nginx: { ...services.nginx, deploy: false } } });
    await assert.rejects(admin('targets'), { status: 401 });
    await assert.rejects((await login({ password }))('targets'), { status: 403 });
    assert.equal((await host.audit()).filter((r) => r.action === 'nginx.dist-commit' && r.outcome === 'ok').length, 2);
  } finally {
    await host?.stop();
    await store.close();
  }
});

for (const protocol of ['http:', 'https:']) {
  test(`dist forwarded via ${protocol} isolates targets, grants, receipts and rollback`, (t) => forwardedSite(t, protocol));
}

async function forwardedSite(t, protocol) {
  const local = await fixture(t);
  const remote = await fixture(t);
  const lan = await createLanWorkspaces(path.join(local.work, 'coordinator'));
  const target = createSharedWorkspaces({ nginx: () => remote.manager });
  const gateway = createSharedWorkspaces({ nginx: () => local.manager, lan: () => lan });
  // An anonymous password session still has its own token. Forward only the
  // verified session right, never a browser-supplied host configuration flag.
  const permissions = () => ({ visitor: '', services: { ...emptySharingServices(), nginx: { enabled: true, ...all } } });
  const atTarget = { token: 'a'.repeat(64), settings: permissions() };
  const atGateway = { token: 'b'.repeat(64), settings: permissions() };
  const origin = protocol + '//unit.invalid';
  const cookie = 'devkit_project_session=' + atTarget.token;
  const calls = [];
  // Exercise the actual share transport with an in-memory exchange only. No listening socket or SSH connection.
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const endpoint = new URL(url);
    assert.equal(endpoint.origin, origin);
    assert.equal(options.headers.Origin, origin);
    assert.equal(options.redirect, 'error');
    const route = endpoint.pathname;
    calls.push(route);
    if (route === '/api/sharing/login') {
      assert.deepEqual(JSON.parse(options.body), { password: 'test-passphrase' });
      return Response.json(
        { visitor: '', services: atTarget.settings.services },
        { headers: { 'Set-Cookie': cookie + '; HttpOnly' + (protocol === 'https:' ? '; Secure' : '') } },
      );
    }
    assert.equal(options.headers.Cookie, cookie);
    if (route === '/api/sharing/logout') return Response.json({});
    const payload = JSON.parse(options.body);
    assert.equal(payload.scope, 'local');
    assert.equal(payload.id, remote.id);
    assert.equal(payload.scopeAccess.deployOwner, undefined);
    try {
      return Response.json(await target.request('nginx', route.split('/').at(-1), payload, atTarget));
    } catch (e) {
      return Response.json({ error: e.message }, { status: e.status || 400 });
    }
  });
  try {
    const profile = { name: 'test', mode: 'share', modules: { nginx: true }, password: 'test-passphrase' };
    const [host] = await lan.hostRequest('save', { ...profile, address: origin });
    const localResult = await lan.request(local.manager, 'nginx', 'dist-targets', { id: local.id });
    assert.equal(localResult.owner, true);
    const throughGateway = (action, data = {}) =>
      gateway.request(
        'nginx',
        'dist-' + action,
        {
          id: host.id + ':' + remote.id,
          revision: remote.revision,
          directory: remote.directory,
          ...data,
        },
        atGateway,
      );
    atGateway.settings.services.nginx.deploy = false;
    await assert.rejects(throughGateway('targets', { scopeAccess: fullAccess }), { status: 403 });
    assert.equal(calls.length, 0);
    atGateway.settings.services.nginx.deploy = true;
    const targetNginx = atTarget.settings.services.nginx;
    targetNginx.control = false;
    await assert.rejects(throughGateway('targets'), { status: 403 });
    targetNginx.control = true;
    await assert.rejects(throughGateway('grant', { deployOwner: true }), { status: 403 });
    await assert.rejects(throughGateway('plan', { files }), { status: 403 });
    atTarget.settings.remoteAdmin = true;
    assert.deepEqual((await throughGateway('targets', { remoteAdmin: true, passwordRemoteAdmin: true })).targets, []);
    atGateway.settings.remoteAdmin = 'true';
    assert.deepEqual((await throughGateway('targets')).targets, []);
    atGateway.settings.remoteAdmin = true;
    const elevated = await throughGateway('targets');
    assert.equal(elevated.remoteAdmin, true);
    assert.equal(elevated.targets[0].directory, remote.directory);
    assert.deepEqual(elevated.grants, []);
    const preview = await throughGateway('plan', { files });
    await throughGateway('cancel', { token: preview.token });
    await assert.rejects(throughGateway('grant'), { status: 403 });
    atTarget.settings.remoteAdmin = 'true';
    assert.deepEqual((await throughGateway('targets')).targets, []);
    atTarget.settings.remoteAdmin = false;
    assert.deepEqual((await throughGateway('targets')).targets, []);
    atGateway.settings.remoteAdmin = false;
    await remote.call('grant');
    const scan = await throughGateway('targets');
    assert.equal(scan.owner, false);
    assert.deepEqual(scan.grants, [remote.directory]);
    assert.deepEqual(
      scan.targets.map((t) => t.directory),
      [remote.directory],
    );
    const request = await upload(throughGateway);
    const receipt = await throughGateway('commit', request);
    assert.equal(receipt.operator, '授权访客');
    assert.equal(await readFile(remote.home, 'utf8'), 'new0');
    assert.equal(await readFile(local.home, 'utf8'), 'original');
    assert.equal((await throughGateway('history'))[0].location, undefined);
    await assert.rejects(throughGateway('delete', { backup: receipt.id }), { status: 403 });
    const { token, plan } = await throughGateway('rollback', { backup: receipt.id });
    await throughGateway('commit', { token, plan, confirm: true });
    assert.equal(await readFile(remote.home, 'utf8'), 'original');
    assert.equal(calls.filter((name) => name === '/api/nginx/dist-commit').length, 2);
  } finally {
    gateway.close();
    lan.close();
    target.close();
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test('dist directory revocation invalidates an open visitor upload and frees its reservation', async (t) => {
  const { call, home } = await fixture(t);
  await call('grant');
  const { token } = await call('plan', { files }, all);
  await call('revoke');
  await assert.rejects(call('list', { token }, all), /过期|撤销/);
  await assert.rejects(
    call('chunk', { token, chunks: [{ name: 'index.html', offset: 0, data: 'bmV3MA==' }] }, all),
    /过期|撤销/,
  );
  const next = await call('plan', { files });
  await call('cancel', { token: next.token });
  assert.equal(await readFile(home, 'utf8'), 'original');
});

test('dist replaced directory invalidates both remembered site and active grant', async (t) => {
  const { call, directory } = await fixture(t);
  await call('grant');
  await call('commit', { ...(await upload(call)), remember: true });
  await rename(directory, directory + '-previous');
  await mkdir(directory);
  const scan = await call('targets');
  assert.equal(scan.stale, true);
  assert.equal(scan.directory, '');
  assert.deepEqual(scan.revoked, [directory]);
  assert.deepEqual((await call('targets', {}, all)).targets, []);
  await assert.rejects(call('plan', { files }, all), { status: 403 });
});

test('dist host rejects out-of-order or corrupted chunks without changing the online page', async (t) => {
  const { call, home } = await fixture(t);
  const { token, plan, takeover } = await call('plan', { files: [files[0]] });
  const chunk = (offset, text) =>
    call('chunk', { token, chunks: [{ name: 'index.html', offset, data: Buffer.from(text).toString('base64') }] });
  await assert.rejects(chunk(2, 'w0'), /偏移/);
  assert.equal((await chunk(0, 'ne')).received, 2);
  await assert.rejects(chunk(0, 'ne'), /偏移/);
  await assert.rejects(chunk(2, 'w1'), /校验/);
  await assert.rejects(call('commit', { token, plan, confirm: true, takeover }), /校验/);
  assert.equal(await readFile(home, 'utf8'), 'original');
  assert.equal((await call('targets')).pending, undefined);
  assert.deepEqual(await call('history'), []);
});

test('administrator can deploy and roll back an ungranted site without exposing it to visitors', async t => {
  const { call, directory, home } = await fixture(t);
  const direct = (action, payload) => call(action, payload, { ...all, remoteAdmin: true });
  const scan = await direct('targets');
  assert.deepEqual(scan.grants, []);
  assert.equal(scan.remoteAdmin, true);
  assert.equal(scan.targets[0].directory, directory);
  await assert.rejects(direct('grant'), { status: 403 });
  await assert.rejects(direct('plan', { files, directory: path.parse(directory).root }));
  await direct('commit', await upload(direct));
  assert.equal(await readFile(home, 'utf8'), 'new0');
  const [latest] = await direct('history');
  assert.equal((await call('targets', {}, all)).targets.length, 0);
  await assert.rejects(call('history', { remoteAdmin: true }, all), { status: 403 });
  const plan = await direct('rollback', { backup: latest.id });
  await direct('commit', { token: plan.token, plan: plan.plan, confirm: true, takeover: plan.takeover });
  assert.equal(await readFile(home, 'utf8'), 'original');
});
