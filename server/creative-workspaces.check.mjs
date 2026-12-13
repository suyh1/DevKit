import integrationCatalog from '../scripts/integration-catalog.cjs';
import { fixture as serviceFixture, serviceTest, createOpsHub } from '../scripts/service-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { gzipSync, deflateSync, brotliCompressSync, zstdCompressSync } from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
const { createTrafficProxy } = await serviceFixture('traffic-proxy');
const { createIncidentBlackbox } = await serviceFixture('incident-blackbox');
const { createProtocolLab, decodeFrameWithSpec } = await serviceFixture('protocol-lab');
const { createFleetRadar } = await serviceFixture('fleet-radar');

const { createKnowledgeBase } = await serviceFixture('documents');
import { createOfficialPluginStore } from './official-plugins.mjs';
import { mockFixture } from '../scripts/service-fixture.mjs';

serviceTest('W01 traffic-proxy forwards live HTTP, injects chaos status & JSON patch, and exports HAR', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devkit-proxy-'));
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, path: req.url, price: 100 }));
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upPort = upstream.address().port;
  const plugins = process.env.DEVKIT_TEST_PLUGINS === '1'
    ? createOfficialPluginStore({directory: path.join(dir, 'plugins'), catalogFile: integrationCatalog})
    : undefined;
  const collab = await mockFixture(dir, plugins);
  const mgr = await createTrafficProxy(dir, { collab: () => collab });
  try {
    await mgr.request('save-config', { listenHost: '127.0.0.1', port: 0, targetOrigin: `http://127.0.0.1:${upPort}` });
    const started = await mgr.request('start');
    assert.equal(started.running, true);
    const proxyUrl = `http://127.0.0.1:${started.port}`;

    // 1. Clean pass-through
    const r1 = await fetch(`${proxyUrl}/api/orders`);
    const b1 = await r1.json();
    assert.equal(r1.status, 200);
    assert.equal(b1.price, 100);

    // 2. Chaos JSON patch rule
    await mgr.request('upsert-rule', {
      name: '改写价格', enabled: true, pathPattern: '/api/orders', methods: ['GET'], rate: 100,
      kind: 'patch-json', jsonPatch: '{"price":999,"injected":true}',
    });
    const r2 = await fetch(`${proxyUrl}/api/orders`);
    const b2 = await r2.json();
    assert.equal(b2.price, 999);
    assert.equal(b2.injected, true);

    // 3. Chaos 503 status fault
    await mgr.request('upsert-rule', {
      name: '模拟限流', enabled: true, pathPattern: '/api/pay', methods: ['POST'], rate: 100,
      kind: 'status', statusCode: 429, responseBody: '{"error":"rate-limited"}',
    });
    const r3 = await fetch(`${proxyUrl}/api/pay`, { method: 'POST', body: '{}' });
    assert.equal(r3.status, 429);

    // 4. Captures & HAR export & permission check
    const state = await mgr.request('get');
    assert.equal(state.captures.length, 3);
    const capture = state.captures.find(item => item.method === 'GET' && item.status === 200);
    await assert.rejects(mgr.request('save-to-mock', { id: capture.id }), /Mock 数据与接口/);
    if (plugins) {
      const { testPackage } = await import('../scripts/test-plugins.mjs');
      await plugins.importFile(await testPackage('mock-data'));
      const saved = await mgr.request('save-to-mock', { id: capture.id });
      const rule = await collab.request('mock', 'read', { id: saved.id });
      assert.equal(rule.path, '/api/orders');
      assert.equal(rule.scenarios[0].format, 'json');
      assert.equal(JSON.parse(rule.scenarios[0].body).ok, true);
    }
    const har = await mgr.request('export-har');
    const parsedHar = JSON.parse(har.text);
    assert.equal(parsedHar.log.entries.length, 3);
    await assert.rejects(() => mgr.request('stop', {}, { edit: false, control: false }), /启停控制权限/);
  } finally {
    await mgr.close();
    await collab.close();
    await new Promise((r) => upstream.close(() => r()));
    await rm(dir, { recursive: true, force: true });
  }
});


