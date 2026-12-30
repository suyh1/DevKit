import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { link, mkdtemp, mkdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createJarBatches } from './jar-batches.mjs';
import { createJarManager } from './jar-manager.mjs';
import { authorizeWorkspace, managedRequest } from './managed-workspace.mjs';
import { createLanWorkspaces } from './lan-workspaces.mjs';

async function complete(request, token) {
  for (let i = 0; i < 200; i++) {
    const batch = await request('batch-status', { token });
    if (!batch.active) return batch;
    await delay(10);
  }
  throw Error('批量启动未结束。');
}

async function fixture(t, services = 3) {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'devkit-batch-')));
  const processes = new Map(), starts = [];
  let pid = 38000;
  const dependencies = {
    supervised: false, delay: async () => {},
    inspect: async id => processes.get(id) || null,
    detect: async () => ({ found: true, executable: path.join(directory, 'fake-java') }),
    launch: async (executable, args) => {
      const key = ++pid;
      starts.push(args.at(-1));
      processes.set(key, { pid: key, executable, args, created: String(key), uptime: 10, memory: 0, cpuSeconds: 1 });
      return { pid: key, exit: () => undefined };
    },
  };
  const instances = Array.from({ length: services }, (_, i) => ({
    id: randomUUID(), name: '服务 ' + i, jar: path.join(directory, i + '.jar'), logMode: 'file',
  }));
  await mkdir(path.join(directory, 'jar'));
  await writeFile(path.join(directory, 'jar', 'instances.json'), JSON.stringify({ revision: 1, schemaVersion: 1, instances }));
  const manager = await createJarManager(directory, dependencies);
  t.after(async () => {
    await manager.close();
    await rm(directory, { force: true, recursive: true, maxRetries: 5 });
  });
  return { directory, instances, starts, manager, processes };
}

test('a registry with 501 existing services accepts more services and does not truncate statuses', async t => {
  const { directory, manager } = await fixture(t, 501);
  const jar = path.join(directory, 'next.jar');
  await writeFile(jar, 'mock');
  const state = await manager.request('upsert', { revision: 1, instance: { name: '追加', jar, logMode: 'file' } });
  assert.equal(state.instances.length, 502);
  assert.equal((await manager.request('statuses')).length, 502);
});

test('a frozen batch skips running services, contains failure, redacts errors and retries only failed items', async t => {
  const { manager, instances, starts } = await fixture(t, 5);
  const run = (action, value) => manager.request(action, value, { session: 'owner', allowControl: true, allowEdit: false });
  for (const item of instances.slice(0, 4)) await writeFile(item.jar, 'mock');
  await run('command', { command: 'start', id: instances[0].id });
  const items = instances.map(({ id }) => ({ id, revision: 1 }));
  const preview = await run('batch-preview', { items, offset: 0, final: true });
  assert.match(preview.rows[0].skip, /已在运行/);
  const { token } = preview;
  await Promise.all([run('batch-start', { token }), run('batch-start', { token })]);
  await assert.rejects(manager.request('batch-status', { token }, { session: 'other' }), /过期/);
  const report = await complete(run, token);
  assert.deepEqual(report.counts, { queued: 0, starting: 0, success: 3, failed: 1, skipped: 1, unknown: 0 });
  assert.equal(starts.length, 4);
  assert.ok(!JSON.stringify(report).includes('fake-java'));
  await assert.rejects(run('batch-preview', { items: items.slice(0, 1), retryOf: token, offset: 0, final: true }));
  await writeFile(instances.at(-1).jar, 'mock');
  const retry = await run('batch-preview', { items: items.slice(4), retryOf: token, offset: 0, final: true });
  await run('batch-start', { token: retry.token });
  const latest = await complete(run, retry.token);
  assert.equal(latest.counts.success, 4);
  assert.equal(latest.counts.skipped, 1);
  assert.equal(latest.rows.find(row => row.id === items[4].id).attempts, 2);
  assert.equal(starts.length, 5);
  await run('batch-dismiss', { token: retry.token });
  assert.equal(await run('batch-status', {}), null);
  await assert.rejects(run('batch-start', { token: retry.token }), /过期/);
});

