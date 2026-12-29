import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pluginManifest } from '../scripts/plugin-fixture.mjs';
import { buildSnapshot, catalogUrl, limits, objectUrl, snapshotFiles, snapshotRefs } from '../shared/plugin-catalog-v3.mjs';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { pluginBase, supportedPluginFor } from './plugin-catalog.mjs';

// Only the transport is simulated. Every check goes through the real store,
// signature verification, platform selection, disk cache and sequence checks.
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const platforms = ['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-arm64'];
const encode = value => Buffer.from(JSON.stringify(value));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const signed = body => ({ ...body, signature: sign(null, encode(body), privateKey).toString('base64') });
const description = '示例'.repeat(300);

function record(index, version = '1.0.0') {
  const id = 'capacity-' + String(index).padStart(5, '0');
  const driver = typeof index === 'string';
  const manifest = driver ? pluginManifest('socket-driver-' + index, version) :
    pluginManifest('echo', version, { id, name: id, nameEn: id, tools: [id], contributes: { tools: [id] } });
  const filename = manifest.id + '-' + version + '.devkit-plugin';
  return { ...manifest, description, filename, url: pluginBase + filename, size: 42, sha256: digest(filename) };
}

// Compare independently expected package digests with the versions actually
// returned. Display ordering can differ from the order of authenticated pages.
function inventoryDigest(rows) {
  return digest(rows.map(p => p.id + '/' + p.version + '/' + p.sha256).sort().join('\n'));
}

function verifyPlatforms(snapshot, rows) {
  const pages = Object.values(snapshot.objects).filter(node => node.type === 'page');
  const packages = pages.flatMap(page => page.receipts.flatMap(receipt => receipt.plugins));
  assert.equal(packages.length, rows.length);
  assert.equal(inventoryDigest(packages), inventoryDigest(rows));
  return Object.fromEntries(platforms.map(platform => {
    const actual = packages.filter(item => supportedPluginFor(item, platform));
    const expected = rows.filter(item => ['all', platform].includes(item.platforms[0]));
    assert.equal(actual.length, expected.length);
    assert.equal(inventoryDigest(actual), inventoryDigest(expected), platform);
    return [platform, actual.length];
  }));
}

