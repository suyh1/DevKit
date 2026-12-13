import { fixture as serviceFixture, serviceTest, createOpsHub } from '../scripts/service-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';


async function fixture(t, legacy) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devkit-vault-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const folder = path.join(dir, 'ops-hub');
  const file = path.join(folder, 'env-vault.json');
  if (legacy) {
    await mkdir(folder);
    await writeFile(file, JSON.stringify({ sets: [legacy] }));
  }
  const hub = await createOpsHub(dir);
  return { dir, folder, file, call: (action, payload, context) => hub.request('env-vault', action, payload, context) };
}

const port = value => [{ key: 'PORT', value: String(value) }];
const conflict = { status: 409 };

serviceTest('history selection is immutable, checked in the write queue and audited after restore', async t => {
  const { call, folder, dir } = await fixture(t);
  const first = (await call('upsert', { name: 'Server', entries: port(8000) })).sets[0];
  const second = (await call('upsert', { ...first, entries: port(8001) })).sets[0];
  const { id } = first;
  const history = await call('revisions', { id });
  const revisionId = history.revisions[0].id;
  assert.equal(revisionId, first.version);
  const edit = call('upsert', { ...second, entries: port(8002) });
  await assert.rejects(call('restore-revision', { id, version: history.version, revisionId }), conflict);
  const latest = (await edit).sets[0];
  assert.equal(latest.entries[0].value, '8002');
  await assert.rejects(call('restore-revision', { id, index: 0 }), conflict);
  await assert.rejects(call('restore-revision', { id, version: latest.version, index: 0 }), conflict);
  await assert.rejects(call('upsert', { ...second, entries: port(9000) }), conflict);
  await assert.rejects(call('remove', { id, version: second.version }), conflict);
  const fresh = await call('revisions', { id });
  assert.equal(fresh.revisions[1].id, revisionId);
  const restored = (await call('restore-revision', { id, version: fresh.version, revisionId })).sets[0];
  assert.equal(restored.entries[0].value, '8000');
  assert.equal(restored.revisions[0].id, latest.version);
  const reopened = await createOpsHub(dir);
  assert.deepEqual((await reopened.request('env-vault', 'get')).sets[0], restored);
  const audit = await readFile(path.join(folder, 'ops-audit.jsonl'), 'utf8');
  assert.ok(audit.includes(`${revisionId} → ${restored.version}`));
});

serviceTest('another set or an evicted snapshot can never be restored by reusing a position', async t => {
  const { call } = await fixture(t);
  const first = (await call('upsert', { name: 'A', entries: port(1) })).sets[0];
  let current = first;
  for (let i = 2; i <= 17; i++) current = (await call('upsert', { ...current, entries: port(i) })).sets[0];
  assert.equal(current.revisions.length, 15);
  await assert.rejects(call('restore-revision', { id: current.id, version: current.version, revisionId: first.version }), conflict);
  const other = (await call('upsert', { name: 'B', entries: port(2) })).sets[0];
  await assert.rejects(call('restore-revision', { id: other.id, version: other.version, revisionId: current.revisions[0].id }), conflict);
  assert.deepEqual((await call('get')).sets.map(s => s.entries[0].value), ['2', '17']);
});

serviceTest('duplicate trimmed keys fail without logging values or committing a change', async t => {
  const { call, folder, file } = await fixture(t);
  const entries = ['TOKEN', 'API_KEY'].map((key, i) => ({ key, value: 'private-' + i, secret: true }));
  const original = (await call('upsert', { name: 'A', entries })).sets[0];
  const before = await readFile(file, 'utf8');
  for (const key of ['TOKEN', ' TOKEN ']) {
    for (const secret of [true, false]) {
      await assert.rejects(call('upsert', { ...original, entries: [entries[0], { key, value: 'private-2', secret }] }), error =>
        /第 1 行与第 2 行/.test(error.message) && !error.message.includes('private-'));
    }
  }
  assert.equal(await readFile(file, 'utf8'), before);
  assert.deepEqual((await call('get')).sets[0], original);
  const unchanged = (await call('upsert', original)).sets[0];
  await call('upsert', { ...unchanged, entries: unchanged.entries.toReversed() });
  const exported = await call('export', { id: original.id, format: 'json', includeSecrets: true });
  assert.deepEqual(JSON.parse(exported.text), { TOKEN: 'private-0', API_KEY: 'private-1' });
  assert.doesNotMatch(await readFile(path.join(folder, 'ops-audit.jsonl'), 'utf8'), /private-/);
});

