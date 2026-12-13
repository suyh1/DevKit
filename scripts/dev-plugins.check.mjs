import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { root } from './desktop-files.mjs';
import { autoCheckReason, changedPlugins, parseArgs } from './dev-plugins.mjs';

test('development requires explicit logical plugin IDs and exactly one mode', () => {
  assert.deepEqual(parseArgs(['--smoke', 'cron-jobs', 'protobuf']).ids, ['cron-jobs', 'protobuf']);
  assert.deepEqual(parseArgs(['demo-upper', '--run', 'demo-upper', 'a b']).request,
    { id: 'demo-upper', input: 'a b', options: {} });
  for (const args of [[], ['--smoke'], ['a', 'a'], ['../a'], ['--all'], ['--run', 'x'], ['x', '--smoke', '--desktop']])
    assert.throws(() => parseArgs(args));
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
  await assert.rejects(invoke(path.join(root, 'package.json'), 'cron-jobs'), /DEVKIT_PLUGINS_REPO/);
  assert.match(await invoke(path.join(root, 'package.json'), '--if-changed'), /跳过插件联调/);
});

// Opt in because normal host builds and tests do not require the plugin checkout.
test('joint checkout loads new slots and changed source at the same version', {
  skip: process.env.DEVKIT_TEST_CROSS_REPO !== '1',
}, async t => {
  const source = path.resolve(process.env.DEVKIT_PLUGINS_REPO || path.join(root, '../DevKit-Plugins'));
  const repo = await mkdtemp(path.join(tmpdir(), 'DevKit 联调 '));
  t.after(() => rm(repo, { recursive: true, force: true, maxRetries: 4 }));
  for (const name of ['scripts', 'registry', 'sdk', 'package.json', 'plugins/cron-jobs', 'plugins/mermaid',
    'plugins/project-todos', 'plugins/ssh-node', 'plugins/task-search/build.mjs', 'plugins/task-search/plugin.json'])
    await cp(path.join(source, name), path.join(repo, name), { recursive: true });
  await symlink(path.join(source, 'node_modules'), path.join(repo, 'node_modules'), 'junction');
  const git = (...args) => execute('git', args, { cwd: repo, windowsHide: true });
  await git('init', '-q');
  await git('add', 'plugins/');
  await git('-c', 'user.name=DevKit Tests', '-c', 'user.email=devkit@example.invalid',
    '-c', 'commit.gpgSign=false', 'commit', '-qm', 'base');
  assert.match(await invoke(repo, '--if-changed'), /没有待提交/);
  for (const id of ['demo-upper', 'demo-panel'])
    await cp(path.join(source, 'examples', id), path.join(repo, 'plugins', id), { recursive: true });
  const tool = path.join(repo, 'plugins/demo-upper/tool.ts');
  const run = () => invoke(repo, 'demo-upper', '--run', 'demo-upper', 'Hello');
  const first = await run();
  assert.match(first, /demo-upper → HELLO/);
  await writeFile(tool, (await readFile(tool, 'utf8')).replace('toUpperCase()', 'toLowerCase()'));
  const second = await run();
  assert.match(second, /demo-upper → hello/);
  const hash = output => output.match(/SHA-256 ([a-f0-9]{64})/)[1];
  assert.notEqual(hash(first), hash(second));
  const panel = path.join(repo, 'plugins/cron-jobs/src/CronJobsWorkspace.tsx');
  await writeFile(panel, (await readFile(panel, 'utf8')).replace('定时任务调度中心', '联调计划测试'));
  const automatic = await invoke(repo, '--if-changed');
  for (const id of ['cron-jobs', 'demo-upper', 'demo-panel']) assert.ok(automatic.includes('已启用 ' + id + '@'));
  assert.match(automatic, new RegExp(hash(second)));
  const ui = process.env.DEVKIT_TEST_CROSS_REPO_UI === '1';
  if (ui) {
    const file = path.join(repo, 'plugins/demo-panel/plugin.json');
    const spec = JSON.parse(await readFile(file, 'utf8'));
    spec.desktop = [{ group: 'workspaces', id: 'demo-panel', component: 'DemoPanel',
      name: '参数联调面板', commands: ['检查参数'] }];
    await writeFile(file, JSON.stringify(spec));
    await writeFile(path.join(repo, 'plugins/demo-panel/src/DemoPanel.tsx'), `
    import { useEffect, useState } from 'react';
    export default function DemoPanel({ seed }) {
      const [last, setLast] = useState('');
      useEffect(() => {
        if (!seed) return;
        setLast(seed.text);
        seed.consume?.();
      }, [seed]);
      const [failed, setFailed] = useState(false);
      if (failed) throw Error('Injected plugin render failure');
      return <section>Hello, DevKit!<output>{last}</output><button data-fail-panel onClick={() => setFailed(true)}>测试渲染故障</button></section>;
    }
    `);
  }
  const output = await invoke(repo, ...(ui ? ['--smoke'] : []), '--changed');
  for (const id of ['cron-jobs', 'demo-upper', 'demo-panel']) assert.ok(output.includes('已启用 ' + id + '@'));
  if (ui) {
    assert.match(output, /联调计划测试/);
    assert.match(output, /Hello, DevKit!/);
    assert.match(output, /动态命令带入和停用清理通过/);
    assert.match(output, /插件渲染隔离、重试、草稿恢复及一次性总览输入通过/);
    assert.match(output, /demo-upper · 已运行/);
    for (const id of ['cron-jobs', 'demo-panel', 'demo-upper'])
      assert.ok(output.includes(id + ' · 390px 和 1360px 下均可见且无横向溢出'), id);
  }
  await writeFile(tool, 'invalid source %');
  await assert.rejects(invoke(repo, '--if-changed'), /插件构建失败/);
});