async function probe(t) {
  const directory = await mkdtemp(join(tmpdir(), 'devkit-catalog-capacity-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const cache = () => readFile(join(directory, 'catalog-v3.json'));
  const requests = [];
  let files;
  const open = () => createOfficialPluginStore({ directory, publicKey, fetchPackage: async url => {
    const bytes = files.get(url);
    assert.ok(bytes, 'unexpected request ' + url);
    requests.push(url);
    return new Response(bytes);
  } });
  async function check(store, source, expected, rows, failure) {
    files = source;
    requests.length = 0;
    let result;
    const start = performance.now();
    if (failure) await assert.rejects(store.check(), failure);
    else result = await store.check();
    const ms = Math.round(performance.now() - start);
    if (!failure) {
      const visible = rows.filter(p => ['all', process.platform + '-' + process.arch].includes(p.platforms[0]));
      assert.equal(result.length, visible.length);
      assert.ok(result.every(p => p.online && p.status === 'available'));
      assert.equal(inventoryDigest(result), inventoryDigest(visible));
    }
    assert.equal(requests[0], catalogUrl);
    assert.deepEqual(requests.toSorted(), expected.toSorted());
    return { requests: requests.length, bytes: requests.reduce((n, url) => n + source.get(url).length, 0), ms };
  }
  return { open, cache, check };
}

for (const count of [1, 100, 1000, 10000]) {
  test('V3 store capacity, physical package count ' + count, async t => {
    const { open, cache, check } = await probe(t);
    // A platform variant occupies one physical slot. Keep the first package
    // universal so the same single-package update is visible on every target.
    const rows = Array.from({ length: count }, (_, i) => record(i));
    if (count >= 5) rows.splice(-4, 4, ...platforms.map(p => record(p)));
    const first = buildSnapshot(rows, privateKey);
    const files = snapshotFiles(first);
    const store = open();
    const cold = await check(store, files, [...files.keys()], rows);
    const saved = await cache();
    const persisted = JSON.parse(saved);
    assert.deepEqual(persisted.head, first.head);
    const refs = snapshotRefs(persisted); // Recheck every stored object's size and SHA-256.
    assert.equal(cold.bytes, files.get(catalogUrl).length + refs.reduce((n, ref) => n + ref.size, 0));
    const visible = verifyPlatforms(persisted, rows);
    for (const platform of platforms) assert.equal(visible[platform], count === 1 ? 1 : count - 3);
    const hot = await check(store, files, [catalogUrl], rows);
    const reopened = open();
    const restart = await check(reopened, files, [catalogUrl], rows);
    assert.equal(digest(await cache()), digest(saved));

    const updated = [record(0, '1.0.1'), ...rows.slice(1)];
    const next = buildSnapshot(updated, privateKey, 2, first);
    const changed = snapshotFiles(next);
    const deltaUrls = [...changed.keys()].filter(url => url === catalogUrl || !files.has(url));
    const changedPages = deltaUrls.filter(url => JSON.parse(changed.get(url)).type === 'page');
    assert.equal(changedPages.length, 1);
    assert.ok(deltaUrls.length <= limits.depth + 2);
    const corrupt = new Map(changed);
    corrupt.set(changedPages[0], Buffer.alloc(changed.get(changedPages[0]).length));
    await check(reopened, corrupt, deltaUrls, updated, /分片/);
    assert.equal(digest(await cache()), digest(saved));
    const delta = await check(reopened, changed, deltaUrls, updated);
    const accepted = await cache();
    const latest = JSON.parse(accepted);
    assert.deepEqual(latest.head, next.head);
    snapshotRefs(latest);
    assert.deepEqual(verifyPlatforms(latest, updated), visible);
    const { catalogSummary } = reopened.snapshot({ summary: true });
    assert.equal(catalogSummary.count, count);
    assert.equal(catalogSummary.bytes, updated.reduce((n, p) => n + p.size, 0));
    await check(reopened, files, [catalogUrl], rows, /过期/);
    assert.equal(digest(await cache()), digest(accepted));
    const pages = refs.filter(ref => ref.type === 'page');
    const indexes = refs.filter(ref => ref.type === 'index');
    const receipts = pages.flatMap(ref => persisted.objects[ref.sha256].receipts);
    const largest = {
      receipt: Math.max(...receipts.map(item => encode(item).length)),
      page: Math.max(...pages.map(ref => ref.size)),
      index: Math.max(0, ...indexes.map(ref => ref.size)),
    };
    t.diagnostic('capacity ' + JSON.stringify({
      count, visible, headBytes: files.get(catalogUrl).length, snapshotBytes: saved.length,
      pages: pages.length, indexes: indexes.length, receipts: receipts.length, objects: refs.length, largest,
      cold, hot, restart, delta, reusedObjects: changed.size - delta.requests,
      inventorySha256: inventoryDigest(updated), rootSha256: latest.head.root.sha256,
    }));
  });
}

// The publisher refuses invalid input before signing. Exercise the receiver
// independently with locally signed fixtures that exceed one budget at a time.
test('10,001 packages fail before the first object and preserve the last good cache', async t => {
  const rows = Array.from({ length: 10001 }, (_, i) => record(i));
  assert.throws(() => buildSnapshot(rows, privateKey), /目录格式无效/);
  const { open, cache, check } = await probe(t);
  const store = open(), previous = buildSnapshot([rows[0]], privateKey);
  const files = snapshotFiles(previous);
  await check(store, files, [...files.keys()], [rows[0]]);
  const saved = digest(await cache());
  const root = { ...previous.head.root, count: rows.length };
  const head = signed({ schema: 3, type: 'head', sequence: 2, root, count: rows.length });
  const failure = await check(store, new Map([[catalogUrl, encode(head)]]), [catalogUrl], [], /分片引用无效|目录格式无效/);
  assert.equal(digest(await cache()), saved);
  t.diagnostic('capacity ' + JSON.stringify({ count: rows.length, limit: limits.count, rejected: failure }));
});

test('a four-platform logical group fits the receipt budget exactly and fails one byte above', async t => {
  const { open, cache, check } = await probe(t);
  const rows = platforms.map(p => record(p));
  const receipt = () => signed({ schema: 3, type: 'receipt', plugins: rows });
  rows[0].description += 'x'.repeat(limits.receipt - encode(receipt()).length);
  assert.equal(encode(receipt()).length, limits.receipt);
  const good = buildSnapshot(rows, privateKey);
  const files = snapshotFiles(good);
  const store = open();
  const accepted = await check(store, files, [...files.keys()], rows);
  const saved = digest(await cache());
  const visible = verifyPlatforms(JSON.parse(await cache()), rows);
  rows[0].description += 'x';
  assert.throws(() => buildSnapshot(rows, privateKey), /超出大小限制/);
  const oversized = receipt();
  const page = encode({ schema: 3, type: 'page', receipts: [oversized] });
  assert.ok(page.length < limits.page);
  const root = { type: 'page', release: 'catalog-v3-2-0', size: page.length, sha256: digest(page), count: rows.length };
  const head = signed({ schema: 3, type: 'head', sequence: 2, root, count: rows.length });
  const bad = new Map([[catalogUrl, encode(head)], [objectUrl(root), page]]);
  const rejected = await check(store, bad, [...bad.keys()], [], /超出大小限制/);
  assert.equal(digest(await cache()), saved);
  t.diagnostic('capacity ' + JSON.stringify({ visible, receiptLimit: limits.receipt, attempted: encode(oversized).length, accepted, rejected }));
});

test('ordinary UTF-8 pages keep the exact 128 KiB split boundary and stable prefix reuse',()=>{
  const rows = [record(0),record(1)];
  const proof = item => signed({schema:3,type:'receipt',plugins:[item]});
  const page = () => ({schema:3,type:'page',receipts:rows.map(proof)});
  const room = limits.page/2 - encode(page()).length;
  rows[0].description += '字'.repeat(Math.floor(room/3)) + 'x'.repeat(room%3);
  const initial = buildSnapshot(rows,privateKey);
  assert.equal(initial.head.root.type,'page');
  assert.equal(initial.head.root.size,limits.page/2);
  rows[0] = {...rows[0],description:rows[0].description+'x'};
  const split = buildSnapshot(rows,privateKey,2,initial);
  assert.equal(split.head.root.type,'index');
  const pages = snapshotRefs(split).filter(ref=>ref.type==='page');
  assert.equal(pages.length,2);
  assert.equal(pages.reduce((sum,ref)=>sum+ref.count,0),rows.length);
  const unchanged = buildSnapshot(rows.toReversed(),privateKey,3,split);
  assert.deepEqual(unchanged.head.root,split.head.root);
});
