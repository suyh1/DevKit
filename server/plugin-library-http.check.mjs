import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { limits } from '../shared/plugin-catalog-v3.mjs';
import { pluginManifest, publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
import { closeListener, listen } from './http-listener.mjs';
import { archiveLimit } from './plugin-catalog.mjs';
import { createPluginLibraryServer, fetchLibraryIndex, fetchLibraryPackage } from './plugin-library-http.mjs';

const host = '127.0.0.1';
const indexPath = '/v3/index.json';
const pagePath = (snapshot, page) => '/v3/pages/' + snapshot + '/' + page + '.json';
const readIndex = (address, signal) => fetchLibraryIndex(address, signal, publicKey);
const packagePath = hash => '/v3/packages/' + hash;
const address = port => 'http://' + host + ':' + port;
const folder = 'C:/私有目录/插件库';
const filename = '子目录/内部名称.devkit-plugin';

function fixture(version = '1.1.0', metadata = {}) {
  const bytes = Buffer.from('signed package ' + version);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const [proof] = JSON.parse(signedCatalog({
    ...pluginManifest('sketch', version), ...metadata, sha256, size: bytes.length, filename: 'sketch-' + version + '.devkit-plugin',
  })).receipts;
  const index = { folder, receipts: [{ ...proof, source: folder }], packages: [{ sha256, filename }] };
  return { index, proof, sha256, bytes };
}

async function localServer(t, handler) {
  const receiver = http.createServer(handler);
  await listen(receiver, 0, host);
  t.after(() => closeListener(receiver));
  return receiver.address().port;
}

async function freePort() {
  const server = http.createServer();
  await listen(server, 0, host);
  const { port } = server.address();
  await closeListener(server);
  return port;
}

async function request(port, path, headers = {}, method = 'GET') {
  const response = await new Promise((resolve, reject) =>
    http.get({ host, port, path, headers, method, agent: false }, resolve).on('error', reject));
  let body = '';
  for await (const chunk of response) body += chunk;
  return { status: response.statusCode, headers: response.headers, body };
}

test('a sharing server accepts only verified individual receipts for the files in its snapshot', async t => {
  const {index, proof} = fixture();
  const library = createPluginLibraryServer({publicKey, getIndex: async () => index});
  t.after(() => library.stop());
  const port = await freePort();
  for (const bad of [
    { ...proof, schema: 2 },
    { ...proof, signature: proof.signature + 'extra' },
    { schema: 3, type: 'library', receipts: [proof] },
    { ...proof, plugins: [{ ...proof.plugins[0], name: 'forged' }] },
  ]) {
    index.receipts = [bad];
    await assert.rejects(library.start({host, port}), /无效/);
    assert.equal(library.status().running, false);
  }
  index.receipts = [proof];
  await library.start({host, port});
  assert.deepEqual((await readIndex(address(port))).inventory.receipts, [proof]);
});

test('library shares a read-only snapshot on one chosen interface and publishes changes only on refresh', async t => {
  const first = fixture(), next = fixture('1.1.1');
  let index = { folder, receipts: [], packages: [] };
  const reads = [], selected = [];
  const library = createPluginLibraryServer({
    publicKey,
    getIndex: async requested => { selected.push(requested); return index; },
    readPackage: async (root, item) => {
      reads.push({ root, ...item });
      return item.sha256 === first.sha256 ? first.bytes : next.bytes;
    },
  });
  t.after(() => library.stop());
  const initial = library.status();
  assert.equal(initial.running, false);
  assert.equal(initial.port, 48731);
  assert.deepEqual(initial.addresses, []);
  assert.ok(initial.hosts.some(item => item.address === host && item.name));
  const port = await freePort();
  for (const invalid of ['0.0.0.0', 'example.org', '8.8.8.8', '::1'])
    await assert.rejects(library.start({ host: invalid, port }), /本机/);
  for (const invalid of [0, 65536, 1.5, '48731'])
    await assert.rejects(library.start({ host, port: invalid }), /端口/);
  await assert.rejects(library.start({ host, port }), /未找到可共享/);
  index = first.index;
  index.receipts.push(next.proof);
  const running = await library.start({ host, port, folder });
  assert.equal(selected.at(-1), folder);
  assert.equal(running.running, true);
  assert.equal(running.folder, folder);
  assert.equal(running.count, 1);
  assert.deepEqual(running.addresses, [address(port)]);
  index.packages[0].filename = 'changed';
  index.receipts[0].signature = 'changed';
  const response = await request(port, indexPath);
  assert.equal(response.status, 200);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['cross-origin-resource-policy'], 'same-origin');
  assert.equal(response.headers['access-control-allow-origin'], undefined);
  const header = JSON.parse(response.body);
  assert.match(header.snapshot, /^[a-f0-9]{64}$/);
  assert.deepEqual(header, { schema: 3, type: 'library-index', snapshot: header.snapshot, count: 1, pages: 1 });
  const page = JSON.parse((await request(port, pagePath(header.snapshot, 0))).body);
  assert.deepEqual(page, { schema: 3, type: 'library-page', snapshot: header.snapshot, page: 0,
    receipts: [first.proof], hashes: [first.sha256] });
  const firstScan = await readIndex('localhost:' + port + '/');
  assert.equal(firstScan.address, address(port));
  assert.deepEqual(firstScan.inventory.receipts, [first.proof]);
  assert.deepEqual(firstScan.hashes, [first.sha256]);
  index = next.index;
  assert.deepEqual(await fetchLibraryPackage(address(port), first.sha256, first.bytes.length), first.bytes);
  assert.deepEqual(reads, [{ root: folder, filename, sha256: first.sha256 }]);
  const occupied = await localServer(t, (_req, res) => res.end());
  await assert.rejects(library.start({ host, port: occupied }), /占用/);
  assert.deepEqual((await readIndex(address(port))).hashes, [first.sha256]);
  assert.deepEqual((await library.refresh()).addresses, running.addresses);
  assert.equal(selected.at(-1), folder);
  assert.equal((await request(port, packagePath(first.sha256))).status, 404);
  assert.equal((await request(port, pagePath(header.snapshot, 0))).status, 404);
  await assert.rejects(fetchLibraryPackage(host + ':' + port, next.sha256, next.bytes.length, header.snapshot), /不可用/);
  assert.deepEqual(await fetchLibraryPackage(host + ':' + port, next.sha256, next.bytes.length), next.bytes);
  index = { folder, receipts: [], packages: [] };
  await assert.rejects(library.refresh(), /未找到可共享/);
  assert.equal((await library.stop()).running, false);
  assert.deepEqual(library.status().addresses, []);
  await assert.rejects(fetchLibraryIndex(address(port)), /无法连接/);
  await assert.rejects(library.refresh(), /尚未开启/);
});

