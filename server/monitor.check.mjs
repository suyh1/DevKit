import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, readdir, writeFile, mkdir, rename, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import { createMonitorManager, normalizeMonitor, probeMonitor } from './monitor-manager.mjs';
import { monitorHistory, monitorSegment } from './monitor-history.mjs';
import { createSharedWorkspaces } from './shared-workspaces.mjs';
import { emptySharingServices, sharingServices } from '../shared/sharing.mjs';

const config = (extra = {}) => ({ name: '本地检测', type: 'http', url: 'http://127.0.0.1/', enabled: true, interval: 10, timeout: 1, failures: 2, status: 200, ...extra });
async function fixture(t, options = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'devkit-monitor-'));
  let manager = await createMonitorManager(directory, { auto: false, ...options });
  t.after(async () => { await manager.close(); await rm(directory, { recursive: true, force: true }); });
  return { get manager() { return manager; }, directory, async reopen(extra = {}) { await manager.close(); manager = await createMonitorManager(directory, { auto: false, ...options, ...extra }); return manager; } };
}
async function add(manager, item) {
  const state = await manager.request('get');
  return (await manager.request('upsert', { revision: state.revision, monitor: config(item) })).monitors.at(-1);
}
const wait = async predicate => { for (let i = 0; i < 100; i++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); } assert.fail('检测未在预期时间完成'); };

test('certificate milestones deduplicate across checks and host restart', async t => {
  let clock = Date.now();
  const expires = new Date(clock + 29 * 86400000).toISOString(), events = [];
  const f = await fixture(t, { now: () => clock, probe(_target, _signal, observe) {
    observe({ host:'example.test', fingerprint:'test', expires }); return 'HTTP 200';
  }, deliver: async (_url, options) => { events.push(JSON.parse(options.body)); return new Response(null, { status:204 }); } });
  const item = await add(f.manager, { webhook: { url:'http://127.0.0.1/', certificate:true } });
  const check = () => f.manager.request('check', {id:item.id});
  await check(); await wait(async () => (await f.manager.request('get')).monitors[0].notification.state === 'sent');
  await f.reopen(); await check(); clock += 23 * 86400000; await check();
  await wait(() => events.length === 2); await check();
  assert.deepEqual(events.map(row => row.certificate.threshold), [30,7]);
  assert.equal((await f.manager.request('get')).monitors[0].certificate.expires, expires);
});

test('LAN monitoring follows saved targets and restricts associations without host access', async t => {
  let targets = [{ id: 'fixture-lan', name: 'Fixture', address: '127.0.0.1', port: 2222 }];
  let target;
  const { manager } = await fixture(t, { lan: () => ({ monitorTargets: () => targets }), async probe(value) { target = value; return 'TCP fixture'; } });
  const [source] = await manager.request('sources');
  assert.equal(source.source.type, 'lan');
  assert.deepEqual(await manager.request('sources', {}, { allowLan: false }), []);
  const monitor = await add(manager, { source: source.source });
  assert.equal(monitor.type, 'tcp');
  await manager.request('check', { id: monitor.id });
  assert.deepEqual([target.type, target.host, target.port], ['tcp', '127.0.0.1', 2222]);
  const [status] = await manager.request('lan-statuses');
  assert.deepEqual([status.hostId, status.id, status.state], [source.source.id, monitor.id, 'up']);
  assert.ok(status.checkedAt);
  await assert.rejects(manager.request('upsert', { revision: 1, monitor: config({ source: source.source }) }, { allowLan: false }), /远程主机与终端/);
  targets = [];
  await manager.request('check', { id: monitor.id });
  const state = await manager.request('get');
  assert.equal(state.monitors[0].samples.length, 2);
  assert.match(state.monitors[0].detail, /已移除/);
});