test('all batch and target actions require run access; non-JAR types require backend; stale plans cannot start', async t => {
  const { manager, instances, starts } = await fixture(t);
  const item = instances[0];
  await writeFile(item.jar, 'mock');
  for (const action of ['batch-preview', 'batch-start', 'batch-status', 'batch-reconcile', 'batch-cancel', 'batch-dismiss', 'guarded-plan', 'guarded-start', 'guarded-result']) {
    assert.throws(() => authorizeWorkspace('jar', action, { edit: true, control: false }), { status: 403 });
    await assert.rejects(manager.request(action, {}, { allowControl: false }), { status: 403 });
  }
  const plan = await manager.request('guarded-plan', { ids: [item.id], revision: 1 });
  const value = { id: item.id, key: randomUUID(), revision: 1, guard: plan[0].guard };
  await manager.request('upsert', { revision: 1, instance: { ...item, name: '新名称' } });
  assert.deepEqual(await manager.request('guarded-start', value), { reason: 'changed' });
  const program = path.join(path.dirname(item.jar), 'fake.exe');
  await writeFile(program, 'mock');
  const updated = await manager.request('upsert', { revision: 2, instance: { kind: 'program', name: 'program', program, logMode: 'file' } });
  await assert.rejects(manager.request('guarded-plan', { ids: [updated.instances.at(-1).id], revision: 3 }, { allowBackend: false }), { status: 403 });
  assert.equal(starts.length, 0);
});

test('2,000 rows use bounded chunks, fair cross-session host slots, cancellation and incremental receipts', async t => {
  const batches = createJarBatches();
  t.after(() => batches.close());
  const hosts = Array.from({ length: 9 }, () => randomUUID());
  const busy = new Set(), calls = [];
  const gate = Promise.withResolvers();
  let peak = 0, collision = false;
  const resolve = host => ({
    current: () => true, profile: '',
    request: async (action, payload) => {
      if (action === 'guarded-plan') return payload.ids.map(id => ({ id, guard: randomUUID() }));
      if (busy.has(host)) collision = true;
      busy.add(host); peak = Math.max(peak, busy.size); calls.push(host);
      await gate.promise;
      busy.delete(host);
      return { reason: 'success' };
    },
  });
  const owner = name => (a, v) => batches.request(a, v, { control: true, owner: name, resolve });
  const run = owner('first'), other = owner('second');
  const items = Array.from({ length: 2000 }, (_, i) => ({ id: hosts[i % hosts.length] + ':' + randomUUID(), revision: 0 }));
  async function submit(client, entries) {
    let token;
    for (let offset = 0; offset < entries.length; offset += 100) {
      const response = await client('batch-preview', { token, offset, items: entries.slice(offset, offset + 100), final: offset + 100 >= entries.length });
      token = response.token;
    }
    return client('batch-start', { token });
  }
  const first = await submit(run, items);
  const second = await submit(other, items.slice(0, 27));
  assert.equal(first.total, items.length);
  assert.equal(first.more, true);
  assert.equal(first.rows.length, 128);
  assert.equal(calls.length, 3);
  assert.equal(peak, 3);
  const cancelled = await run('batch-cancel', { token: first.token, cursor: first.cursor });
  assert.equal(cancelled.counts.skipped, 1997);
  assert.equal(cancelled.counts.starting, 3);
  gate.resolve();
  assert.equal((await complete(other, second.token)).counts.success, 27);
  assert.equal((await complete(run, first.token)).counts.success, 3);
  assert.equal(collision, false);
  assert.equal(calls.length, 30);
});

test('unknown execution is reconciled by original key only; queued siblings are not sent', async t => {
  const batches = createJarBatches();
  t.after(() => batches.close());
  const host = randomUUID(), issued = [];
  const target = { current: () => true, profile: '', request: async (action, value) => {
    if (action === 'guarded-plan') return value.ids.map(id => ({ id, guard: randomUUID() }));
    if (action === 'guarded-result') {
      assert.deepEqual(value, issued[0]);
      return { reason: 'success' };
    }
    issued.push(value);
    throw Error('private connection failure');
  } };
  const run = (a, v) => batches.request(a, v, { control: true, owner: 'owner', resolve: () => target });
  const items = [host, host].map(id => ({ id: id + ':' + randomUUID(), revision: 1 }));
  const { token } = await run('batch-preview', { items, offset: 0, final: true });
  await run('batch-start', { token });
  const lost = await complete(run, token);
  assert.equal(lost.counts.unknown, 1);
  assert.equal(lost.counts.skipped, 1);
  assert.ok(!JSON.stringify(lost).includes('private'));
  const verified = await run('batch-reconcile', { token });
  assert.equal(verified.counts.success, 1);
  assert.equal(verified.counts.unknown, 0);
  assert.equal(issued.length, 1);
});