serviceTest('legacy duplicate secrets remain distinct during masking, explicit cleanup, and migration', async t => {
  const entries = ['one', 'two'].map(value => ({ key: 'KEY', value, secret: true }));
  const { call, dir } = await fixture(t, { id: 'old', entries, name: 'Old', updatedAt: new Date().toISOString() });
  const original = (await call('get')).sets[0];
  const second = original.entries[1];
  const scoped = await call('get', { reveal: true, setId: 'old', key: 'KEY', entryId: second.id });
  assert.deepEqual(scoped.sets[0].entries.map(e => e.value), ['••••••••', 'two']);
  await assert.rejects(call('upsert', original), /重复/);
  await assert.rejects(call('upsert', { ...original, entries: [{ ...second, id: undefined }] }), /无法匹配/);
  for (const format of ['env', 'json']) await assert.rejects(call('export', { id: 'old', format }), /重复/);
  assert.deepEqual((await call('get', { reveal: true })).sets[0].entries.map(e => e.value), ['one', 'two']);
  const saved = (await call('upsert', { ...original, entries: [second] })).sets[0];
  await assert.rejects(call('restore-revision', { id: 'old', version: saved.version, revisionId: original.version }), /重复/);
  const reopened = await createOpsHub(dir);
  const row = (await reopened.request('env-vault', 'get', { reveal: true })).sets[0].entries[0];
  assert.equal(row.id, second.id);
  assert.equal(row.value, 'two');
});

serviceTest('failed writes do not publish versions or block the next edit', async t => {
  const { call, file } = await fixture(t);
  const current = (await call('upsert', { name: 'A', entries: port(1) })).sets[0];
  await rename(file, file + '.orig');
  await mkdir(file);
  await assert.rejects(call('upsert', { ...current, entries: port(2) }));
  await assert.rejects(call('remove', { id: current.id, version: current.version }));
  assert.deepEqual((await call('get')).sets[0], current);
  await rm(file, { recursive: true });
  await rename(file + '.orig', file);
  const saved = (await call('upsert', { ...current, entries: port(3) })).sets[0];
  assert.equal(saved.revisions.length, 1);
  assert.equal(saved.revisions[0].id, current.version);
});

serviceTest('an older editor can save unique masked keys without reveal access, but never restore by index', async t => {
  const key = { key: 'TOKEN', value: 'private-current', secret: true };
  const old = { ...key, value: 'private-previous' };
  const { call, dir, file } = await fixture(t, {
    id: 'old', name: 'Old', entries: [key], updatedAt: '2026-01-02',
    revisions: [{ at: '2026-01-01', count: 1, entries: [old] }],
  });
  const before = await readFile(file, 'utf8');
  const edit = { actor: 'Editor', access: { edit: true, reveal: false } };
  const legacy = (await call('get', {}, edit)).sets[0];
  const previousId = legacy.revisions[0].id;
  const legacyVersion = legacy.version;
  assert.ok(previousId && legacyVersion);
  assert.equal(await readFile(file, 'utf8'), before);
  delete legacy.version;
  delete legacy.entries[0].id;
  legacy.entries[0].note = 'rotate weekly';
  const saved = (await call('upsert', legacy, edit)).sets[0];
  assert.equal(saved.entries[0].note, 'rotate weekly');
  assert.equal(saved.entries[0].masked, true);
  assert.doesNotMatch(JSON.stringify(saved), /private-/);
  await assert.rejects(call('restore-revision', { id: 'old', index: 0 }, edit), /更新环境密钥插件/);
  const restore = { id: 'old', version: saved.version, revisionId: previousId };
  await assert.rejects(call('restore-revision', restore, edit), { status: 403 });
  const reopened = await createOpsHub(dir);
  const migrated = (await reopened.request('env-vault', 'get', { reveal: true })).sets[0];
  assert.equal(migrated.entries[0].value, key.value);
  assert.deepEqual(migrated.revisions.map(r => r.id), [legacyVersion, previousId]);
  await reopened.request('env-vault', 'restore-revision', restore);
  assert.equal((await reopened.request('env-vault', 'get', { reveal: true })).sets[0].entries[0].value, old.value);
});
