import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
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

function findBash() {
  for (const candidate of [
    process.env.DEVKIT_BASH,
    'D:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files\\Git\\bin\\bash.exe',
    '/bin/bash',
    '/usr/bin/bash',
  ]) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return null;
}

function toPosix(filePath) {
  return process.platform === 'win32'
    ? '/' + filePath[0].toLowerCase() + filePath.slice(2).replace(/\\/g, '/')
    : filePath;
}

function copyLf(src, dest) {
  writeFileSync(dest, readFileSync(src, 'utf8').replace(/\r\n/g, '\n'), 'utf8');
}

function writeFakeUnixNode(binDir, fakeVersion) {
  mkdirSync(binDir, { recursive: true });
  const nodePath = path.join(binDir, 'node');
  const npmPath = path.join(binDir, 'npm');
  const realNode = toPosix(process.execPath);
  const nodeScript = [
    '#!/bin/sh',
    'if [ "$1" = "-e" ]; then',
    `  exec "${realNode}" -e "Object.defineProperty(process.versions, 'node', { value: '${fakeVersion}' }); $2"`,
    'fi',
    'if [ "$1" = "scripts/prepare-preview-rust.mjs" ]; then',
    '  echo "PREPARE_ARGS=$*" >> "$TEST_LOG"',
    '  exit 0',
    'fi',
    `echo "NODE_VER=${fakeVersion} ARGS=$*" >> "$TEST_LOG"`,
    'exit 0',
    '',
  ].join('\n');
  const npmScript = [
    '#!/bin/sh',
    `echo "NPM_VER=${fakeVersion} ARGS=$*" >> "$TEST_LOG"`,
    'exit 0',
    '',
  ].join('\n');
  writeFileSync(nodePath, nodeScript, 'utf8');
  writeFileSync(npmPath, npmScript, 'utf8');
  chmodSync(nodePath, 0o755);
  chmodSync(npmPath, 0o755);
}