test('remote JAR executes on its registered host and webhook transitions retry with a stable event ID', async t => {
  let clock = Date.now(), healthy = false;
  const calls = [], attempts = [], source = { type: 'jar', id: 'host:instance' };
  const { manager, directory } = await fixture(t, {
    now: () => clock,
    lan: () => ({ monitorJarSources: () => [{ label: 'Target / demo', source }], hostName: () => 'Target', async monitorJar(id, timeout) {
      calls.push([id, timeout]); return { state: healthy ? 'healthy' : 'unhealthy', detail: healthy ? 'HTTP 200' : 'HTTP 503' };
    } }),
    probe: () => assert.fail('remote localhost must not run at the center'),
    deliver: async (_url, options) => {
      attempts.push({ ...JSON.parse(options.body), key: options.headers['Idempotency-Key'] });
      return new Response(null, { status: attempts.length === 1 ? 503 : 204 });
    },
  });
  assert.deepEqual(await manager.request('sources', {}, { allowRemoteJar: false }), []);
  const item = await add(manager, { source, webhook: { url: 'http://127.0.0.1/delivery', down: true, up: true } });
  await manager.request('check', { id: item.id });
  assert.equal(attempts.length, 0);
  const failure = await manager.request('check', { id: item.id });
  assert.equal(failure.monitors[0].executionHost, 'Target');
  await manager.tick();
  assert.equal(attempts.length, 1);
  assert.equal(JSON.parse(await readFile(path.join(directory, 'monitor/monitors.json'), 'utf8')).notifications[0]?.attempts, 1);
  healthy = true; clock += 15001;
  await manager.request('check', { id: item.id });
  await manager.tick();
  assert.equal(attempts.length, 2);
  assert.equal((await manager.request('get')).monitors[0].notification?.state, 'sent');
  await manager.tick();
  assert.equal(attempts.length, 3);
  assert.equal(attempts[0].id, attempts[1].id);
  assert.ok(attempts.every(item => item.id === item.key));
  assert.deepEqual(attempts.map(item => item.event), ['down', 'down', 'up']);
  assert.deepEqual(calls, [[source.id, 1], [source.id, 1], [source.id, 1]]);
  assert.equal((await manager.request('get', {}, { allowWebhook: false })).monitors[0].webhook.url, '');
});