test('V3 streams a library over 8 MiB in bounded UTF-8 pages without changing receipt order', async t => {
  const rows = Array.from({ length: 52 }, (_, n) => {
    const id = 'test-' + n;
    return {
      ...pluginManifest('sketch', '1.0.0', { id, description: '校验'.repeat(28_000) }),
      filename: id + '-1.0.0.devkit-plugin', size: 1, sha256: createHash('sha256').update(id).digest('hex'),
    };
  });
  const signed = signedCatalog(...rows);
  assert.ok(Buffer.byteLength(signed) > 8 * 1024 * 1024);
  const { receipts } = JSON.parse(signed);
  const packages = rows.map(({ sha256 }) => ({ sha256, filename }));
  const library = createPluginLibraryServer({ publicKey, getIndex: async () => ({ folder, packages, receipts }) });
  t.after(() => library.stop());
  const port = await freePort();
  await library.start({ host, port });
  const header = JSON.parse((await request(port, indexPath)).body);
  assert.equal(header.pages, rows.length);
  assert.equal(header.count, rows.length);
  const first = await request(port, pagePath(header.snapshot, 0));
  assert.ok(Number(first.headers['content-length']) <= limits.page);
  assert.equal(JSON.parse(first.body).receipts.length, 1);
  const { hashes, inventory } = await readIndex(address(port));
  assert.deepEqual(hashes, rows.map(item => item.sha256));
  assert.deepEqual(inventory.receipts, receipts);
});

test('invalid page sequences, stale snapshots, excess counts and unrelated receipts never return a partial index', async t => {
  const a = fixture(), b = fixture('1.2.0');
  const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const id = digest([a, b].map(row => digest([[row.proof], [row.sha256]])));
  const head = { schema: 3, type: 'library-index', snapshot: id, count: 2, pages: 2 };
  const [first, second] = [a,b].map((row, page) => ({
    schema: 3, type: 'library-page', snapshot: id, page, receipts: [row.proof], hashes: [row.sha256],
  }));
  let pages;
  const port = await localServer(t, (req, res) => {
    const key = [indexPath, pagePath(id, 0), pagePath(id, 1)].indexOf(req.url);
    const body = pages[key];
    if (!body) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  });
  for (const invalid of [
    [{ ...head, count: limits.count + 1 }],
    [{ ...head, count: limits.count, pages: limits.objects + 1 }],
    [{ ...head, count: 1 }],
    [{ ...head, pages: 0 }],
    [head, first],
    [head, second, first],
    [head, first, { ...second, snapshot: '0'.repeat(64) }],
    [head, first, { ...second, hashes: [a.sha256] }],
    [head, first, { ...second, receipts: [a.proof] }],
    [head, first, { ...second, payload: 'x'.repeat(limits.page) }],
    // Correct wire digest and signatures, but two versions of one logical
    // plugin cannot both enter a single published library.
    [head, first, second],
  ]) {
    pages = invalid;
    await assert.rejects(readIndex(address(port)), /清单无效|格式无效|大小限制/);
  }
});

