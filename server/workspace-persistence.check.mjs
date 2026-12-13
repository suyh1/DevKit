import { fixture as serviceFixture, serviceTest } from '../scripts/service-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
const { createDbWorkbench } = await serviceFixture('db-workbench');
const { createContainersManager } = await serviceFixture('containers');
const { createProtocolLab } = await serviceFixture('protocol-lab');

const cases = [
  [createDbWorkbench, 'db-workbench/state.json', 'query', 'savedQueries', 'title', { sql: 'SELECT 1' }],
  [createDbWorkbench, 'db-workbench/state.json', 'connection', 'connections', 'name', { engine: 'redis', password: 'test-only' }],
  [createContainersManager, 'containers/projects.json', 'project', 'projects', 'name', { directory: tmpdir() }],
  [createProtocolLab, 'protocol-lab/state.json', 'profile', 'profiles', 'name', { protocol: 'tcp-server', port: 0 }],
  [createProtocolLab, 'protocol-lab/state.json', 'spec', 'specs', 'name', { fields: [{ name: 'flag', type: 'u8' }] }],
];

async function blockWrite(file, stage) {
  const target = stage === 'create' ? path.dirname(file) : file;
  await rename(target, target + '.original');
  if (stage === 'replace') await mkdir(target);
  return async () => {
    if (stage === 'replace') await rm(target, { recursive: true });
    await rename(target + '.original', target);
  };
}

for (const [open, relative, kind, collection, key, fields] of cases) {
  test(kind + ' writes isolate failed inserts, overwrites and deletes across reads, retries and restart', async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'devkit-save-'));
    const file = path.join(root, relative);
    let manager = await open(root);
    t.after(async () => { await manager.close(); await rm(root, { recursive: true, force: true }); });
    const save = (name, id) => manager.request('save-' + kind, { ...fields, [key]: name, id });
    const current = async () => (await manager.request('get'))[collection];
    const first = (await save('first'))[collection][0];
    const original = structuredClone(await current());
    for (const stage of ['create', 'replace']) {
      const unblock = await blockWrite(file, stage);
      const failed = stage === 'create' ? { code: 'ENOENT' } : /EISDIR|EPERM|EACCES|ENOTDIR|EEXIST/;
      await assert.rejects(save('rejected'), failed);
      assert.deepEqual(await current(), original);
      await assert.rejects(save('overwrite', first.id), failed);
      assert.deepEqual(await current(), original);
      await assert.rejects(manager.request('remove-' + kind, first), failed);
      assert.deepEqual(await current(), original);
      await unblock();
    }
    await Promise.all([save('second'), save('third')]);
    const expected = ['third', 'second', ...original.map(item => item[key])];
    assert.deepEqual((await current()).map(item => item[key]), expected);
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8'))[collection].map(item => item[key]), expected);
    await manager.close();
    manager = await open(root);
    assert.deepEqual((await current()).map(item => item[key]), expected);
    await save('renamed', first.id);
    assert.equal((await current()).find(item => item.id === first.id)[key], 'renamed');
    await manager.request('remove-' + kind, first);
    assert.equal((await current()).some(item => item.id === first.id), false);
  });
}

serviceTest('failed protocol changes preserve the original listener, received frames and template binding', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-profile-'));
  const file = path.join(root, 'protocol-lab/state.json');
  const manager = await createProtocolLab(root);
  t.after(async () => { await manager.close(); await rm(root, { recursive: true, force: true }); });
  const [listener] = (await manager.request('save-profile', {
    name: 'local', protocol: 'tcp-server', port: 0, specId: 'builtin-modbus',
  })).profiles;
  const [bound] = (await manager.request('connect', listener)).profiles;
  const [client] = (await manager.request('save-profile', {
    name: 'client', protocol: 'tcp-client', host: '127.0.0.1', port: bound.port,
  })).profiles;
  assert.equal(JSON.parse(await readFile(file, 'utf8')).profiles.find(row => row.id === listener.id).port, 0);
  await manager.request('connect', client);
  await manager.request('send', { id: client.id, mode: 'text', data: 'before' });
  const frames = () => manager.request('frames', listener);
  await t.waitFor(async () => assert.equal((await frames()).frames[0]?.text, 'before'));
  const unblock = await blockWrite(file, 'create');
  await assert.rejects(manager.request('remove-spec', { id: listener.specId }), { code: 'ENOENT' });
  await assert.rejects(manager.request('save-profile', { ...listener, port: 10001 }), { code: 'ENOENT' });
  await assert.rejects(manager.request('remove-profile', listener), { code: 'ENOENT' });
  const current = await frames();
  assert.equal(current.profile.specId, listener.specId);
  assert.equal(current.profile.status, 'connected');
  assert.equal(current.profile.port, bound.port);
  assert.equal(current.frames[0].text, 'before');
  await unblock();
  const edit = await manager.request('save-profile', { ...bound, autoReplies: [{ match: 'PING', reply: 'OK' }] });
  assert.equal(edit.reconfigured, false);
  await manager.request('send', { id: client.id, mode: 'text', data: 'PING' });
  await t.waitFor(async () => assert.equal((await manager.request('frames', client)).frames[0]?.text, 'OK'));
  const removed = await manager.request('remove-profile', listener);
  assert.equal(removed.profiles.some(row => row.id === listener.id), false);
  assert.deepEqual(await frames(), { profile: null, frames: [] });
});
