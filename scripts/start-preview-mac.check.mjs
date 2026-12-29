import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('Mac shell and Finder launchers build from the checkout and install only when needed',
  { skip: process.platform === 'win32' }, async t => {
    const home = await mkdtemp(path.join(tmpdir(), 'devkit-mac-'));
    t.after(() => rm(home, { recursive: true, force: true }));
    const repo = path.join(home, 'DevKit 源码');
    await mkdir(repo);
    for (const name of ['start-preview-mac.sh', 'start-preview-mac.command']) {
      await copyFile(new URL('../' + name, import.meta.url), path.join(repo, name));
    }

    // Exercise the real Node probes on Linux CI without installing packages or opening Electron.
    await symlink(process.execPath, path.join(home, 'node'));
    await writeFile(path.join(home, 'mac.cjs'), `
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      Object.defineProperty(process, 'arch', { value: process.env.TEST_ARCH });
    `);
    await writeFile(path.join(home, 'npm'), `#!/bin/bash
echo "$*" >> calls
if [ "$1" = ci ]; then
  for name in vite typescript fuse.js electron; do
    mkdir -p "node_modules/$name"
    echo 'throw Error("Do not load modules during dependency checks")' > "node_modules/$name/index.js"
  done
fi
`, { mode: 0o755 });
    const launch = (extension, arch = 'arm64') => spawnSync(path.join(repo, 'start-preview-mac.' + extension), {
      cwd: home, encoding: 'utf8', timeout: 10000,
      env: { HOME: home, PATH: home + ':/usr/bin:/bin', TEST_ARCH: arch, NODE_OPTIONS: '--require="' + path.join(home, 'mac.cjs') + '"' },
    });

    const unsupported = launch('command', 'x64');
    assert.equal(unsupported.status, 1);
    assert.match(unsupported.stderr, /Apple Silicon.*arm64/);
    for (const extension of ['sh', 'command']) {
      const result = launch(extension);
      assert.equal(result.status, 0, result.error?.message || result.stderr);
    }
    assert.equal(await readFile(path.join(repo, 'calls'), 'utf8'),
      'ci --include=dev\nrun desktop -- --preview\nrun desktop -- --preview\n');
  });
