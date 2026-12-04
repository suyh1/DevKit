import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkRustToolchain,
  findStaleRustModules,
  lockedWasmBindgenVersion,
  preparePreviewRust,
  shippedRustModules,
} from './prepare-preview-rust.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

function makeMockRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), 'devkit-preview-rust-'));
  mkdirSync(path.join(dir, 'rust'), { recursive: true });
  copyFileSync(path.join(root, 'rust', 'Cargo.lock'), path.join(dir, 'rust', 'Cargo.lock'));
  writeFileSync(path.join(dir, 'rust', 'Cargo.toml'), '[workspace]\n');
  for (const mod of shippedRustModules) {
    for (const input of mod.inputs) {
      const target = input.endsWith('.rs') || input.endsWith('.toml') ? input : path.join(input, 'lib.rs');
      mkdirSync(path.dirname(path.join(dir, target)), { recursive: true });
      writeFileSync(path.join(dir, target), '// rust\n');
    }
    for (const output of mod.outputs) {
      mkdirSync(path.dirname(path.join(dir, output)), { recursive: true });
      writeFileSync(path.join(dir, output), 'wasm');
    }
  }
  return dir;
}

test('prepare-preview-rust allows a clean checkout without Rust installed', () => {
  const dir = makeMockRepo();
  try {
    const result = preparePreviewRust({ rootDir: dir, argv: [], env: {}, dirtyPaths: [] });
    assert.deepEqual(result, { help: false, rebuilt: false, stale: [] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('prepare-preview-rust handles edited and deleted Rust files, exact wasm-bindgen version, and rebuilds', () => {
  const dir = makeMockRepo();
  try {
    const rsFile = path.join(dir, 'rust', 'tools', 'src', 'lib.rs');
    const wasmFiles = ['src/wasm/tools.js', 'src/wasm/tools.d.ts', 'src/wasm/tools_bg.wasm'].map(f => path.join(dir, f));
    const oldTime = new Date(Date.now() - 20_000);
    const editTime = new Date(Date.now() - 10_000);
    for (const file of wasmFiles) utimesSync(file, oldTime, oldTime);
    utimesSync(rsFile, editTime, editTime);

    assert.equal(findStaleRustModules(dir, ['rust/tools/src/lib.rs']).length, 1);
    assert.throws(
      () => preparePreviewRust({ rootDir: dir, argv: [], env: {}, dirtyPaths: ['rust/tools/src/lib.rs'] }),
      /--rebuild-rust/,
    );

    const warnings = [];
    const allowed = preparePreviewRust({
      rootDir: dir,
      argv: ['--allow-stale-wasm'],
      env: {},
      dirtyPaths: ['rust/tools/src/lib.rs'],
      warn: msg => warnings.push(msg),
    });
    assert.equal(allowed.allowed, true);
    assert.match(warnings.join('\n'), /tools/);

    // Deleting a Rust source file marks the module stale until Wasm is rebuilt,
    // and rebuilding afterwards clears staleness without requiring a commit first.
    const extraFile = path.join(dir, 'rust', 'tools', 'src', 'obsolete.rs');
    writeFileSync(extraFile, '// temporary\n');
    for (const file of wasmFiles) utimesSync(file, oldTime, oldTime);
    rmSync(extraFile);
    utimesSync(path.dirname(extraFile), editTime, editTime);
    assert.equal(findStaleRustModules(dir, ['rust/tools/src/obsolete.rs']).length, 1);

    const rebuiltTime = new Date(Date.now() + 5_000);
    for (const file of wasmFiles) utimesSync(file, rebuiltTime, rebuiltTime);
    assert.deepEqual(findStaleRustModules(dir, ['rust/tools/src/obsolete.rs']), []);
    assert.deepEqual(findStaleRustModules(dir, ['rust/tools/src/lib.rs']), []);

    // Explicit --rebuild-rust invokes scripts/build-rust.mjs when toolchain matches Cargo.lock.
    const expectedBindgen = lockedWasmBindgenVersion(dir);
    assert.ok(expectedBindgen);
    const calls = [];
    const rebuilt = preparePreviewRust({
      rootDir: dir,
      argv: ['--rebuild-rust'],
      env: {},
      log: () => {},
      exec(cmd, args) {
        calls.push([cmd, args]);
        if (cmd === 'wasm-bindgen') return `wasm-bindgen ${expectedBindgen}\n`;
        return '';
      },
    });
    assert.equal(rebuilt.rebuilt, true);
    assert.ok(calls.some(([, args]) => args.some(a => String(a).endsWith('build-rust.mjs'))));

    // Exact version match rejects prefix collisions (e.g. 0.2.1300 or 0.2.130-rc.1 against 0.2.130).
    for (const badVersion of [`${expectedBindgen}0`, `${expectedBindgen}-rc.1`, '0.2.99']) {
      assert.throws(
        () => checkRustToolchain(dir, cmd => (cmd === 'wasm-bindgen' ? `wasm-bindgen ${badVersion}\n` : '')),
        new RegExp(expectedBindgen.replace(/\./g, '\\.')),
        `expected ${badVersion} to be rejected`,
      );
    }

    // Missing shipped .wasm artifact cannot be bypassed with --allow-stale-wasm.
    rmSync(wasmFiles[2]);
    assert.throws(
      () => preparePreviewRust({ rootDir: dir, argv: ['--allow-stale-wasm'], env: {}, dirtyPaths: [] }),
      /Missing shipped Rust\/Wasm artifacts/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const nativeArgs = ['run', '--release', '--locked', '--manifest-path', 'rust/native-workbench/Cargo.toml', '--'];
const binPath = value => process.platform === 'win32' ? `/${value[0].toLowerCase()}${value.slice(2).replaceAll('\\', '/')}` : value;

// Run the actual launchers from outside the checkout. Hermetic PATH contains only a
// Cargo stand-in: neither the default case nor a regression can open a desktop window.
function launcherCases(t, launcher, makeRun) {
  const tmp = mkdtempSync(path.join(tmpdir(), 'devkit source preview-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const repo = path.join(tmp, 'repo with spaces'), bin = path.join(tmp, 'bin');
  mkdirSync(path.join(repo, 'scripts'), { recursive: true });
  mkdirSync(bin);
  copyFileSync(path.join(root, launcher), path.join(repo, launcher));
  copyFileSync(path.join(root, 'scripts/preview-unix.sh'), path.join(repo, 'scripts/preview-unix.sh'));
  const { run, installCargo } = makeRun(tmp, repo, bin);
  const missing = run([]);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /requires Cargo on PATH/);
  installCargo();
  for (const args of [[], ['--self-check']]) {
    const result = run(args);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split(/\r?\n/), ['STUB', ...nativeArgs, ...args]);
  }
  for (const args of [['--native'], ['--allow-stale-wasm'], ['--self-check', '--other']]) {
    const result = run(args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Usage: start-preview/);
    assert.doesNotMatch(result.stdout, /STUB/);
  }
  assert.notEqual(run(['--self-check'], '17').status, 0, 'Cargo failure must propagate');
}

const bash = [process.env.DEVKIT_BASH, 'D:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/bin/bash.exe', '/bin/bash', '/usr/bin/bash'].find(p => p && existsSync(p));
for (const launcher of ['start-preview-linux.sh', 'start-preview-mac.command']) {
  test(`${launcher} builds only the locked native crate`, { skip: !bash && 'bash unavailable' }, t => {
    launcherCases(t, launcher, (tmp, repo, bin) => ({
      run: (args, code = '0') => spawnSync(bash, [binPath(path.join(repo, launcher)), ...args], {
        cwd: tmp, stdio: 'pipe', encoding: 'utf8', windowsHide: true,
        env: { PATH: binPath(bin), HOME: binPath(tmp), REPO: binPath(repo), CODE: code, SystemRoot: process.env.SystemRoot },
      }),
      installCargo: () => writeFileSync(path.join(bin, 'cargo'), '#!/bin/sh\n[ "$PWD" = "$REPO" ] || exit 99\nprintf "%s\\n" STUB "$@"\nexit "$CODE"\n', { mode: 0o755 }),
    }));
  });
}

test('start-preview.cmd builds only the locked native crate', { skip: process.platform !== 'win32' }, t => {
  launcherCases(t, 'start-preview.cmd', (tmp, repo, bin) => ({
    run: (args, code = '0') => spawnSync(process.env.ComSpec, ['/d', '/c', `call "%LAUNCHER%" ${args.join(' ')}`], {
      cwd: tmp, stdio: 'pipe', encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true,
      env: { ...process.env, PATH: `${bin};${process.env.SystemRoot}\\System32`, LAUNCHER: path.join(repo, 'start-preview.cmd'),
        DEVKIT_PREVIEW_NO_PAUSE: '1', REPO: repo, CODE: code, NODE_OPTIONS: `--require="${path.join(tmp, 'shim.cjs').replaceAll('\\', '/')}"` },
    }),
    installCargo: () => {
      const exe = path.join(bin, 'cargo.exe');
      try { linkSync(process.execPath, exe); } catch { copyFileSync(process.execPath, exe); }
      // Node treats the first positional argument as a script and resolves it against cwd.
      writeFileSync(path.join(tmp, 'shim.cjs'), `if (process.cwd() !== process.env.REPO) process.exit(99);\nconsole.log(['STUB', require('node:path').relative(process.cwd(), process.argv[1]), ...process.argv.slice(2)].join('\\n')); process.exit(Number(process.env.CODE));\n`);
    },
  }));
});

test('desktop npm scripts, dependency lock, and product entries exclude the retired runtime', () => {
  const read = file => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
  const manifest = read('package.json'), packages = read('package-lock.json').packages;
  assert.deepEqual(packages[''].devDependencies, manifest.devDependencies);
  assert.ok(!Object.keys(packages).some(name => /(?:^|\/)(?:electron(?:$|-builder)|@electron\/)/.test(name)));
  assert.equal(manifest.scripts.desktop, 'cargo ' + nativeArgs.join(' '));
  assert.equal(manifest.scripts.dev, 'npm run desktop --');
  assert.equal(manifest.scripts.preview, 'npm run desktop --');
  assert.equal(manifest.scripts['test:desktop'], 'npm run desktop -- --self-check');
  assert.ok(!Object.hasOwn(manifest.scripts, 'test:electron'));
  for (const file of ['electron/main.cjs', 'electron/preload.cjs', 'scripts/start-desktop.mjs', 'scripts/smoke-desktop.mjs', 'index.html', 'src/main.tsx']) {
    assert.equal(existsSync(path.join(root, file)), false, file);
  }
});
