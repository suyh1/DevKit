import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import test from 'node:test';
import { saveConfigArchive, configRestoreDirectory } from './config-archive.mjs';
import { applyConfigRestore, cancelConfigRestore, pendingConfigRestore, prepareConfigRestore } from './config-restore.mjs';
import { acquireProjectLock } from './project-lock.mjs';

async function fixture(t) {
  const parent = await mkdtemp(path.join(tmpdir(), 'devkit-restore-test-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const source = path.join(parent, 'source');
  const destination = path.join(parent, 'target');
  const zip = path.join(parent, 'DevKit-configs.zip');
  await mkdir(path.join(source, 'projects', 'empty'), { recursive: true });
  await writeFile(path.join(source, 'projects', '配置信息.json'), '{"message":"测试"}');
  await writeFile(path.join(source, 'second.txt'), 'second');
  await mkdir(path.join(source, configRestoreDirectory));
  await writeFile(path.join(source, configRestoreDirectory, 'older-backup.txt'), 'excluded');
  await saveConfigArchive(source, zip);
  await mkdir(destination);
  await writeFile(path.join(destination, 'original.txt'), 'original');
  return { destination, zip, parent };
}

test('restores an exported ZIP after shutdown and keeps the old files', async t => {
  const { destination, zip } = await fixture(t);
  const prepared = await prepareConfigRestore(destination, zip);
  t.after(prepared.discard);
  await prepared.queue();
  assert.equal((await pendingConfigRestore(destination)).files, 2);
  assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
  const unlock = await acquireProjectLock(destination);
  await assert.rejects(applyConfigRestore(destination), /正在被另一实例使用/);
  await unlock();
  assert.deepEqual(await applyConfigRestore(destination), { filename: 'DevKit-configs.zip', backup: prepared.backup });
  assert.equal(await readFile(path.join(destination, 'projects', '配置信息.json'), 'utf8'), '{"message":"测试"}');
  assert.deepEqual(await readdir(path.join(destination, 'projects', 'empty')), []);
  assert.equal(await readFile(path.join(prepared.backup, 'original.txt'), 'utf8'), 'original');
  await assert.rejects(readFile(path.join(destination, 'original.txt')), { code: 'ENOENT' });
  assert.equal(await pendingConfigRestore(destination), undefined);
});

test('cancels a queued restore and rejects an invalid ZIP without changing the original config', async t => {
  const { destination, zip, parent } = await fixture(t);
  const prepared = await prepareConfigRestore(destination, zip);
  t.after(prepared.discard);
  await prepared.queue();
  await cancelConfigRestore(destination);
  const invalid = path.join(parent, 'invalid.zip');
  await writeFile(invalid, 'This is not a ZIP');
  await assert.rejects(prepareConfigRestore(destination, invalid));
  assert.equal(await pendingConfigRestore(destination), undefined);
  assert.equal(await readFile(path.join(destination, 'original.txt'), 'utf8'), 'original');
});

test('resumes after an interruption while replacing files', async t => {
  const { destination, zip } = await fixture(t);
  const prepared = await prepareConfigRestore(destination, zip);
  t.after(prepared.discard);
  await prepared.queue();
  const pending = path.join(destination, configRestoreDirectory, 'pending');
  await mkdir(prepared.backup);
  await rename(path.join(destination, 'original.txt'), path.join(prepared.backup, 'original.txt'));
  await mkdir(path.join(pending, 'installing'));
  await rename(path.join(pending, 'configs', 'second.txt'), path.join(destination, 'second.txt'));
  await assert.rejects(cancelConfigRestore(destination), /恢复已经开始/);
  const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL('./start.mjs', import.meta.url)), '--restore-configs', zip], {
    env: { ...process.env, DEVKIT_PROJECT_DATA: destination },
    timeout: 15000,
  });
  assert.match(stdout, /继续恢复 DevKit-configs\.zip/);
  assert.match(stdout, /已恢复 DevKit-configs\.zip/);
  assert.equal(await pendingConfigRestore(destination), undefined);
  assert.equal(await readFile(path.join(destination, 'second.txt'), 'utf8'), 'second');
  assert.equal(await readFile(path.join(prepared.backup, 'original.txt'), 'utf8'), 'original');
});
