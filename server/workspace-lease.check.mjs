import { fixture as serviceFixture, serviceTest } from '../scripts/service-fixture.mjs';
const { createRdpSessions, createVncSockets } = await serviceFixture('remote-desktop');
const { createRelay } = await serviceFixture('relay');
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { pluginManifest, publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
const { createCronManager } = await serviceFixture('cron-jobs');
import { createOfficialPluginStore } from './official-plugins.mjs';
const { createProtocolLab } = await serviceFixture('protocol-lab');
const { createTrafficProxy } = await serviceFixture('traffic-proxy');

// Local plugin services and signed UI fixtures exercise cross-store leases
// without a network, catalog private key or installed user plugins.
async function fixture(t, id) {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-session-'));
  const zip = new JSZip(), version = '1.1.1';
  const manifest = pluginManifest('panel', version, {id,contributes:{workspaces:[id]}});
  zip.file('plugin.json', JSON.stringify(manifest));
  zip.file('ui.js', '/* fixture */');
  const bytes = await zip.generateAsync({ type: 'nodebuffer' });
  const options = { publicKey, catalogFile: path.join(root, 'catalog.json'), directory: path.join(root, 'plugins') };
  await writeFile(options.catalogFile, signedCatalog({
    ...manifest,
    filename: id + '-' + version + '.devkit-plugin', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
  }));
  const plugins = createOfficialPluginStore({ ...options, fetchPackage: async () => new Response(bytes) });
  const other = createOfficialPluginStore(options);
  const services = [];
  t.after(async () => {
    for (const service of services) await service.close();
    await rm(root, { recursive: true, force: true });
  });
  await plugins.install(id);
  return {
    root, plugins, track(service) { services.push(service); return service; },
    busy: () => assert.rejects(other.change(id, 'uninstall'), /正在处理任务/),
    toggle: enabled => plugins.change(id, enabled ? 'enable' : 'disable'),
  };
}

serviceTest('proxy leases only a successfully started listener, releases on removal and retries failed binds', async t => {
  const { root, plugins, track, busy, toggle } = await fixture(t, 'traffic-proxy');
  const proxy = track(await createTrafficProxy(root, { plugins }));
  const config = { listenHost: '127.0.0.1', port: 0, targetOrigin: 'http://127.0.0.1:1' };
  await proxy.request('save-config', config);
  const started = await proxy.request('start');
  await busy();
  const second = await proxy.request('create-proxy', { ...config, name: '备用代理', port: started.port });
  const ref = { proxyId: second.proxyId };
  await assert.rejects(proxy.request('start', ref), /启动失败/);
  await proxy.request('stop');
  await toggle(false);
  await assert.rejects(proxy.request('start', ref), /启用/);
  await toggle(true);
  await proxy.request('start', ref);
  await busy();
  await proxy.request('remove-proxy', ref);
  await toggle(false);
});

serviceTest('protocol sessions reject overlapping connects, release on peer EOF and preserve profiles', async t => {
  const { root, plugins, track, busy, toggle } = await fixture(t, 'protocol-lab');
  const lab = track(await createProtocolLab(root, plugins));
  const [profile] = (await lab.request('save-profile', { name: '测试', protocol: 'tcp-server', port: 0 })).profiles;
  const connecting = lab.request('connect', profile);
  await assert.rejects(lab.request('connect', profile), /正在连接/);
  const { port } = (await connecting).profiles[0];
  await busy();
  const [client] = (await lab.request('save-profile', { name: '本地', protocol: 'tcp-client', port })).profiles;
  await lab.request('connect', client);
  await lab.request('disconnect', profile);
  await t.waitFor(async () => {
    assert.equal((await lab.request('frames', client)).profile.status, 'disconnected');
    await toggle(false);
  });
  await toggle(true);
  await assert.rejects(lab.request('connect', client), /TCP 连接失败/);
  await toggle(false);
  assert.equal((await lab.request('get')).profiles.length, 2);
});

serviceTest('relay keeps its UI available until forwarding stops', async t => {
  const { plugins, track, busy, toggle } = await fixture(t, 'relay');
  const relay = track(createRelay(undefined, () => {}, plugins));
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const listenPort = server.address().port;
  await new Promise(resolve => server.close(resolve));
  let rows = [];
  const call = (action, input) => relay.request({ action, input, rows, access: {}, commit(next) { rows = next; } });
  const rule = await call('save', { role: 'A', name: '测试', bind: '127.0.0.1', target: '127.0.0.1', targetPort: 80, listenPort });
  await call('start', { ...rule, mode: 'direct' });
  await busy();
  await call('stop', rule);
  await toggle(false);
});

serviceTest('desktop sockets and shared remote displays pin remote-desktop independently', async t => {
  const { plugins, track, busy, toggle } = await fixture(t, 'remote-desktop');
  const server = createServer(socket => socket.write('RFB 003.008\n')).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const host = { mode: 'vnc', protocol: 'vnc', address: '127.0.0.1', port: server.address().port };
  const desktop = track(createVncSockets(() => host, undefined, plugins));
  const opened = await desktop.request('vnc-open', {});
  await busy();
  const web = track(createRdpSessions({}, plugins));
  const ready = Promise.withResolvers(), token = 'browser';
  const session = web.open(host, {}, { direct: true, token, verify() {}, stream: {
    signal: new AbortController().signal,
    async write(id, display, signal) {
      await display.next();
      ready.resolve(id);
      await once(signal, 'abort');
    },
  } });
  session.catch(ready.reject);
  const id = await ready.promise;
  await desktop.request('vnc-close', opened);
  await busy();
  web.disconnect({ id }, token);
  await session;
  await toggle(false);
});

serviceTest('a VNC peer can end its stream with a rejected saved password before the renderer processes the last frame', async t => {
  const { plugins, track, busy, toggle } = await fixture(t, 'remote-desktop');
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const host = { id: 'desktop', mode: 'vnc', address: '127.0.0.1', port: server.address().port, secret: 'encrypted' };
  const cleared = [];
  const desktop = track(createVncSockets(() => host, {
    password: () => 'saved',
    setDisplayPassword: (expected, value) => cleared.push([expected, value]),
  }, plugins));
  const connected = once(server, 'connection');
  const session = await desktop.request('vnc-open', host);
  const [peer] = await connected;
  await busy();
  assert.equal(await desktop.request('vnc-password-read', session), 'saved');
  const last = desktop.request('vnc-read', session);
  peer.end('Password changed');
  assert.equal(Buffer.from(await last).toString(), 'Password changed');
  // Wait for the TCP close and release before simulating the renderer's IPC.
  await t.waitFor(() => toggle(false));
  await toggle(true);
  await assert.rejects(desktop.request('vnc-password-read', session), /关闭/);
  await assert.rejects(desktop.request('vnc-password-save', { ...session, password: 'new' }), /关闭/);
  await desktop.request('vnc-password-save', { ...session, password: '' });
  await assert.rejects(desktop.request('vnc-password-save', { ...session, password: '' }), /关闭/);
  assert.deepEqual(cleared, [[host, '']]);
  await desktop.request('vnc-close', session);
  await toggle(false);
});

serviceTest('cron preserves upgraded schedules, skips downtime and holds one lease until results persist', async t => {
  const { root, plugins, track, busy, toggle } = await fixture(t, 'cron-jobs');
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-01-01T00:00:00Z') });
  const folder = path.join(root, 'cron-jobs');
  await mkdir(folder);
  const job = { id: 'legacy', name: '原计划', enabled: true, schedule: '* * * * *', command: 'echo ready', nextRunAt: '2025-12-31T23:59:00Z' };
  await writeFile(path.join(folder, 'state.json'), JSON.stringify({ jobs: [job], history: [] }));
  await toggle(false);
  const cron = track(await createCronManager(root, plugins));
  assert.equal(cron.pausedJobCount, 1);
  t.mock.timers.tick(180_000);
  await toggle(true);
  assert.equal(cron.pausedJobCount, 0);
  assert.equal((await cron.request('get')).jobs[0].nextRunAt, '2026-01-01T00:04:00.000Z');
  t.mock.timers.tick(60_000);
  await assert.rejects(cron.request('run-now', job), /正在执行/);
  await t.waitFor(async () => assert.deepEqual((await cron.request('get')).history.map(row => row.status), ['success']), { timeout: 10000 });
  await t.waitFor(async () => assert.equal((await cron.request('get')).jobs[0].running, false));
  await toggle(false);
  await cron.close();
  t.mock.timers.tick(120_000);
  const restored = track(await createCronManager(root, plugins));
  await toggle(true);
  assert.equal((await restored.request('get')).history.length, 1);
  assert.equal((await restored.request('get')).jobs[0].nextRunAt, '2026-01-01T00:07:00.000Z');
  await restored.request('upsert', { ...job, command: process.platform === 'win32' ? 'Start-Sleep -Seconds 15' : 'sleep 15' });
  await restored.request('run-now', { id: job.id, background: true });
  await busy();
  await restored.request('stop-run', job);
  await toggle(false);
  assert.equal((await restored.request('get')).history[0].status, 'cancelled');
});