test('invalid hosts, foreign origins and raw path variants cannot select files or surface local errors', async t => {
  const { index, sha256 } = fixture();
  let calls = 0;
  const library = createPluginLibraryServer({
    publicKey,
    getIndex: async () => index,
    readPackage: async () => {
      if (++calls === 1) throw new Error('EACCES: ' + folder + '/' + filename);
      return Buffer.from('unexpected local content');
    },
  });
  t.after(() => library.stop());
  const port = await freePort();
  await library.start({ host, port });
  for (const headers of [
    { Host: 'example.invalid:' + port }, { Host: host + ':123' }, { Origin: 'null' },
    { Origin: 'https://example.invalid' }, { Referer: 'https://example.invalid/' }, { 'Sec-Fetch-Site': 'cross-site' },
    { Authorization: 'Bearer example' }, { Cookie: 'otherSession=test' },
  ]) assert.equal((await request(port, packagePath(sha256), headers)).status, 403);
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS', 'HEAD'])
    assert.equal((await request(port, packagePath(sha256), {}, method)).status, 405);
  for (const path of ['/', '/v1/index.json', '/plugin-catalog-v3.json', '/v3/packages/../index.json', '/v3/packages/%2e%2e/index.json',
    packagePath(sha256) + '?path=other', packagePath('0'.repeat(64)), 'http://example.invalid' + indexPath])
    assert.equal((await request(port, path)).status, 404, path);
  assert.equal(calls, 0);
  for (let i = 0; i < 2; i++) {
    const { status, body } = await request(port, packagePath(sha256));
    assert.equal(status, 409);
    assert.doesNotMatch(body, /私有目录|内部名称|EACCES|unexpected local/);
  }
});

test('library client uses a fixed origin, refuses redirects and rejects oversized or mismatched data', async t => {
  const { sha256, bytes, proof } = fixture();
  const paths = [];
  let reply;
  const port = await localServer(t, (req, res) => {
    paths.push(req.url);
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    reply(res);
  });
  const base = address(port), download = () => fetchLibraryPackage(base, sha256, bytes.length);
  for (const value of [
    'http://127.0.0.1', 'https://localhost:' + port, 'localhost:0', '127.1:' + port, '0x7f000001:' + port,
    '127.0.0.1:65536', base + '/subdir', base + '?target=other', base + '#x', 'http://user:pass@localhost:' + port,
    'http://example.invalid:80', '8.8.8.8:80', '169.254.169.254:80', '0.0.0.0:80', '[::1]:80',
  ]) await assert.rejects(fetchLibraryIndex(value), /局域网 IPv4/);
  for (const size of [0, -1, 1.5, archiveLimit + 1])
    await assert.rejects(fetchLibraryPackage(base, sha256, size), /校验信息/);
  await assert.rejects(fetchLibraryPackage(base, '../' + sha256, bytes.length), /校验信息/);
  assert.deepEqual(paths, []);
  reply = res => res.writeHead(302, { Location: base + '/other' }).end();
  await assert.rejects(fetchLibraryIndex(base), /重定向/);
  await assert.rejects(download(), /重定向/);
  assert.deepEqual(paths, [indexPath, packagePath(sha256)]);
  reply = res => res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': 9 * 1024 * 1024 }).end();
  await assert.rejects(fetchLibraryIndex(base), /大小限制/);
  for (const body of ['not JSON', JSON.stringify(proof)]) {
    reply = res => res.writeHead(200, { 'Content-Type': 'application/json' }).end(body);
    await assert.rejects(fetchLibraryIndex(base), /清单无效/);
  }
  reply = res => {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    res.write(bytes);
    res.end('extra');
  };
  await assert.rejects(download(), /大小限制/);
  reply = res => res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(Buffer.alloc(bytes.length));
  await assert.rejects(download(), /校验失败/);
});

test('a refreshed snapshot invalidates pending reads and bounds simultaneous transfers on both sides', async t => {
  const { index, sha256, bytes } = fixture();
  const gate = Promise.withResolvers();
  let started = 0;
  const library = createPluginLibraryServer({
    publicKey,
    getIndex: async () => index,
    readPackage: async () => { started++; await gate.promise; return bytes; },
  });
  t.after(async () => { gate.resolve(); await library.stop(); });
  const port = await freePort();
  await library.start({ host, port });
  const download = () => fetchLibraryPackage(address(port), sha256, bytes.length);
  const downloads = Promise.allSettled(Array.from({ length: 4 }, download));
  await t.waitFor(() => assert.equal(started, 4));
  await assert.rejects(download(), /其他下载/);
  assert.equal((await request(port, packagePath(sha256))).status, 503);
  assert.equal(started, 4);
  await library.refresh();
  gate.resolve();
  assert.ok((await downloads).every(result => result.status === 'rejected' && /不可用/.test(result.reason.message)));
  assert.deepEqual(await download(), bytes);
});