serviceTest('proxy sends SSE frames before the upstream closes', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'devkit-proxy-sse-'));
  const upstream = http.createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write('data: first\n\n');
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const manager = await createTrafficProxy(directory);
  try {
    const state = await manager.request('save-config', { listenHost: '127.0.0.1', targetOrigin: 'http://127.0.0.1:' + upstream.address().port, port: 0 });
    const result = await manager.request('start', { proxyId: state.proxyId });
    const response = await fetch('http://127.0.0.1:' + result.port + '/events', { signal: AbortSignal.timeout(3500) });
    const reader = response.body.getReader();
    const { value, done } = await reader.read();
    assert.equal(done, false);
    assert.match(new TextDecoder().decode(value), /data: first/);
    await reader.cancel();
  } finally {
    await manager.close();
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

serviceTest('multiple HTTP proxies migrate legacy settings and isolate live traffic, rules and lifecycle', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devkit-proxies-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const upstream = http.createServer((req, res) => res.end(req.url));
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => upstream.close(resolve)));
  const config = { listenHost: '127.0.0.1', targetOrigin: 'http://127.0.0.1:' + upstream.address().port, port: 0, stripPrefix: '' };
  const rule = { id: 'legacy', name: '维护', kind: 'status', enabled: true, pathPattern: '/orders', statusCode: 503 };
  await mkdir(path.join(dir, 'traffic-proxy'));
  await writeFile(path.join(dir, 'traffic-proxy', 'state.json'), JSON.stringify({ config, rules: [rule] }));
  const mgr = await createTrafficProxy(dir);
  t.after(() => mgr.close());
  const original = await mgr.request('start');
  assert.deepEqual(original.config, config);
  assert.deepEqual(original.rules, [rule]);
  const draft = { ...config, name: '第二个代理' };
  const editOnly = { edit: true, control: false };
  await assert.rejects(mgr.request('create-proxy', draft, { edit: false }), { status: 403 });
  const { proxyId } = await mgr.request('create-proxy', { ...draft, port: original.port });
  await assert.rejects(mgr.request('start', { proxyId }), { status: 409 });
  assert.equal((await mgr.request('get')).running, true);
  await Promise.all([
    mgr.request('save-config', { ...draft, proxyId, stripPrefix: '/test' }),
    mgr.request('save-config', { ...config, proxyId: original.proxyId, name: '订单' }),
  ]);
  const second = await mgr.request('start', { proxyId });
  assert.notEqual(second.port, original.port);
  const [failed, forwarded] = await Promise.all([
    fetch(original.addresses[0] + '/orders'), fetch(second.addresses[0] + '/test/orders'),
  ]);
  assert.equal(failed.status, 503);
  assert.equal(await forwarded.text(), '/orders');
  assert.deepEqual((await mgr.request('get', { proxyId })).rules, []);
  const har = await mgr.request('export-har', { proxyId });
  assert.deepEqual(JSON.parse(har.text).log.entries.map(e => e.response.status), [200]);
  const originalCapture = (await mgr.request('get')).captures[0];
  await assert.rejects(mgr.request('save-to-mock', { proxyId, id: originalCapture.id }), { status: 404 });
  assert.equal((await mgr.request('clear', { proxyId })).captures.length, 0);
  assert.equal((await mgr.request('get')).captures[0].id, originalCapture.id);
  await mgr.request('stop', { proxyId });
  assert.equal((await fetch(original.addresses[0] + '/orders')).status, 503);
  const restored = await createTrafficProxy(dir);
  t.after(() => restored.close());
  const state = await restored.request('get');
  assert.deepEqual(state.proxies.map(p => [p.name, p.running]), [['订单', false], [draft.name, false]]);
  assert.deepEqual(state.rules, [rule]);
  assert.equal((await restored.request('get', { proxyId })).config.stripPrefix, '/test');
  await assert.rejects(mgr.request('remove-proxy', { proxyId: original.proxyId }, editOnly), { status: 403 });
  await mgr.request('start', { proxyId });
  const remaining = await mgr.request('remove-proxy', { proxyId: original.proxyId });
  assert.equal(remaining.proxyId, proxyId);
  assert.equal(remaining.running, true);
  await assert.rejects(mgr.request('clear', { proxyId: original.proxyId }), { status: 404 });
  assert.equal((await mgr.request('remove-proxy', { proxyId })).proxies.length, 0);
  assert.equal((await mgr.request('create-proxy', draft)).proxies.length, 1);
});

