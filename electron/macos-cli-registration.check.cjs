const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, writeFile, rm, chmod, symlink } = require('node:fs/promises');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { execFileSync } = require('node:child_process');
const test = require('node:test');
const { registerMacCli } = require('./macos-cli-registration.cjs');

test('register the Mac launcher once and preserve other commands and shell settings', {
  skip: process.platform === 'win32',
}, async t => {
  const home = await mkdtemp(path.join(tmpdir(), 'devkit cli-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const resources = path.join(home, "DevKit's App.app/Contents/Resources");
  const launcher = path.join(resources, 'bin/devkit');
  await mkdir(path.dirname(launcher), { recursive: true });
  await writeFile(launcher, '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
  const input = { resources, home, env: { PATH: '' }, shell: '/bin/zsh' };
  const profile = path.join(home, '.zprofile');
  await writeFile(profile, 'export KEEP=ok\n');
  const first = await registerMacCli(input);
  assert.equal(first.installed, true, first.message);
  assert.equal(execFileSync(first.path, ['plugin', 'import', 'a b'], { encoding: 'utf8' }), 'plugin\nimport\na b\n');
  await registerMacCli(input);
  const text = await readFile(profile, 'utf8');
  assert.match(text, /^export KEEP=ok/);
  assert.equal(text.match(/# DevKit command/g).length, 1);
  await writeFile(first.path, 'existing command');
  assert.equal((await registerMacCli(input)).installed, false);
  assert.equal(await readFile(first.path, 'utf8'), 'existing command');
  await rm(first.path);
  await rm(profile);
  await symlink(path.join(home, '.zshrc'), profile);
  assert.equal((await registerMacCli(input)).installed, false);
  await chmod(launcher, 0o600);
  assert.equal((await registerMacCli(input)).installed, false);
  assert.equal((await registerMacCli({ ...input, resources: '/Volumes/DevKit/DevKit.app/Contents/Resources' })).installed, false);
});
