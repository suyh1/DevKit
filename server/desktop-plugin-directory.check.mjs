import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { desktopPluginDirectory } from './desktop-plugin-directory.mjs';

async function fixture(t) {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'devkit-profile-'));
  const root = await mkdtemp(path.resolve('.devkit-install-'));
  t.after(() => Promise.all([root, profile].map(p => rm(p, {recursive:true, force:true, maxRetries:3}))));
  const old = path.join(profile, 'official-plugins'), target = path.join(root, 'official-plugins');
  await mkdir(path.join(old, 'sketch/abc'), { recursive:true });
  await writeFile(path.join(old, 'sketch/abc/tool.js'), 'tool');
  await writeFile(path.join(old, 'sketch.json'), '{"disabled":true}');
  await writeFile(path.join(old, '.offline-source.json'), 'source');
  return { old, target, root, profile, platform:'win32' };
}

for (const platform of ['win32', 'linux']) test(platform + ' migrates user data only once, including a pre-created Linux directory', async t => {
  const f = await fixture(t);
  if (platform === 'linux') await mkdir(f.target);
  assert.equal(await desktopPluginDirectory({...f, platform}), f.target);
  await assert.rejects(readdir(f.old), {code:'ENOENT'});
  assert.equal(await readFile(path.join(f.target, 'sketch/abc/tool.js'), 'utf8'), 'tool');
  assert.equal(await readFile(path.join(f.target, 'sketch.json'), 'utf8'), '{"disabled":true}');
  assert.equal(await readFile(path.join(f.target, '.offline-source.json'), 'utf8'), 'source');
  await mkdir(f.old);
  await writeFile(path.join(f.old, 'sketch.json'), 'new');
  assert.equal(await desktopPluginDirectory({...f, platform}), f.target);
  assert.equal(await readFile(path.join(f.target, 'sketch.json'), 'utf8'), '{"disabled":true}');
  assert.equal(await readFile(path.join(f.old, 'sketch.json'), 'utf8'), 'new');
});

test('a partial migration resumes without overwriting conflicts', async t => {
  const f = await fixture(t);
  await mkdir(path.join(f.target, '.devkit-migration/copy-abc123'), { recursive:true });
  const marker = path.join(f.target, 'sketch.json');
  await writeFile(marker, 'different');
  await assert.rejects(desktopPluginDirectory(f), /冲突/);
  assert.equal(await readFile(marker, 'utf8'), 'different');
  await writeFile(marker, await readFile(path.join(f.old, 'sketch.json')));
  assert.equal(await desktopPluginDirectory(f), f.target);
  assert.ok(!(await readdir(f.target)).includes('.devkit-migration'));
});

test('macOS bundles and isolated sessions keep their profile, source previews use their own root', async t => {
  const f = await fixture(t);
  assert.equal(await desktopPluginDirectory({...f, platform:'darwin'}), f.old);
  assert.equal(await desktopPluginDirectory({...f, root:undefined}), f.old);
  assert.equal(await desktopPluginDirectory({...f, platform:'darwin', packaged:false}), f.target);
});

test('refuses linked content without deleting the original or copying outside files', async t => {
  const f = await fixture(t);
  await symlink(f.root, path.join(f.old, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(desktopPluginDirectory(f), /链接/);
  assert.equal(await readFile(path.join(f.old, 'sketch/abc/tool.js'), 'utf8'), 'tool');
  assert.ok(!(await readdir(f.target)).includes('sketch'));
});

test('a blocked target never sends installations back to the profile', async t => {
  const f = await fixture(t);
  await writeFile(f.target, 'occupied');
  await assert.rejects(desktopPluginDirectory(f), /无法准备插件目录/);
  assert.equal(await readFile(f.target, 'utf8'), 'occupied');
  assert.equal(await readFile(path.join(f.old, 'sketch/abc/tool.js'), 'utf8'), 'tool');
});

test('an active package is left intact and migration can retry after release', async t => {
  const f = await fixture(t);
  const lock = path.join(f.old, 'sketch/.lock');
  await writeFile(lock, JSON.stringify({pid:process.pid}));
  await assert.rejects(desktopPluginDirectory(f), /正在使用/);
  await writeFile(lock, JSON.stringify({pid:2147483647}));
  assert.equal(await desktopPluginDirectory(f), f.target);
  assert.equal(await readFile(path.join(f.target, 'sketch/abc/tool.js'), 'utf8'), 'tool');
});
