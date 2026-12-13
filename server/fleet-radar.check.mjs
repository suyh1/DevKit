import { fixture as serviceFixture, serviceTest } from '../scripts/service-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
const { buildDriftMatrix, createFleetRadar } = await serviceFixture('fleet-radar');

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devkit-fleet-radar-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'fleet-radar', 'state.json');
  const manager = await createFleetRadar(dir);
  t.after(() => manager.close());
  const snapshot = JSON.parse((await manager.request('export-baseline')).text);
  const { profiles: [profile] } = await manager.request('save-profile', { name: '测试', hostIds: ['absent'] });
  return { dir, file, manager, snapshot, profile };
}

serviceTest('offline scans reject invalid fields before collection, preserving disk and history', async t => {
  const { file, manager, snapshot, profile } = await fixture(t);
  assert.equal(snapshot.schemaVersion, 1);
  const { scan } = await manager.request('scan', { id: profile.id, externalBaseline: snapshot });
  assert.equal(scan.hosts[1].metrics.node, snapshot.metrics.node);
  const before = await readFile(file, 'utf8');
  for (const [externalBaseline, message] of [
    [null, /对象/], [{}, /metrics/], [{ ...snapshot, schemaVersion: 2 }, /schemaVersion/],
    [{ ...snapshot, metrics: { node: { version: 'v24' } } }, /metrics.node/],
    [{ ...snapshot, metrics: {} }, /metrics.os/],
    [{ ...snapshot, files: { 'config': [] } }, /files.config/],
    [{ ...snapshot, envHashes: { KEY: 1 } }, /envHashes.KEY/],
    [{ ...snapshot, collectedAtMs: 'now' }, /collectedAtMs/],
    [{ ...snapshot, address: {} }, /address/],
  ]) await assert.rejects(manager.request('scan', { id: profile.id, externalBaseline }), message);
  assert.equal(await readFile(file, 'utf8'), before);
  assert.deepEqual((await manager.request('get')).scans.map(s => s.id), [scan.id]);
});

serviceTest('reload rebuilds stale matrices, isolates corrupt history and requires confirmation to remove it', async t => {
  const { dir, file, manager, snapshot, profile } = await fixture(t);
  const { scan } = await manager.request('scan', { id: profile.id, externalBaseline: snapshot });
  await manager.close();
  const saved = JSON.parse(await readFile(file, 'utf8'));
  const invalid = structuredClone(saved.scans[0]);
  invalid.hosts[1].metrics.node = { version: 'v24' };
  invalid.id = 'broken';
  saved.scans[0].matrix.rows[0].values.absent = {};
  saved.scans.push(invalid);
  await writeFile(file, JSON.stringify(saved));
  const reloaded = await createFleetRadar(dir);
  const result = await reloaded.request('get');
  assert.equal(result.invalidScanCount, 1);
  assert.deepEqual(result.scans.map(s => s.id), [scan.id]);
  assert.equal(result.scans[0].matrix.rows[0].values.absent, '不可达');
  await assert.rejects(reloaded.request('remove-invalid-scans', { count: 1 }, { edit: false }), {status: 403});
  await assert.rejects(reloaded.request('remove-invalid-scans', { count: 0 }), {status: 409});
  assert.equal(await readFile(file, 'utf8'), JSON.stringify(saved));
  await reloaded.request('remove-invalid-scans', { count: 1 });
  await reloaded.close();
  const fresh = await createFleetRadar(dir);
  assert.equal((await fresh.request('get')).invalidScanCount, 0);
  assert.deepEqual((await fresh.request('get')).scans.map(s => s.id), [scan.id]);
  await fresh.close();
});

serviceTest('profile and scan writes only publish committed snapshots, even after a failed create or replace', async t => {
  const { dir, manager, profile, file } = await fixture(t);
  const before = await manager.request('get');
  for (const failedPath of [path.dirname(file), file]) {
    await rename(failedPath, failedPath + '.old');
    if (failedPath === file) await mkdir(file);
    try {
      for (const [action, payload] of [
        ['save-profile', { name: 'failed' }], ['save-profile', { ...profile, name: 'rename' }],
        ['remove-profile', profile], ['scan', profile],
      ]) {
        await assert.rejects(manager.request(action, payload), { code: /^(ENOENT|EISDIR|EPERM|EACCES|ENOTDIR)$/ });
        assert.deepEqual(await manager.request('get'), before);
      }
    } finally {
      if (failedPath === file) await rm(file, { recursive: true });
      await rename(failedPath + '.old', failedPath);
    }
  }
  await Promise.all(['one', 'two'].map(name => manager.request('save-profile', { name })));
  await manager.close();
  const fresh = await createFleetRadar(dir);
  const { profiles, scans } = await fresh.request('get');
  assert.deepEqual(profiles.map(p => p.name), ['two', 'one', ...before.profiles.map(p => p.name)]);
  assert.deepEqual(scans, []);
  await fresh.close();
});

