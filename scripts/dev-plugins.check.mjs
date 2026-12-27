import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { root } from './desktop-files.mjs';
import { autoCheckReason, changedPlugins, checkDesktopExit, parseArgs } from './dev-plugins.mjs';

test('development requires explicit logical plugin IDs and exactly one mode', () => {
  assert.deepEqual(parseArgs(['--smoke', 'demo-schedule', 'demo-message']).ids, ['demo-schedule', 'demo-message']);
  assert.deepEqual(parseArgs(['demo-upper', '--run', 'demo-upper', 'a b']).request,
    { id: 'demo-upper', input: 'a b', options: {} });
  for (const args of [[], ['--smoke'], ['a', 'a'], ['../a'], ['--all'], ['--run', 'x'], ['x', '--smoke', '--desktop']])
    assert.throws(() => parseArgs(args));
});

test('smoke must finish this run and verify every package before a clean exit counts', async t => {
  const installation = await mkdtemp(path.join(tmpdir(), 'devkit-smoke-result-'));
  t.after(() => rm(installation, { recursive: true, force: true }));
  const plugins = [{ id: 'one', sha256: 'a'.repeat(64) }, { id: 'two', sha256: 'b'.repeat(64) }];
  const env = { DEVKIT_DEV_SESSION: installation, DEVKIT_DEV_SMOKE_ID: 'this-run' };
  const finish = (code=0, mode='smoke') => checkDesktopExit(code, mode, env, plugins);
  const file = path.join(installation, 'smoke-result.json');
  const checked = plugins.map(plugin => [plugin.id, plugin.sha256]);
  await assert.rejects(finish(), /未完成/);
  await finish(0, 'desktop');
  await assert.rejects(finish(1, 'desktop'), /未通过/);
  for (const result of ['', '{}', JSON.stringify(['old-run', checked]),
    JSON.stringify(['this-run', checked.slice(1)]), JSON.stringify(['this-run', [checked[0], checked[0]]]),
    JSON.stringify(['this-run', [checked[0], ['two', 'c'.repeat(64)]]])]) {
    await writeFile(file, result);
    await assert.rejects(finish(), /未完成/);
  }
  await writeFile(file, JSON.stringify(['this-run', checked]));
  await assert.rejects(finish(1), /未通过/);
  await finish();
});

const execute = promisify(execFile);
test('changed selection includes staged, unstaged and untracked source files just once', async t => {
  const repo = await mkdtemp(path.join(tmpdir(), 'devkit-changes-'));
  t.after(() => rm(repo, { recursive: true, force: true, maxRetries: 3 }));
  const git = (...args) => execute('git', args, { cwd: repo, windowsHide: true });
  assert.match(await autoCheckReason(repo, false), /没有找到/);
  await git('init', '-q');
  await git('remote', 'add', 'origin', 'https://github.com/other/DevKit-Plugins.git');
  assert.match(await autoCheckReason(repo, false), /未识别/);
  assert.match(await autoCheckReason(repo, true), /缺少构建脚本/);
  await git('remote', 'set-url', 'origin', 'git@github.com:suyh1/DevKit-Plugins.git');
  assert.match(await autoCheckReason(repo, false), /缺少构建脚本/);
  for (const id of ['text', 'panel', 'new-plugin']) await mkdir(path.join(repo, 'plugins', id), { recursive: true });
  const change = (file, data) => writeFile(path.join(repo, file), data);
  await change('plugins/text/tool.ts', 'one');
  await change('plugins/panel/ui.tsx', 'one');
  await git('add', 'plugins/');
  await git('-c', 'user.name=DevKit Tests', '-c', 'user.email=devkit@example.invalid',
    '-c', 'commit.gpgSign=false', 'commit', '-qm', 'base');
  assert.deepEqual(await changedPlugins(repo), []);
  await change('plugins/text/tool.ts', 'two');
  await git('add', 'plugins/text');
  await change('plugins/panel/ui.tsx', 'two');
  await change('plugins/new-plugin/联调 样例.ts', 'new');
  await change('plugins/new-plugin/plugin.json', '{}');
  await change('docs.md', 'ignored');
  assert.deepEqual(await changedPlugins(repo), ['new-plugin', 'panel', 'text']);
});

async function invoke(repo, ...args) {
  try {
    return (await execute(process.execPath, ['scripts/dev-plugins.mjs', ...args], {
      cwd: root, env: { ...process.env, DEVKIT_PLUGINS_REPO: repo }, windowsHide: true, timeout: 180_000,
    })).stdout;
  } catch (error) {
    throw Error([error.message, error.stdout].join('\n'));
  }
}

test('no fallback to a release package when the second checkout is missing', async () => {
  await assert.rejects(invoke(path.join(root, 'package.json'), 'demo-schedule'), /DEVKIT_PLUGINS_REPO/);
  assert.match(await invoke(path.join(root, 'package.json'), '--if-changed'), /跳过插件联调/);
});

// Opt in because normal host builds and tests do not require the plugin checkout.
test('joint checkout loads new slots and changed source at the same version', {
  skip: process.env.DEVKIT_TEST_CROSS_REPO !== '1',
}, async t => {
  const source = path.resolve(process.env.DEVKIT_PLUGINS_REPO || path.join(root, '../DevKit-Plugins'));
  const { pathToFileURL } = await import('node:url');
  const { default: jointCheck } = await import(pathToFileURL(path.join(source,'scripts/desktop/joint-check.mjs')));
  await jointCheck(t, source, invoke);
});