test('real HTTP status, redirects, timeout and TCP are bounded and do not consume bodies', async t => {
  const server = http.createServer((req, res) => {
    if (req.url === '/redirect') { res.writeHead(302, { Location: '/' }); res.end(); }
    else if (req.url === '/loop') { res.writeHead(302, { Location: '/loop' }); res.end(); }
    else if (req.url === '/slow') { /* timeout must destroy the connection */ }
    else { res.writeHead(req.url === '/bad' ? 503 : 200); res.flushHeaders(); res.write('header-only'); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.equal(await probeMonitor(config({ url: url + '/redirect' }), AbortSignal.timeout(2000)), 'HTTP 200');
  await assert.rejects(probeMonitor(config({ url: url + '/bad' }), AbortSignal.timeout(2000)), /503/);
  await assert.rejects(probeMonitor(config({ url: url + '/loop' }), AbortSignal.timeout(2000)), /重定向/);
  await assert.rejects(probeMonitor(config({ url: url + '/slow' }), AbortSignal.timeout(50)));
  const tcp = net.createServer(socket => socket.end()); tcp.listen(0, '127.0.0.1'); await once(tcp, 'listening'); t.after(() => tcp.close());
  assert.equal(await probeMonitor({ type: 'tcp', host: '127.0.0.1', port: tcp.address().port }, AbortSignal.timeout(1000)), 'TCP 连接成功');
  assert.throws(() => normalizeMonitor(config({ url: 'file:///etc/passwd' })), /HTTP/);
  assert.throws(() => normalizeMonitor(config({ interval: 0 })), /10/);
  assert.throws(() => normalizeMonitor(config({ type: 'tcp', host: '', port: 0 })), /TCP/);
});

test('thresholds create one incident, recovery closes it, persisted history survives restart and stale status expires', async t => {
  let clock = Date.now(), healthy = false;
  const f = await fixture(t, { now: () => clock, probe: async () => { if (!healthy) throw new Error('HTTP 503'); return 'HTTP 200'; } });
  const item = await add(f.manager, {});
  let state = await f.manager.request('check', { id: item.id }); assert.equal(state.monitors[0].state, 'pending');
  clock += 10000;
  state = await f.manager.request('check', { id: item.id }); assert.equal(state.monitors[0].state, 'down'); assert.equal(state.monitors[0].incidents.length, 1);
  await f.manager.request('check', { id: item.id }); assert.equal((await f.manager.request('get')).monitors[0].incidents.length, 1);
  healthy = true; clock += 10000; state = await f.manager.request('check', { id: item.id });
  assert.equal(state.monitors[0].state, 'up'); assert.ok(state.monitors[0].incidents[0].end); assert.equal(state.monitors[0].availability, 25);
  const compact = await f.manager.request('get', { compact: true });
  assert.deepEqual(compact.monitors[0].incidents, []);
  const events = await f.manager.request('get', { compact: true, showEvents: true, known: compact.version });
  assert.deepEqual(events.monitors[0].incidents, state.monitors[0].incidents);
  assert.deepEqual(await f.manager.request('get', { compact: true, known: compact.version }), { unchanged: true });
  await f.reopen(); state = await f.manager.request('get'); assert.equal(state.monitors[0].samples.length, 4); assert.equal(state.monitors[0].incidents.length, 1);
  clock += 31000; assert.equal((await f.manager.request('get')).monitors[0].state, 'unknown');
  clock += 86400000; assert.equal((await f.manager.request('get')).monitors[0].availability, null);
  assert.ok(JSON.parse(await readFile(path.join(f.directory, 'monitor/monitors.json'), 'utf8')).runtime[item.id]);
});

test('scheduler keeps at most three checks in flight, coalesces manual checks and discards obsolete results', async t => {
  let count = 0, peak = 0; const releases = [];
  const f = await fixture(t, { probe: async () => { count++; peak = Math.max(peak, count); await new Promise(resolve => releases.push(resolve)); count--; return 'ok'; } });
  const items = [];
  for (let i = 0; i < 4; i++) items.push(await add(f.manager, { name: `任务${i}` }));
  await f.manager.tick(); await wait(() => count === 3); assert.equal(peak, 3);
  const coalesced = f.manager.request('check', { id: items[0].id });
  await assert.rejects(f.manager.request('check', { id: items[3].id }), /稍后/);
  const before = await f.manager.request('get');
  await f.manager.request('remove', { id: items[0].id, revision: before.revision });
  for (const release of releases.splice(0)) release(); await coalesced;
  await wait(() => releases.length === 1); releases.shift()(); // backfill before the next tick
  await wait(async () => !(await f.manager.request('get')).monitors.some(item => item.checking));
  assert.equal((await f.manager.request('get')).monitors.length, 3);
  assert.equal(JSON.parse(await readFile(path.join(f.directory, 'monitor/monitors.json'), 'utf8')).runtime[items[0].id], undefined);
});

test('pause and maintenance suppress checks; revisions reject stale writes and sources resolve current project/JAR settings', async t => {
  const clock = Date.now(), targets = [];
  let host = '127.0.0.1';
  const f = await fixture(t, { now: () => clock, probe: async target => { targets.push(target); return 'ok'; },
    projects: () => ({ get: async () => ({ profiles: [{ id: 'dev', name: '开发', variables: [{ key: 'host', value: host }], projects: [{ id: 'web', name: '网页', url: 'http://{{host}}/', enabled: true, query: [] }] }] }) }),
    jar: () => ({ request: async () => ({ instances: [{ id: 'java', name: 'Java', env: { SECRET: 'never-expose' }, health: { type: 'tcp', host: 'localhost', port: 8080 } }] }) }) });
  const paused = await add(f.manager, { enabled: false });
  const maintained = await add(f.manager, { maintenance: { start: new Date(clock - 1000).toISOString(), end: new Date(clock + 60000).toISOString() } });
  await assert.rejects(f.manager.request('check', { id: paused.id }), /暂停/); await assert.rejects(f.manager.request('check', { id: maintained.id }), /维护/);
  const project = await add(f.manager, { source: { type: 'project', profileId: 'dev', projectId: 'web' } });
  await f.manager.request('check', { id: project.id }); host = 'localhost'; await f.manager.request('check', { id: project.id });
  assert.match(targets[0].url, /127.0.0.1/); assert.match(targets[1].url, /localhost/);
  const java = await add(f.manager, { source: { type: 'jar', id: 'java' } }); await f.manager.request('check', { id: java.id }); assert.equal(targets.at(-1).type, 'tcp');
  const sources = await f.manager.request('sources'); assert.equal(JSON.stringify(sources).includes('never-expose'), false);
  assert.deepEqual(await f.manager.request('sources', {}, { allowProjects: false, allowJar: false }), []);
  const trends = { compact: true, trendIds: [project.id], showEvents: true };
  const allowed = await f.manager.request('get', trends, { projectAllow: new Set(['dev:web']) });
  assert.equal(allowed.monitors.find(item => item.id === project.id).samples.length, 2);
  for (const access of [{ allowProjects: false }, { projectAllow: new Set(['dev:other']) }]) {
    const hidden = await f.manager.request('get', { ...trends, known: allowed.version }, access);
    assert.notEqual(hidden.version, allowed.version);
    assert.deepEqual(hidden, await f.manager.request('get', { compact: true }, access));
    assert.equal(hidden.monitors.some(item => item.id === project.id), false);
  }
  await assert.rejects(f.manager.request('remove', { id: paused.id, revision: 0 }), /已被更新/);
});

test('shared monitoring defaults off; read, edit and operation permissions are independent', async t => {
  const f = await fixture(t, { probe: async () => 'ok' }), workspaces = createSharedWorkspaces({ monitor: () => f.manager });
  const services = emptySharingServices(), settings = { services }, call = (action, payload = {}) => workspaces.request('monitor', action, payload, { token: 'test', settings });
  assert.equal(sharingServices({ services: { projects: services.projects, nginx: services.nginx, http: services.http, jar: services.jar } }).monitor.enabled, false);
  await assert.rejects(call('get'), /未开放/); services.monitor.enabled = true;
  assert.equal((await call('get')).monitors.length, 0);
  await assert.rejects(call('upsert', { revision: 0, monitor: config({ enabled: false }) }), /编辑/);
  const editor = { enabled: true, edit: true, control: false };
  services.monitor = editor;
  let state = await call('upsert', { revision: 0, monitor: config({ enabled: false }) }); const id = state.monitors[0].id;
  await assert.rejects(call('toggle', { id, revision: state.revision, enabled: true }), /运行/);
  await assert.rejects(call('check', { id }), /运行/);
  services.monitor = { ...editor, control: true };
  state = await call('toggle', { id, revision: state.revision, enabled: true });
  services.monitor = { enabled: true, edit: false, control: true };
  await call('check', { id }); await assert.rejects(call('remove', { id, revision: state.revision }), /编辑/);
  services.monitor = editor;
  await assert.rejects(call('upsert', { revision: state.revision, monitor: { ...state.monitors[0], enabled: false } }), /运行/);
  await assert.rejects(call('remove', { id, revision: state.revision }), /运行/);
});

test('retention prunes old samples; locks and invalid storage fail closed, atomic failures keep the prior revision', async t => {
  const clock = Date.now(), f = await fixture(t, { now: () => clock, probe: async () => 'ok' });
  const item = await add(f.manager, {}), filename = path.join(f.directory, 'monitor/monitors.json');
  await assert.rejects(createMonitorManager(f.directory, { auto: false }), /占用|使用|锁/);
  const state = await f.manager.request('get');
  await rename(filename, filename + '.saved'); await mkdir(filename);
  await assert.rejects(f.manager.request('toggle', { id: item.id, revision: state.revision, enabled: false }));
  assert.equal((await f.manager.request('get')).revision, state.revision); assert.equal((await f.manager.request('get')).monitors[0].enabled, true);
  await rm(filename, { recursive: true }); await rename(filename + '.saved', filename);
  await f.manager.close();
  const stored = JSON.parse(await readFile(filename, 'utf8'));
  stored.runtime[item.id] = { state: 'up', streak: 0, checkedAt: new Date(clock).toISOString(), incidents: [], samples: Array.from({ length: 1440 }, (_, i) => ({ at: new Date(clock - (1440 - i) * 1000).toISOString(), ok: true, elapsed: 1 })) };
  stored.runtime[item.id].samples[0].at = new Date(clock - 8 * 86400000).toISOString();
  await writeFile(filename, JSON.stringify(stored)); await f.reopen();
  const result = await f.manager.request('check', { id: item.id }); assert.equal(result.monitors[0].samples.length, 1440); assert.ok(result.monitors[0].samples.every(sample => clock - Date.parse(sample.at) <= 7 * 86400000));
  const summary = await f.manager.request('get', { compact: true });
  assert.equal(summary.monitors[0].samples.length, 1);
  assert.equal(summary.monitors[0].sampleCount, 1440);
  assert.deepEqual(await f.manager.request('get', { compact: true, known: summary.version }), { unchanged: true });
  const detail = await f.manager.request('get', { compact: true, known: summary.version, detailId: item.id });
  assert.equal(detail.monitors[0].samples.length, 60);
  const page = await f.manager.request('get', { compact: true, trendIds: [item.id] });
  assert.deepEqual(page.monitors[0].samples, detail.monitors[0].samples);
  const hidden = await f.manager.request('get', { compact: true, trendIds: [...Array(20).fill('other'), item.id] });
  assert.equal(hidden.monitors[0].samples.length, 1);
  assert.deepEqual(await f.manager.request('get',{compact:true,trendIds:[item.id],known:page.version}),{unchanged:true});
  const index = JSON.parse(await readFile(filename, 'utf8'));
  assert.equal(index.schemaVersion, 2);
  assert.ok(index.runtime[item.id].sampleFile);
  assert.ok(!index.runtime[item.id].samples);
  await f.reopen();
  assert.deepEqual((await f.manager.request('get')).monitors[0].samples, result.monitors[0].samples);
  await f.manager.close(); await writeFile(filename, '{broken');
  await assert.rejects(createMonitorManager(f.directory, { auto: false }), /原文件已保留/);
  assert.equal(await readFile(filename, 'utf8'), '{broken');
  assert.throws(() => normalizeMonitor(config({ id: '__proto__' })), /标识/);
});

test('monitor checkpoints survive incremental saves, failed publication, rollover and clock changes', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'devkit-history-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const index = path.join(folder, 'monitors.json');
  const loadIndex = async () => JSON.parse(await readFile(index, 'utf8'));
  const files = async () => (await readdir(folder)).filter(name => monitorSegment.test(name)).sort();
  const sample = i => ({ at: new Date(1700000000000 + i * 60000).toISOString(), ok: true, elapsed: i, detail: 'HTTP 200' });
  let data = { runtime: { app: { samples: Array.from({ length: 1440 }, (_, i) => sample(i)) } } };
  let history = monitorHistory(folder);
  await history.save(data);
  const base = (await loadIndex()).runtime.app.sampleFile;
  const info = await stat(path.join(folder, base), { bigint: true });
  const append = async i => {
    data.runtime.app.samples = [...data.runtime.app.samples.slice(1), sample(i)];
    await history.save(data);
  };
  await append(1440);
  const committed = await loadIndex(), tail = committed.runtime.app.sampleTail;
  assert.equal(committed.schemaVersion, 3);
  assert.equal(committed.runtime.app.sampleFile, base);
  assert.ok((await stat(path.join(folder, tail))).size < Number(info.size) / 100);
  const expected = data.runtime.app.samples;
  await rename(index, index + '.saved');
  await mkdir(index);
  await assert.rejects(append(1441));
  assert.deepEqual(await files(), [base, tail]);
  await rm(index, { recursive: true });
  await rename(index + '.saved', index);
  history = monitorHistory(folder);
  data = await loadIndex();
  await history.load(data);
  assert.deepEqual(data.runtime.app.samples, expected);
  for (let i = 1441; i < 1500; i++) await append(i);
  const roll = await loadIndex();
  assert.equal(roll.runtime.app.sampleFile, base);
  assert.deepEqual(await files(), [base, roll.runtime.app.sampleTail]);
  assert.equal((await stat(path.join(folder, base), { bigint: true })).mtimeNs, info.mtimeNs);
  await append(1500);
  const combined = await loadIndex();
  assert.notEqual(combined.runtime.app.sampleFile, base);
  assert.equal(combined.runtime.app.sampleTail, undefined);
  assert.deepEqual(await files(), [combined.runtime.app.sampleFile]);
  await append(1501);
  data.runtime.app.samples = data.runtime.app.samples.filter((_, i) => i !== 4).concat(sample(1502));
  await history.save(data);
  const restored = await loadIndex();
  assert.equal(restored.runtime.app.sampleTail, undefined);
  await monitorHistory(folder).load(restored);
  assert.deepEqual(restored.runtime.app.samples, data.runtime.app.samples);
});

test('a missing monitor index never starts an empty store over an existing checkpoint or delta', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-missing-index-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'monitor');
  await mkdir(directory);
  for (const version of [2, 3]) {
    const name = 'samples-v' + version + '-12345678-1234-1234-1234-123456789abc.json';
    await writeFile(path.join(directory, name), 'preserve');
    await assert.rejects(createMonitorManager(root, { auto: false }), /原文件已保留.*索引缺失/);
    assert.deepEqual(await readdir(directory), [name]);
    assert.equal(await readFile(path.join(directory, name), 'utf8'), 'preserve');
    await rm(path.join(directory, name));
  }
  const manager = await createMonitorManager(root, { auto: false });
  try { assert.deepEqual((await manager.request('get')).monitors, []); }
  finally { await manager.close(); }
});

