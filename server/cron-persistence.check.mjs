import { fixture as serviceFixture, serviceTest } from '../scripts/service-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
const { createCronManager } = await serviceFixture('cron-jobs');

const task = { name: '测试', schedule: '* * * * *', command: 'echo history', enabled: false };

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-cron-save-'));
  const folder = path.join(root, 'cron-jobs'), file = path.join(folder, 'state.json');
  const manager = await createCronManager(root, null);
  t.after(async () => {
    await manager.close();
    await rm(root, { recursive: true, force: true });
  });
  return {
    manager, root, folder, file,
    read: async () => JSON.parse(await readFile(file, 'utf8')),
    async blockReplace() {
      await rename(file, file + '.saved');
      await mkdir(file);
      return async () => {
        await rm(file, { recursive: true });
        await rename(file + '.saved', file);
      };
    },
  };
}

serviceTest('failed create, overwrite, remove and enable never become visible or enter a subsequent commit', async t => {
  const { manager, folder, read, blockReplace } = await fixture(t);
  await rename(folder, folder + '.saved');
  await assert.rejects(manager.request('upsert', task), /未保存/);
  assert.deepEqual((await manager.request('get')).jobs, []);
  await rename(folder + '.saved', folder);
  const [job] = (await manager.request('upsert', task)).jobs;
  const restore = await blockReplace();
  await Promise.all([
    assert.rejects(manager.request('upsert', { ...job, name: 'failed' }), /未保存/),
    assert.rejects(manager.request('toggle', { id: job.id }), /未保存/),
    assert.rejects(manager.request('remove', job), /未保存/),
  ]);
  assert.deepEqual((await manager.request('get')).jobs, [job]);
  await restore();
  await Promise.all(['second', 'third'].map(name => manager.request('upsert', { ...task, name })));
  const { jobs } = await read();
  assert.deepEqual(jobs.map(row => row.name), ['third', 'second', '测试']);
  assert.equal(jobs.at(-1).enabled, false);
});

for (const action of ['toggle', 'upsert']) {
  test(action + ' keeps a failed pause effective in memory until an authorised retry is durable', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-01-01T00:00:00Z') });
    const { manager, root, read, blockReplace } = await fixture(t);
    const [job] = (await manager.request('upsert', { ...task, enabled: true })).jobs;
    const restore = await blockReplace();
    const pause = { ...job, targetEnabled: false, enabled: false };
    await assert.rejects(manager.request(action, pause, { edit: true, control: false }), { status: 403 });
    assert.equal((await manager.request('get')).jobs[0].pausePending, false);
    await assert.rejects(manager.request(action, pause), /临时停调.*未保存.*重启/);
    t.mock.timers.tick(120_000);
    const pending = await manager.request('get');
    assert.match(pending.pauseWarning, /重试暂停/);
    assert.equal(pending.jobs[0].pausePending, true);
    assert.equal(pending.jobs[0].enabled, true);
    assert.equal(pending.jobs[0].running, false);
    assert.deepEqual(pending.history, []);
    await restore();
    assert.equal((await read()).jobs[0].enabled, true);
    await manager.request('upsert', { ...task, name: 'other' });
    assert.equal((await read()).jobs[1].enabled, true);
    await assert.rejects(manager.request('upsert', job), /重试暂停/);
    const retry = await manager.request(action, pause);
    assert.equal(retry.pauseWarning, '');
    assert.equal(retry.jobs[1].enabled, false);
    // Another visitor retrying the same pause must not invert the state.
    await manager.request('toggle', pause);
    await manager.close();
    const reopened = await createCronManager(root, null);
    try {
      const result = await reopened.request('get');
      assert.equal(result.jobs[1].enabled, false);
      assert.equal(result.jobs[1].pausePending, false);
    } finally { await reopened.close(); }
  });
}

serviceTest('history retry writes the one completed result without rerunning the command', async t => {
  const { manager, root, read, blockReplace } = await fixture(t);
  const [job] = (await manager.request('upsert', task)).jobs;
  const restore = await blockReplace();
  const result = await manager.request('run-now', job);
  assert.equal(result.record.status, 'success');
  assert.match(result.historyWarning, /历史尚未保存/);
  assert.deepEqual(result.history, [result.record]);
  await assert.rejects(manager.request('retry-history', {}, { control: false }), { status: 403 });
  await assert.rejects(manager.request('retry-history'), /历史尚未保存/);
  await restore();
  assert.deepEqual((await read()).history, []);
  const retried = await manager.request('retry-history');
  assert.equal(retried.historyWarning, '');
  await manager.close();
  const reopened = await createCronManager(root, null);
  try {
    const saved = await reopened.request('get');
    assert.deepEqual(saved.history, [result.record]);
    assert.equal(saved.jobs[0].lastStatus, 'success');
  } finally { await reopened.close(); }
});

serviceTest('a scheduled result survives a history write failure without replaying the failed interval', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-01-01T00:00:00Z') });
  const { manager, blockReplace, read } = await fixture(t);
  await manager.request('upsert', { ...task, enabled: true });
  const restore = await blockReplace();
  t.mock.timers.tick(60_000);
  await t.waitFor(async () => {
    const result = await manager.request('get');
    assert.equal(result.jobs[0].running, false);
    assert.equal(result.history[0]?.status, 'success');
    assert.equal(result.jobs[0].nextRunAt, '2026-01-01T00:02:00.000Z');
    assert.match(result.historyWarning, /未保存/);
  }, { timeout: 10000 });
  await restore();
  t.mock.timers.tick(59_000);
  assert.equal((await manager.request('get')).history.length, 1);
  t.mock.timers.tick(1_000);
  await t.waitFor(async () => {
    const result = await manager.request('get');
    assert.equal(result.jobs[0].running, false);
    assert.equal(result.historyWarning, '');
    assert.equal(result.jobs[0].nextRunAt, '2026-01-01T00:03:00.000Z');
  }, { timeout: 10000 });
  const { history, jobs } = await read();
  assert.deepEqual(history.map(record => record.startedAt), ['2026-01-01T00:02:00.000Z', '2026-01-01T00:01:00.000Z']);
  assert.equal(jobs[0].nextRunAt, '2026-01-01T00:03:00.000Z');
});