test('the shared host router binds qualified IDs and permissions; revocation drains undispatched work', async t => {
  const { manager, directory, instances, starts } = await fixture(t, 3);
  for (const item of instances) await writeFile(item.jar, 'mock');
  const gate = Promise.withResolvers(), entered = Promise.withResolvers(), sent = Promise.withResolvers();
  const lan = await createLanWorkspaces(directory, {
    share: async () => ({
      async request(module, action, value, access, session) {
        if (action === 'guarded-start') { entered.resolve(); await gate.promise; }
        const result = await managedRequest(manager, module, action, value, access, session);
        if (action === 'guarded-start') sent.resolve();
        return result;
      },
      close() {},
    }),
  });
  t.after(() => lan.close());
  const [host] = await lan.hostRequest('save', { name: 'mock', mode: 'share', modules: { jar: true }, address: 'http://127.0.0.1:45678', password: 'fixture' });
  const run = (a, v) => lan.request(manager, 'jar', a, v, { control: true, edit: false }, 'viewer');
  const inventory = await run('get', { scope: 'inventory-host', hostId: host.id });
  const group = inventory.groups[0];
  assert.equal(group.guardedStart, true);
  const items = inventory.instances.map(item => ({ id: item.id, profile: group.hostRevision, revision: group.revision }));
  const { token } = await run('batch-preview', { items, offset: 0, final: true });
  await run('batch-start', { token });
  await entered.promise;
  await manager.releaseSession('viewer');
  gate.resolve();
  await sent.promise;
  assert.equal(starts.length, 1);
  assert.equal(await run('batch-status', {}), null);
});

test('stale service guards do not suppress independent siblings; two sessions cannot launch twice', async t => {
  const { manager, instances, starts } = await fixture(t, 3);
  for (const item of instances) await writeFile(item.jar, 'mock');
  const items = instances.map(({ id }) => ({ id, revision: 1 }));
  const requester = session => (action, data) => manager.request(action, data, { session });
  const run = requester('first'), peer = requester('peer');
  const payload = { items, final: true, offset: 0 };
  const first = await run('batch-preview', payload);
  const second = await peer('batch-preview', payload);
  await manager.request('command', { id: items[0].id, command: 'start' });
  await Promise.all([run('batch-start', { token: first.token }), peer('batch-start', { token: second.token })]);
  const results = await Promise.all([complete(run, first.token), complete(peer, second.token)]);
  assert.equal(starts.length, 3);
  assert.equal(new Set(starts).size, 3);
  assert.equal(results[0].counts.success + results[1].counts.success, 2);
  for (const report of results) assert.equal(report.rows[0].phase, 'skipped');
});

test('a selected running service stays skipped; request receipts cannot be replayed or read in another session', async t => {
  const { manager, instances, starts } = await fixture(t, 2);
  for (const item of instances) await writeFile(item.jar, 'mock');
  const [a, b] = instances;
  const options = { session: 'private' };
  const items = [{ id: a.id, revision: 1, running: true }];
  const preview = await manager.request('batch-preview', { items, final: true, offset: 0 }, options);
  const done = await manager.request('batch-start', { token: preview.token }, options);
  assert.equal(done.counts.skipped, 1);
  assert.equal(starts.length, 0);
  const [plan] = await manager.request('guarded-plan', { ids: [b.id], revision: 1 }, options);
  const payload = { guard: plan.guard, id: b.id, revision: 1, key: randomUUID() };
  const launch = () => manager.request('guarded-start', payload, options);
  assert.deepEqual(await Promise.all([launch(), launch()]), [{ reason: 'success' }, { reason: 'success' }]);
  assert.deepEqual(await manager.request('guarded-result', payload, options), { reason: 'success' });
  await assert.rejects(manager.request('guarded-result', payload, { session: 'other' }));
  await assert.rejects(manager.request('guarded-start', { ...payload, id: a.id }, options));
  await manager.releaseSession(options.session);
  assert.deepEqual(await manager.request('guarded-result', payload, options), { reason: 'lost' });
  assert.equal(starts.length, 1);
});