test('field previews are reserved for offline samples and never copied into live verdicts', async () => {
  const { previewSample, checkContent } = await import('../shared/monitor-content.mjs');
  const rule = { kind: 'pointer', path: '/a~1b/0', value: 'true' };
  const sample = JSON.stringify({ 'a/b': ['private-string'], other: 'secret' });
  const result = previewSample(rule, sample);
  assert.match(result.verdict, /类型不同/);
  assert.deepEqual(result.extracted, { type: 'string', value: '"private-string"' });
  assert.equal(checkContent(rule, sample, assert.fail), result.verdict);
  assert.doesNotMatch(result.verdict, /private|secret/);
  assert.equal(previewSample(rule, 'invalid').extracted, undefined);
  assert.equal(previewSample(rule, '{"a/b":[{}]}').extracted, undefined);
  assert.equal(previewSample(rule, '{"a/b":[null]}').extracted.value, 'null');
  assert.ok(previewSample(rule, JSON.stringify({ 'a/b': ['x'.repeat(300)] })).extracted.value.length <= 161);
});

test('business rules bound response reads, keep typed JSON semantics and never publish response fragments', async t => {
  const server = http.createServer((req, res) => {
    if (req.url === '/redirect') return res.writeHead(302, { location: '/ok' }).end('discard');
    if (req.url === '/large') { res.write('x'.repeat(262144)); return res.end('!'); }
    if (req.url === '/slow') { res.write('x'); return; }
    if (req.url === '/broken') { res.writeHead(200, { 'Content-Length': 200 }); res.write('secret'); return setTimeout(() => res.destroy(), 5); }
    if (req.url === '/invalid') return res.end('private-invalid-json');
    if (req.url === '/invalid-bytes') return res.end(Buffer.from([0xff]));
    if (req.url === '/status') return res.writeHead(503).end('secret');
    if (req.url === '/zipped') return res.writeHead(200, { 'Content-Encoding': 'gzip' }).end('secret');
    if (req.url === '/limit') return res.end('x'.repeat(262144));
    res.end(JSON.stringify({ 'a/b': [{ '~': req.url === '/ok' ? false : 'false' }], token: 'secret' }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const pointer = { kind: 'pointer', path: '/a~1b/0/~0', value: 'false' };
  const run = (route, contentRule = pointer, timeout = 2000) => probeMonitor(normalizeMonitor(config({
    url: 'http://127.0.0.1:' + server.address().port + '/' + route, contentRule,
  })), AbortSignal.timeout(timeout));
  assert.match(await run('redirect'), /业务内容符合/);
  assert.match(await run('ok', { kind: 'keyword', value: 'token' }), /业务内容符合/);
  assert.match(await run('limit', { kind: 'keyword', value: 'x' }), /业务内容符合/);
  for (const [route, message] of [['large', /超过/], ['bad', /类型不同/], ['broken', /中断/],
    ['invalid', /内容未验证/], ['invalid-bytes', /UTF-8/], ['zipped', /内容未验证/], ['status', /HTTP 503/]]) {
    await assert.rejects(run(route), error => message.test(error.message) && !/secret|private/.test(error.message));
  }
  await assert.rejects(run('ok', { ...pointer, path: '/a~1b/length' }), /找不到/);
  await assert.rejects(run('ok', { ...pointer, path: '/a~1b' }), /标量/);
  await assert.rejects(run('slow', pointer, 80));
  assert.throws(() => normalizeMonitor(config({ contentRule: { ...pointer, path: '/~2' } })), /Pointer/);
  assert.throws(() => normalizeMonitor(config({ contentRule: { ...pointer, value: '{}' } })), /标量/);
  assert.throws(() => normalizeMonitor(config({ contentRule: pointer, source: { type: 'jar', id: 'remote:1' } })), /只支持/);
});

test('HTTP 200 business outages open one incident, recover once and mask rules for viewers', async t => {
  let healthy = false;
  const server = http.createServer((_req, res) => res.end(JSON.stringify({ ok: healthy, private: 'secret-sample-42' })));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => server.close());
  const messages = [];
  const f = await fixture(t, { deliver: async (_url, { body }) => { messages.push(JSON.parse(body)); return new Response(null, { status: 204 }); } });
  const item = await add(f.manager, { url: 'http://127.0.0.1:' + server.address().port, failures: 1,
    contentRule: { kind: 'pointer', path: '/ok', value: 'true' }, webhook: { url: 'https://example.test/webhook' } });
  const check = async () => (await f.manager.request('check', { id: item.id })).monitors[0];
  assert.equal((await check()).state, 'down');
  assert.equal((await check()).incidents.length, 1);
  healthy = true;
  assert.equal((await check()).state, 'up');
  assert.ok((await check()).incidents[0].end);
  await wait(() => messages.length === 2);
  assert.deepEqual(messages.map(m => m.event), ['down', 'up']);
  assert.doesNotMatch(JSON.stringify(messages), /secret-sample-42|contentRule/);
  assert.doesNotMatch(await readFile(path.join(f.directory, 'monitor/monitors.json'), 'utf8'), /secret-sample-42/);
  const old = await f.manager.request('get', {}, { allowEdit: false });
  assert.equal(old.monitors[0].contentRule, undefined);
  assert.equal(old.contentRuleVersion, 1);
  const legacy = config({ id: item.id });
  await assert.rejects(f.manager.request('upsert', { revision: old.revision, monitor: legacy }), /客户端/);
  const state = await f.manager.request('upsert', { revision: old.revision, monitor: { ...item, contentRule: null } });
  assert.equal(state.monitors[0].contentRule, undefined);
  assert.equal(state.monitors[0].sampleCount, 0);
});

test('100 short-interval jobs get a first turn under load before any job repeats', async t => {
  let clock = Date.now(); const releases = [], started = [];
  const f = await fixture(t, { now: () => clock, probe: async (target, signal) => {
    started.push(target.id);
    await new Promise(resolve => { releases.push(resolve); signal.addEventListener('abort', resolve, { once: true }); });
    return 'ok';
  } });
  for (let i = 0; i < 100; i++) await add(f.manager, { name: '任务' + i });
  await f.manager.tick();
  for (let i = 0; i < 33; i++) {
    await wait(() => releases.length === 3);
    clock += 11000;
    await f.manager.tick();
    assert.ok((await f.manager.request('get', { compact: true })).monitors.at(-1).delayed);
    for (const release of releases.splice(0)) release();
  }
  await wait(() => started.length >= 100);
  assert.equal(new Set(started.slice(0, 100)).size, 100);
});