serviceTest('stale profile identities and versions never select another target, even with the same name', async t => {
  const { manager, profile } = await fixture(t);
  const { profiles: [current] } = await manager.request('save-profile', { ...profile, hostIds: ['new'] });
  assert.notEqual(current.updatedAt, profile.updatedAt);
  for (const action of ['scan', 'export-baseline', 'save-profile', 'remove-profile']) {
    await assert.rejects(manager.request(action, profile), { status: 409 });
  }
  await manager.request('remove-profile', current);
  await manager.request('save-profile', { name: profile.name, hostIds: ['replacement'] });
  for (const action of ['scan', 'export-baseline', 'save-profile', 'remove-profile']) {
    await assert.rejects(manager.request(action, current), { status: 404 });
  }
  for (const id of [null, '', undefined, profile.id]) {
    await assert.rejects(manager.request('scan', { id }), { status: 404 });
  }
  assert.equal((await manager.request('get')).scans.length, 0);
  const { scan } = await manager.request('scan');
  assert.notEqual(scan.profileId, profile.id);
  assert.deepEqual(scan.hosts.map(h => h.id), ['replacement']);
});

serviceTest('a profile removed while collection is pending cannot publish stale history', async t => {
  const { dir, profile } = await fixture(t);
  const joined = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const manager = await createFleetRadar(dir, { lan: () => ({
    sharedHosts: () => [{ id: 'absent', protocol: 'ssh', address: 'test.invalid' }],
    async routingSession() {
      joined.resolve();
      await finish.promise;
      throw Error('simulated offline host');
    },
  }) });
  const pending = manager.request('scan', profile);
  await joined.promise;
  await manager.request('remove-profile', profile);
  finish.resolve();
  await assert.rejects(pending, { status: 404 });
  assert.deepEqual((await manager.request('get')).scans, []);
  await manager.close();
});

serviceTest('Markdown and CSV export target only the exact retained scan, including the 20-result boundary', async t => {
  const { manager, profile, snapshot } = await fixture(t);
  const { scan } = await manager.request('scan', { ...profile, externalBaseline: {
    ...snapshot, name: 'offline', metrics: { ...snapshot.metrics, diskRoot: '85%' },
  } });
  for (let i = 0; i < 19; i++) await manager.request('scan', profile);
  const { text, filename } = await manager.request('export-report', { id: scan.id });
  const csv = await manager.request('export-report', { id: scan.id, format: 'csv' });
  assert.match(text, /offline/);
  assert.match(text, /根分区使用率达到 85%/);
  assert.match(text, /告警/);
  assert.equal(csv.filename, filename.replace(/\.md$/, '.csv'));
  assert.deepEqual(csv.scan, scan);
  await manager.request('scan', profile);
  for (const format of ['md', 'csv']) await assert.rejects(manager.request('export-report', { id: scan.id, format }), { status: 404 });
  assert.doesNotMatch((await manager.request('export-report')).text, /offline/);
});

function permutations(hosts) {
  return hosts.length ? hosts.flatMap(host => permutations(hosts.filter(item => item !== host)).map(rest => [host, ...rest])) : [[]];
}

serviceTest('the strongest host evidence is stable across every target order', () => {
  const host = (id, pct, handles, hash) => ({
    id, reachable: true, clockOffsetMs: 0, metrics: { diskRoot: pct + '%', ulimitNofile: String(handles) },
    envHashes: { KEY: hash }, files: hash === 'MISSING' ? {} : { config: hash },
  });
  const ref = host('original', 30, 8192, 'abc');
  const others = [host('threshold', 85, 4095, 'abc'), host('high', 91, 5000, 'different'), host('low', 40, 7000, 'MISSING')];
  const row = (hosts, key) => buildDriftMatrix([ref, ...hosts], ref.id).rows.find(r => r.key === key);
  for (const targets of permutations(others)) {
    assert.equal(row(targets, 'diskRoot').status, 'warn');
    assert.match(row(targets, 'diskRoot').reasons.threshold, /85%/);
    assert.match(row(targets, 'diskRoot').reasons.high, /85%/);
    assert.equal(row(targets, 'ulimitNofile').status, 'warn');
    assert.match(row(targets, 'ulimitNofile').reasons.threshold, /4096/);
    for (const key of ['env:KEY', 'file:config']) {
      assert.equal(row(targets, key).status, 'missing');
      assert.equal(row(targets, key).reasons.high, '与基准不同');
      assert.equal(row(targets, key).reasons.low, '未找到');
    }
    assert.equal(row(targets, 'clockSkew').status, 'match');
    for (const key of ['clockSkew', 'diskRoot', 'ulimitNofile', 'env:KEY', 'file:config']) {
      const value = row([{ id: 'offline', reachable: false }, ...targets], key);
      assert.equal(value.status, 'warn');
      assert.equal(value.reasons.offline, '主机不可达');
    }
  }
  const ok = host('ok', 84.9, 4096, 'abc');
  assert.equal(row([ok], 'ulimitNofile').status, 'drift');
  assert.equal(row([ok], 'diskRoot').status, 'drift');
  assert.equal(row([{ ...ok, clockOffsetMs: null }], 'clockSkew').status, 'missing');
  assert.equal(row([{ ...ok, clockOffsetMs: -5000 }], 'clockSkew').status, 'warn');
});