test('service configuration subdirectories require trusted admin rights and stay within registered paths', async t => {
  const { directory, instances: [service], manager } = await fixture(t, 1);
  const id = service.id, name = 'conf/prod/api.yaml';
  await mkdir(path.join(directory, 'conf/prod'), { recursive: true });
  for (const ignored of ['.ssh', 'secrets', 'node_modules', '.git']) await mkdir(path.join(directory, ignored));
  await writeFile(path.join(directory, 'api.yaml'), 'same-name');
  await writeFile(path.join(directory, name), 'app: test');
  const session = { session: 'old-client', allowEdit: true };
  const admin = { ...session, remoteAdmin: true };
  const get = (action, data, access) => manager.request('config-' + action, { id, ...data }, access);
  const list = await get('list', { remoteAdmin: true }, session);
  assert.deepEqual(list.files, ['api.yaml']);
  assert.equal(list.folders, undefined);
  assert.deepEqual((await get('list', {})).folders, ['conf']);
  const forward = (caller, limit) => managedRequest(manager, 'jar', 'config-read',
    { id, name, scope: 'local', scopeAccess: limit, remoteAdmin: true }, caller, 'shared');
  const editor = { edit: true };
  const elevated = { ...editor, remoteAdmin: true };
  await assert.rejects(forward(editor, elevated), { status: 403 });
  await assert.rejects(forward(elevated, editor), { status: 403 });
  assert.equal((await forward(elevated, elevated)).content, 'app: test');
  assert.deepEqual((await get('list', { subdirectory: 'conf' }, admin)).folders, ['prod']);
  assert.deepEqual((await get('list', { subdirectory: 'conf/prod' }, admin)).files, ['api.yaml']);
  await assert.rejects(get('list', {}, { ...admin, allowEdit: false }), /编辑权限/);
  for (const action of ['list','read','save','backup']) {
    const data = action === 'list' ? { subdirectory: 'conf' } : { name };
    await assert.rejects(get(action, { ...data, remoteAdmin: true }, session), { status: 403 });
  }
  for (const subdirectory of ['..', 'conf/../jar', '.ssh', 'secrets', 'jar', '/tmp', 'a//b', 'conf\\prod', 'D:/conf', 'a/'.repeat(8)+'b']) {
    await assert.rejects(get('list', { subdirectory }, admin), /范围/);
  }
  await assert.rejects(get('read', { name: 'conf/../api.yaml' }, admin), /范围/);
  await assert.rejects(get('save', { name: 'api.yaml', subdirectory: 'conf' }, admin), /工作目录/);
  await link(path.join(directory, name), path.join(directory, 'conf', 'linked.yaml'));
  await assert.rejects(get('read', { name }, admin), /链接/);
  await rm(path.join(directory, 'conf', 'linked.yaml'));
  await symlink(path.join(directory, 'conf'), path.join(directory, 'alias'), 'junction');
  assert.deepEqual((await get('list', {}, admin)).folders, ['conf']);
  await assert.rejects(get('read', { name: 'alias/prod/api.yaml' }, admin), /链接/);
  assert.equal((await get('read', { name: 'api.yaml' }, session)).content, 'same-name');
});

test('nested service config saves bind identity, isolate backups, and reject conflicts and revoked writes', async t => {
  const { directory, instances: [{ id }], manager } = await fixture(t, 1);
  const name = 'conf/app.yml', file = path.join(directory, name);
  const rights = { session: 'session', allowEdit: true, remoteAdmin: true };
  const get = (action, data = {}, options = rights) => manager.request('config-' + action, { id, name, ...data }, options);
  await mkdir(path.dirname(file));
  await writeFile(file,'first');
  await writeFile(path.join(directory,'app.yml'),'top');
  const { hash } = await get('read');
  await assert.rejects(get('save', { hash, content: 'revoked' }, { ...rights, ensureCurrent() { throw Error('expired'); } }), /expired/);
  assert.equal(await get('backup'), null);
  const [saved, stale] = await Promise.allSettled([get('save', { hash, content: 'next' }), get('save', { hash, content: 'old' })]);
  assert.equal(saved.status,'fulfilled', saved.reason?.stack);
  assert.equal(stale.status,'rejected');
  assert.equal((await get('backup')).content,'first');
  assert.equal(await get('backup', { name: 'app.yml' }), null);
  assert.equal(await readFile(file,'utf8'),'next');
  await get('save', { hash: saved.value.hash, content: 'final' });
  const latest = await get('read');
  await rename(path.dirname(file), path.join(directory, 'previous'));
  await mkdir(path.dirname(file));
  await writeFile(file,latest.content);
  await assert.rejects(get('save', { hash: latest.hash, content: 'stale' }), /修改/);
  assert.equal(await readFile(file,'utf8'),'final');
  assert.equal(await readFile(path.join(directory,'app.yml'),'utf8'),'top');
});