test('Linux and macOS preview launchers enforce Node >=24.11.0 and find compatible nvm/candidate versions hermetically', t => {
  const bash = findBash();
  if (!bash) {
    t.skip('bash is not available in this environment');
    return;
  }
  for (const launcher of ['start-preview-linux.sh', 'start-preview-mac.command']) {
    const scratch = mkdtempSync(path.join(tmpdir(), 'devkit-sh-launcher-'));
    try {
      const work = path.join(scratch, 'repo');
      mkdirSync(path.join(work, 'scripts'), { recursive: true });
      const launcherPath = path.join(work, launcher);
      copyLf(path.join(root, launcher), launcherPath);
      copyLf(path.join(root, 'scripts', 'preview-unix.sh'), path.join(work, 'scripts', 'preview-unix.sh'));
      chmodSync(launcherPath, 0o755);

      // Hermetic PATH bin containing ONLY tar/unzip shims (never /bin, /usr/bin, /usr/local/bin, or /opt/homebrew/bin).
      const sysBin = path.join(scratch, 'sysbin');
      mkdirSync(sysBin, { recursive: true });
      for (const tool of ['tar', 'unzip']) {
        const p = path.join(sysBin, tool);
        writeFileSync(p, '#!/bin/sh\nexit 0\n', 'utf8');
        chmodSync(p, 0o755);
      }

      const runCase = ({ name, sysNodeVersion, extraNodeVersion, nvmVersions = {}, nvmDefault = '', extraArgs = [] }) => {
        const home = path.join(scratch, `home-${name}`);
        const nvmDir = path.join(home, '.nvm');
        const logFile = path.join(scratch, `log-${name}.txt`);
        const caseBin = path.join(scratch, `bin-${name}`);
        const extraBin = path.join(scratch, `extra-${name}`);
        mkdirSync(home, { recursive: true });
        mkdirSync(caseBin, { recursive: true });
        if (sysNodeVersion) writeFakeUnixNode(caseBin, sysNodeVersion);
        if (extraNodeVersion) writeFakeUnixNode(extraBin, extraNodeVersion);
        for (const [verDir, ver] of Object.entries(nvmVersions)) {
          writeFakeUnixNode(path.join(nvmDir, 'versions', 'node', verDir, 'bin'), ver);
        }
        if (nvmDefault) {
          mkdirSync(nvmDir, { recursive: true });
          const defaultBin = toPosix(path.join(nvmDir, 'versions', 'node', nvmDefault, 'bin'));
          writeFileSync(path.join(nvmDir, 'nvm.sh'), `nvm() { return 0; }\nPATH="${defaultBin}:$PATH"\n`, 'utf8');
        }
        const envPath = [toPosix(caseBin), toPosix(sysBin)].join(':');
        try {
          const stdout = execFileSync(bash, [toPosix(launcherPath), ...extraArgs], {
            cwd: work,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            env: {
              ...process.env,
              HOME: toPosix(home),
              NVM_DIR: toPosix(nvmDir),
              PATH: envPath,
              DEVKIT_PREVIEW_EXTRA_PATHS: extraNodeVersion ? toPosix(extraBin) : '',
              TEST_LOG: toPosix(logFile),
            },
          });
          const log = existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
          return { ok: true, stdout, stderr: '', log };
        } catch (error) {
          return {
            ok: false,
            stdout: String(error.stdout || ''),
            stderr: String(error.stderr || ''),
            log: existsSync(logFile) ? readFileSync(logFile, 'utf8') : '',
          };
        }
      };

      // Case 1: Old system node (24.10.0) + nvm has 24.10.0 and 24.14.1 (with nvm default stuck on 20.18.0) -> picks 24.14.1.
      const r1 = runCase({
        name: 'old-sys-with-nvm',
        sysNodeVersion: '24.10.0',
        nvmVersions: { 'v20.18.0': '20.18.0', 'v24.10.0': '24.10.0', 'v24.14.1': '24.14.1' },
        nvmDefault: 'v20.18.0',
        extraArgs: ['--rebuild-rust'],
      });
      assert.equal(r1.ok, true, `${launcher} old-sys-with-nvm failed: ${r1.stdout} ${r1.stderr}`);
      assert.match(r1.log, /NPM_VER=24\.14\.1 ARGS=run desktop -- --preview/);
      assert.match(r1.log, /PREPARE_ARGS=scripts\/prepare-preview-rust\.mjs --rebuild-rust/);

      // Case 2: Already-compatible system node (24.14.1) is preserved even when candidate/nvm are older.
      const r2 = runCase({
        name: 'already-good',
        sysNodeVersion: '24.14.1',
        extraNodeVersion: '20.18.0',
        nvmVersions: { 'v20.18.0': '20.18.0' },
        nvmDefault: 'v20.18.0',
      });
      assert.equal(r2.ok, true, `${launcher} already-good failed: ${r2.stdout} ${r2.stderr}`);
      assert.match(r2.log, /NPM_VER=24\.14\.1/);

      // Case 3: No system node, nvm has 24.11.0 (exact minimum) -> succeeds.
      const r3 = runCase({
        name: 'no-sys-nvm-min',
        sysNodeVersion: null,
        nvmVersions: { 'v24.11.0': '24.11.0' },
      });
      assert.equal(r3.ok, true, `${launcher} no-sys-nvm-min failed: ${r3.stdout} ${r3.stderr}`);
      assert.match(r3.log, /NPM_VER=24\.11\.0/);

      // Case 4: Old system node (24.10.0) falls back to compatible candidate bin directory (e.g. Homebrew/Volta).
      const r4 = runCase({
        name: 'old-sys-candidate-fallback',
        sysNodeVersion: '24.10.0',
        extraNodeVersion: '24.12.0',
      });
      assert.equal(r4.ok, true, `${launcher} old-sys-candidate-fallback failed: ${r4.stdout} ${r4.stderr}`);
      assert.match(r4.log, /NPM_VER=24\.12\.0/);

      // Case 5: No nvm, system node is 24.10.0 -> fails hermetically with unified 24.11.0 message.
      const r5 = runCase({
        name: 'no-nvm-too-old',
        sysNodeVersion: '24.10.0',
      });
      assert.equal(r5.ok, false);
      assert.match(`${r5.stdout}\n${r5.stderr}`, /24\.11\.0/);

      // Case 6: No system node and no nvm -> fails hermetically with unified 24.11.0 message.
      const r6 = runCase({
        name: 'no-node-at-all',
        sysNodeVersion: null,
      });
      assert.equal(r6.ok, false);
      assert.match(`${r6.stdout}\n${r6.stderr}`, /24\.11\.0/);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
});

test('Windows start-preview.cmd enforces Node >=24.11.0 and forwards Rust preview flags', t => {
  if (process.platform !== 'win32') {
    t.skip('Windows cmd.exe test runs on Windows');
    return;
  }
  const scratch = mkdtempSync(path.join(tmpdir(), 'devkit-cmd-launcher-'));
  try {
    const work = path.join(scratch, 'repo');
    mkdirSync(path.join(work, 'scripts'), { recursive: true });
    copyFileSync(path.join(root, 'start-preview.cmd'), path.join(work, 'start-preview.cmd'));

    const runWin = (fakeVersion, extraArgs = []) => {
      const binDir = path.join(scratch, `bin-${fakeVersion.replace(/\./g, '_')}`);
      const logFile = path.join(scratch, `log-${fakeVersion.replace(/\./g, '_')}.txt`);
      mkdirSync(binDir, { recursive: true });
      const shimJs = path.join(binDir, 'node-shim.cjs');
      writeFileSync(shimJs, [
        `const fs = require('node:fs');`,
        `const args = process.argv.slice(2);`,
        `if (args[0] === '-e') {`,
        `  Object.defineProperty(process.versions, 'node', { value: ${JSON.stringify(fakeVersion)} });`,
        `  eval(args[1]);`,
        `  process.exit(0);`,
        `}`,
        `if (args[0] && args[0].includes('prepare-preview-rust.mjs')) {`,
        `  fs.appendFileSync(process.env.TEST_LOG, 'PREPARE=' + args.join(' ') + '\\n');`,
        `  process.exit(0);`,
        `}`,
        `process.exit(0);`,
      ].join('\n'));
      writeFileSync(path.join(binDir, 'node.cmd'), `@echo off\r\n"${process.execPath}" "${shimJs}" %*\r\n`);
      writeFileSync(path.join(binDir, 'npm.cmd'), `@echo off\r\necho NPM=%*>>"%TEST_LOG%"\r\nexit /b 0\r\n`);
      try {
        const stdout = execFileSync('cmd.exe', ['/d', '/c', path.join(work, 'start-preview.cmd'), ...extraArgs], {
          cwd: work,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            PATH: `${binDir};${process.env.SystemRoot}\\System32`,
            DEVKIT_PREVIEW_NO_PAUSE: '1',
            TEST_LOG: logFile,
          },
        });
        const log = existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
        return { ok: true, stdout, stderr: '', log };
      } catch (error) {
        return { ok: false, stdout: String(error.stdout || ''), stderr: String(error.stderr || ''), log: '' };
      }
    };

    const tooOld = runWin('24.10.9');
    assert.equal(tooOld.ok, false);
    assert.match(`${tooOld.stdout}\n${tooOld.stderr}`, /24\.11\.0/);

    const okMin = runWin('24.11.0', ['--rebuild-rust']);
    assert.equal(okMin.ok, true, `start-preview.cmd 24.11.0 failed: ${okMin.stdout} ${okMin.stderr}`);
    assert.match(okMin.log, /PREPARE=scripts\\prepare-preview-rust\.mjs --rebuild-rust/);
    assert.match(okMin.log, /NPM=run desktop -- --preview/);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