serviceTest('traffic previews decode compressed and legacy text without changing forwarded bytes', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devkit-traffic-body-'));
  const mgr = await createTrafficProxy(dir);
  const json = '{"name":"中文"}';
  const gbk = Buffer.from('7b226e616d65223a22d6d0cec4227d', 'hex');
  const limit = 64 * 1024;
  const large = 'a'.repeat(limit - 1) + '中文';
  const upstream = http.createServer(async (req, res) => {
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    const raw = Buffer.concat(parts);
    res.writeHead(200, {
      'content-type': req.headers['content-type'],
      ...(req.headers['content-encoding'] ? { 'content-encoding': req.headers['content-encoding'] } : {}),
    });
    res.end(raw);
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await mgr.close();
    await new Promise(resolve => upstream.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  await mgr.request('save-config', { port: 0, targetOrigin: 'http://127.0.0.1:' + upstream.address().port });
  const { port } = await mgr.request('start');

  async function echo(raw, mime, encoding) {
    const headers = { 'content-type': mime, 'content-length': raw.length };
    if (encoding) headers['content-encoding'] = encoding;
    const response = await new Promise((resolve, reject) => {
      const request = http.request({ hostname: '127.0.0.1', port, path: '/echo', method: 'POST', headers }, resolve);
      request.on('error', reject);
      request.end(raw);
    });
    const chunks = [];
    for await (const chunk of response) chunks.push(chunk);
    assert.deepEqual(Buffer.concat(chunks), raw);
    assert.equal(response.headers['content-encoding'], encoding);
    const [entry] = (await mgr.request('get')).captures;
    assert.equal(entry.reqBytes, raw.length);
    assert.equal(entry.resBytes, raw.length);
    return entry;
  }

  for (const [encoding, encode] of [['gzip', gzipSync], ['deflate', deflateSync], ['br', brotliCompressSync], ['zstd', zstdCompressSync]]) {
    const encoded = encode(gbk);
    const entry = await echo(encoded, 'application/json; charset="GBK"', encoding);
    assert.equal(entry.reqBody, json);
    assert.equal(entry.resBody, json);
    assert.equal(entry.reqBodyBase64, encoded.toString('base64'));
  }
  assert.equal((await echo(gbk, 'application/json')).resBody, json);
  for (const encoding of [undefined, 'gzip']) {
    const raw = Buffer.from(large);
    const entry = await echo(encoding ? gzipSync(raw) : raw, 'text/plain', encoding);
    assert.equal(entry.reqBody, 'a'.repeat(limit - 1));
    assert.equal(entry.resBody, entry.reqBody);
    assert.match(entry.resBodyNote, /64 KiB/);
    assert.equal(entry.reqBodyIncomplete, !encoding);
    await assert.rejects(() => mgr.request('save-to-mock', { id: entry.id }), /完整的文本/);
  }
  for (const [mime, encoding] of [['image/png', undefined], ['text/plain', 'bad-encoding'], ['text/plain', 'gzip'], ['text/plain; charset=utf-8', undefined]]) {
    const entry = await echo(Buffer.from([0xff, 0x80, 0]), mime, encoding);
    assert.equal(entry.resBody, '');
    assert.ok(entry.resBodyNote);
  }
});

serviceTest('shared traffic marks preserve request details after rotation, clear and stop', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devkit-traffic-marks-'));
  const mgr = await createTrafficProxy(dir);
  const upstream = http.createServer((req, res) => {
    res.setHeader('x-request-id', 'upstream-order');
    res.end('order result');
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await mgr.close();
    await new Promise(resolve => upstream.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  const config = { port: 0, targetOrigin: 'http://127.0.0.1:' + upstream.address().port };
  await mgr.request('save-config', config);
  const { proxyId, addresses: [address] } = await mgr.request('start');
  const viewer = { edit: false, control: false };
  const editor = { edit: true, control: false };
  const list = { proxyId, view: 'list' };
  const response = await fetch(address + '/orders?order=42', {
    method: 'POST', body: 'order input', headers: { 'x-request-id': 'frontend-order' },
  });
  await response.text();
  const { captures: [row] } = await mgr.request('get', list, viewer);
  const capture = { ...list, id: row.id };
  assert.equal(row.path, '/orders?order=42');
  assert.deepEqual(row.traceIds, ['frontend-order', 'upstream-order']);
  assert.equal(Object.hasOwn(row, 'reqBody'), false);
  assert.equal(Object.hasOwn(row, 'resHeaders'), false);
  await assert.rejects(mgr.request('mark-capture', capture, viewer), { status: 403 });
  await Promise.all([
    mgr.request('mark-capture', capture, editor, '前端'),
    mgr.request('mark-capture', capture, editor, '后端'),
  ]);
  const marked = await mgr.request('get', list, viewer);
  assert.equal(marked.markedCaptures.length, 1);
  assert.equal(marked.captures[0].mark.by, '前端');

  for (let i = 0; i < 200; i += 20) {
    await Promise.all(Array.from({ length: 20 }, async (_, batchIndex) => {
      const reply = await fetch(`${address}/other/${i + batchIndex}`);
      await reply.text();
    }));
  }
  const rotated = await mgr.request('get', list, viewer);
  assert.equal(rotated.captures.length, 200);
  assert.ok(rotated.captures.every(item => item.id !== row.id));
  assert.equal(rotated.markedCaptures[0].id, row.id);

  await mgr.request('clear', list);
  await mgr.request('stop', list);
  const remaining = await mgr.request('get', list, viewer);
  assert.equal(remaining.captures.length, 0);
  assert.equal(remaining.markedCaptures[0].id, row.id);
  const detail = await mgr.request('capture-detail', capture, viewer);
  assert.equal(detail.reqBody, 'order input');
  assert.equal(detail.resBody, 'order result');
  assert.equal((await mgr.request('export-har', capture, viewer)).count, 1);
  assert.equal((await mgr.request('export-har', list, viewer)).count, 0);
  const second = await mgr.request('create-proxy', { ...config, name: '另一组联调' });
  assert.deepEqual(second.markedCaptures, []);
  await assert.rejects(mgr.request('capture-detail', { ...capture, proxyId: second.proxyId }, viewer), { status: 404 });
  await assert.rejects(mgr.request('unmark-capture', capture, viewer), { status: 403 });
  await mgr.request('unmark-capture', capture, editor);
  assert.deepEqual((await mgr.request('get', list, viewer)).markedCaptures, []);
  await assert.rejects(mgr.request('capture-detail', capture, viewer), { status: 404 });
});

serviceTest('W02 incident-blackbox captures redacted multi-module snapshot, aligns timeline, and exports Markdown', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devkit-blackbox-'));
  try {
    const hostsPath = path.join(dir, 'hosts');
    await writeFile(hostsPath, '127.0.0.1 localhost\n');
    const opsHub = await createOpsHub(dir, { hostsPath });
    await opsHub.request('env-vault', 'upsert', {
      name: '生产配置', env: 'prod', project: 'Order',
      entries: [{ key: 'API_KEY', value: 'ULTRA_SECRET_XYZ', secret: true }],
    });
    const kb = await createKnowledgeBase(dir);
    const mgr = await createIncidentBlackbox(dir, { opsHub: () => opsHub, knowledge: () => kb });
    const captured = await mgr.request('capture', { title: '支付超时排查', severity: 'P1', project: 'Order' }, { edit: true, capture: true }, '测试员');
    assert.equal(captured.items.length, 1);
    const snapId = captured.snapshot.id;
    // Secrets must NEVER appear in blackbox snapshot
    assert.equal(JSON.stringify(captured.snapshot).includes('ULTRA_SECRET_XYZ'), false);
    assert.equal(captured.snapshot.sections.envSets[0].keys[0].key, 'API_KEY');

    // Annotate + adjust clock offset + export Markdown
    await mgr.request('annotate', { id: snapId, tag: '根因', text: '连接池耗尽导致上游 502' }, { edit: true, capture: true }, '测试员');
    const updated = await mgr.request('update-meta', { id: snapId, rootCause: '连接池过小', clockOffsets: { 运维审计: 5000 } });
    assert.equal(updated.snapshot.rootCause, '连接池过小');
    const md = await mgr.request('export-markdown', { id: snapId });
    assert.match(md.text, /故障复盘报告 · 支付超时排查/);
    assert.match(md.text, /连接池耗尽导致上游 502/);
    const optional = createOfficialPluginStore({directory:path.join(dir,'extensions'),catalogFile:integrationCatalog});
    const linked = await createIncidentBlackbox(dir, {knowledge:()=>kb, plugins:optional});
    await assert.rejects(() => linked.request('save-to-knowledge', {id:snapId}), /启用.*导出 Markdown/);
    if (process.env.DEVKIT_TEST_PLUGINS === '1') {
      const { testPackage } = await import('../scripts/test-plugins.mjs');
      await optional.importFile(await testPackage('documents'));
    }
    const writer = optional.has('documents') ? linked : mgr;
    const published = await writer.request('save-to-knowledge', { id: snapId });
    await linked.close();
    const page = (await kb.request('library')).pages.find(page => page.id === published.documentId);
    assert.equal(page.folder, '故障复盘');
    assert.equal(page.body, md.text);
    await assert.rejects(() => mgr.request('capture', {}, { edit: false, capture: false }), /采集权限/);
    await mgr.close();
    await opsHub.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

serviceTest('W03 protocol-lab exchanges TCP frames with auto-reply mock and decodes binary Modbus spec', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devkit-proto-'));
  const mgr = await createProtocolLab(dir);
  try {
    // Verify binary frame decoder with Modbus RTU frame (01 03 00 00 00 02 C4 0B)
    const modbusFields = decodeFrameWithSpec(Buffer.from('010300000002C40B', 'hex'), [
      { name: 'slave', type: 'u8' },
      { name: 'func', type: 'u8' },
      { name: 'addr', type: 'u16be' },
      { name: 'qty', type: 'u16be' },
      { name: 'crc16', type: 'crc16-modbus' },
    ]);
    assert.equal(modbusFields[0].value, '1');
    assert.match(modbusFields[4].value, /OK/);

    // Launch live TCP Mock Server with auto-reply rule
    const srvRes = await mgr.request('save-profile', {
      name: 'TCP 模拟设备', protocol: 'tcp-server', host: '127.0.0.1', port: 0,
      autoReplies: [{ enabled: true, matchMode: 'text', match: 'PING', replyMode: 'text', reply: 'PONG-OK', delayMs: 10 }],
    });
    const srvId = srvRes.profiles[0].id;
    const srvConn = await mgr.request('connect', { id: srvId });
    const boundPort = srvConn.profiles.find((p) => p.id === srvId).port;
    assert.ok(boundPort > 0);

    // Connect TCP Client and send PING -> should receive PONG-OK automatically
    const cliRes = await mgr.request('save-profile', {
      name: 'TCP 客户端', protocol: 'tcp-client', host: '127.0.0.1', port: boundPort,
    });
    const cliId = cliRes.profiles.find((p) => p.protocol === 'tcp-client').id;
    await mgr.request('connect', { id: cliId });
    await mgr.request('send', { id: cliId, mode: 'text', data: 'PING' });
    await new Promise((r) => setTimeout(r, 120));
    const cliFrames = await mgr.request('frames', { id: cliId });
    assert.ok(cliFrames.frames.some((f) => f.dir === 'rx' && f.text.includes('PONG-OK')));
    await assert.rejects(() => mgr.request('connect', { id: cliId }, { edit: true, connect: false }), /连接权限/);
  } finally {
    await mgr.close();
    await rm(dir, { recursive: true, force: true });
  }
});

serviceTest('W04 fleet-radar scans local baseline, compares imported offline host, and flags drift', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devkit-fleet-'));
  try {
    const watchDir = path.join(dir, 'watch');
    await writeFile(path.join(dir, 'dummy.txt'), 'hello');
    const mgr = await createFleetRadar(dir);
    const baselineExport = await mgr.request('export-baseline');
    const localBaseline = JSON.parse(baselineExport.text);
    assert.equal(localBaseline.reachable, true);
    assert.ok(localBaseline.metrics.node.startsWith('v'));

    // Offline capture time does not measure the remote clock's offset.
    const fakeRemote = {
      name: '麒麟 ARM64 现场机',
      address: '10.10.0.88',
      collectedAtMs: Date.now() - 25_000,
      metrics: { ...localBaseline.metrics, arch: 'arm64-custom', node: 'v18.19.0', ulimitNofile: '1024' },
      envHashes: { NODE_ENV: 'MISSING' },
      files: {},
    };
    const scanRes = await mgr.request('scan', { id: 'default-local', externalBaseline: fakeRemote });
    assert.equal(scanRes.scan.hosts.length, 2);
    assert.ok(scanRes.scan.matrix.driftCount >= 2);
    const clockRow = scanRes.scan.matrix.rows.find((r) => r.key === 'clockSkew');
    assert.equal(clockRow.values[scanRes.scan.hosts[1].id], '未测量');
    const report = await mgr.request('export-report', { id: scanRes.scan.id });
    assert.match(report.text, /多机环境漂移巡检报告/);
    assert.match(report.text, /麒麟 ARM64 现场机/);
    void watchDir;
    await mgr.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
