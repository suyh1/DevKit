// Exercise installed launchers in a private working directory, without a display
// or a real profile. Windows uses only fixed test arguments in the batch command.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const launcher = path.resolve(process.argv[2]);
const dir = await mkdtemp(path.join(tmpdir(), 'DevKit 检查 '));
const env = { ...process.env, DEVKIT_PREVIEW_PROFILE: path.join(dir, 'profile'), DEVKIT_LAUNCHER: launcher };
delete env.DISPLAY;
delete env.WAYLAND_DISPLAY;
delete env.ELECTRON_RUN_AS_NODE;
const options = { env, cwd: dir, windowsHide: true, timeout: 20000 };
function command(args) {
  if (process.platform !== 'win32') return [launcher, ['offline', ...args]];
  const line = ['"%DEVKIT_LAUNCHER%"', 'offline', ...args.map(arg => '"' + arg + '"')].join(' ');
  return [process.env.ComSpec, ['/d', '/s', '/c', '"' + line + '"']];
}
if (process.platform === 'win32') options.windowsVerbatimArguments = true;
function run(args, code, input = '') {
  const { stdout, stderr, status, error } = spawnSync(...command(args), { ...options, encoding: 'utf8', input });
  assert.ifError(error);
  assert.equal(status, code, JSON.stringify({ args, stderr, stdout }));
  assert.equal(stderr, '');
  assert.doesNotMatch(stdout, /PRIVATE_EXAMPLE/);
  return JSON.parse(stdout);
}
try {
  const ids = run(['list'], 0).checks;
  assert.deepEqual(ids, ['schema', 'i18n-diff', 'openapi-diff']);
  for (const id of ids) {
    const example = run(['example', id], 0);
    assert.equal(run(['check', id, '-'], 0, JSON.stringify(example)).count, 0);
    if (id === 'schema') example.sample = 'PRIVATE_EXAMPLE';
    else example.target = id === 'i18n-diff' ? { title: 'PRIVATE_EXAMPLE' } : { openapi: '3.0.3', paths: {} };
    assert.deepEqual(run(['check', id], 1, JSON.stringify(example)), {
      version: 1, code: 1, status: 'fail', check: id, count: 1,
      unit: id === 'schema' ? 'sample' : id === 'i18n-diff' ? 'key' : 'operation',
    });
  }
  const file = '输入 数据.json';
  await writeFile(path.join(dir, file), JSON.stringify({ schema: true, sample: 'PRIVATE_EXAMPLE' }));
  assert.equal(run(['check', 'schema', file], 0).version, 1);
  assert.equal(run(['check', 'schema', '-'], 2, 'PRIVATE_EXAMPLE').reason, 'invalid_input');
  // A pipe that never delivers EOF must time out without printing its content.
  const child = spawn(...command(['check', 'schema', '-']), options);
  const output = [];
  child.stdout.on('data', chunk => output.push(chunk));
  child.stdin.write('PRIVATE_EXAMPLE');
  const [code] = await once(child, 'close');
  assert.equal(code, 3);
  assert.deepEqual(JSON.parse(Buffer.concat(output)), { version: 1, code: 3, status: 'error', reason: 'timeout' });
  assert.deepEqual(await readdir(dir), [file]);
  console.log('Installed offline CLI passed three checks, Unicode paths, pipes, privacy and exit codes 0–3.');
} finally {
  await rm(dir, { recursive: true, force: true });
}
