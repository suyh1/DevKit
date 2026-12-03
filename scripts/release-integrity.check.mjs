import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, symlink, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cp } from 'node:fs/promises';
import { buildFingerprint, checkNativeBinary, checkReleaseDirectory, receiptSchema, releaseTargets, runtime, sha256, validateIdentity } from './release-integrity.mjs';
import { cleanArtifacts } from './clean-artifacts.mjs';
import { root } from './desktop-files.mjs';

const version = '1.4.0-rust.1';
const build = sha256('native source');

test('the four supported releases require a checked native receipt and exact installer bytes', () => {
  assert.deepEqual(releaseTargets(version).map(t => t.folder), ['windows-x64', 'linux-x64', 'linux-arm64', 'macos-arm64']);
  for (const target of releaseTargets(version)) {
    const buf = Buffer.alloc(1024);
    if (target.format === 'deb') buf.write('!<arch>\n');
    else if (target.format === 'nsis') buf.write('MZ');
    else buf.write('koly', buf.length - 512);
    const id = { ...target, version, runtime, schema: receiptSchema, executableSha256: sha256('executable'), bytes: buf.length, sha256: sha256(buf), buildSha256: build };
    validateIdentity(id, target, version, buf, build);
    const legacy = { ...id, electron: '45.0.0' }; delete legacy.schema; delete legacy.runtime;
    assert.throws(() => validateIdentity(legacy, target, version, buf, build), /native package identity/);
    for (const change of [{ electron: '45.0.0' }, { runtime: 'devkit-desktop' }, { executableSha256: null }, { triple: '' }, { arch: '' }, { version: '1.3.0' }, { name: '../wrong.deb' }, { format: 'dir' }, { buildSha256: 'old' }, { bytes: 0 }, { sha256: 'corrupted' }]) {
      assert.throws(() => validateIdentity({ ...id, ...change }, target, version, buf, build));
    }
    assert.throws(() => validateIdentity(id, target, version, Buffer.concat([buf, buf]), build));
    const invalid = Buffer.alloc(buf.length);
    assert.throws(() => validateIdentity({ ...id, sha256: sha256(invalid) }, target, version, invalid, build), /installer format/);
  }
  for (const bad of ['../1.0.0', '1.0', '1.0.0-rust.0']) assert.throws(() => releaseTargets(bad));
});

test('the four native binaries must have the right executable and machine headers', () => {
  const targets = releaseTargets(version);
  const samples = targets.map(t => {
    const b = Buffer.alloc(128);
    if (t.platform === 'win32') { b.write('MZ'); b.writeUInt32LE(64, 60); b.write('PE', 64); b.writeUInt16LE(0x8664, 68); b.writeUInt16LE(0x20b, 88); }
    else if (t.platform === 'linux') { b.set([127, 69, 76, 70, 2, 1]); b.writeUInt16LE(3, 16); b.writeUInt16LE(t.arch === 'x64' ? 62 : 183, 18); }
    else { b.writeUInt32LE(0xfeedfacf); b.writeUInt32LE(0x0100000c, 4); b.writeUInt32LE(2, 12); }
    return b;
  });
  targets.forEach((t, i) => {
    checkNativeBinary(samples[i], t);
    samples.filter((_, j) => j !== i).forEach(b => assert.throws(() => checkNativeBinary(b, t)));
    assert.throws(() => checkNativeBinary(Buffer.alloc(0), t));
  });
});

async function sourceFixture(t) {
  const fixture = await mkdtemp(path.join(tmpdir(), 'devkit-fingerprint-'));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  for (const name of ['scripts/package-desktop.mjs', 'scripts/desktop-files.mjs', 'scripts/release-integrity.mjs', 'rust/packaging', 'rust/ui-home/LICENSE-lucide', 'LICENSE', 'README.md', 'build/icons', 'rust/native-workbench/Cargo.toml', 'rust/native-workbench/Cargo.lock', 'rust/native-workbench/src', 'rust/text-tools/Cargo.toml', 'rust/text-tools/src']) await cp(path.join(root, name), path.join(fixture, name), { recursive: true });
  for (const name of ['src', 'shared', 'server', 'dist']) await mkdir(path.join(fixture, name));
  return fixture;
}

test('fingerprint follows the locked Rust app and embedded styles, not the separate Node service or dist', async t => {
  const fixture = await sourceFixture(t);
  const css = path.join(fixture, 'src/styles.css'); await writeFile(css, 'a {}');
  const initial = await buildFingerprint(fixture);
  await writeFile(path.join(fixture, 'server/start.mjs'), 'changed'); await writeFile(path.join(fixture, 'dist/index.html'), 'changed');
  assert.equal(await buildFingerprint(fixture), initial);
  await writeFile(css, 'b {}'); assert.notEqual(await buildFingerprint(fixture), initial);
  await writeFile(css, 'a {}'); await writeFile(path.join(fixture, 'rust/native-workbench/src/main.rs'), 'changed');
  assert.notEqual(await buildFingerprint(fixture), initial);
});

test('collect-only validates every target before aggregation; verify checks release receipts and current sources', async t => {
  const dir = await sourceFixture(t), targets = releaseTargets(version), buildSha256 = await buildFingerprint(dir);
  for (const name of ['package-all.mjs', 'verify-release.mjs', 'clean-artifacts.mjs']) await cp(path.join(root, 'scripts', name), path.join(dir, 'scripts', name));
  // The README hook itself is exercised by test:docs. Use no third-party tools or real installers in this fixture.
  await writeFile(path.join(dir, 'scripts/update-readme.mjs'), 'export function updateReadme(){} export function copyReadme(){}');
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ version }));
  const out = path.join(dir, `artifacts/release-${version}`), sidecars = [];
  for (const target of targets) {
    const folder = path.join(dir, 'artifacts', target.folder); await mkdir(folder, { recursive: true });
    const bytes = Buffer.alloc(512); bytes.write(({ deb: '!<arch>\n', nsis: 'MZ', dmg: 'koly' })[target.format]);
    const filename = path.join(folder, target.name);
    const receipt = { schema: receiptSchema, runtime, ...target, version, sha256: sha256(bytes), bytes: bytes.length, executableSha256: sha256('rust'), buildSha256 };
    await writeFile(filename, bytes); await writeFile(`${filename}.build.json`, JSON.stringify(receipt));
    sidecars.push([`${filename}.build.json`, receipt]);
  }
  const run = (...args) => execFileSync(process.execPath, args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
  const [last, native] = sidecars.at(-1);
  await writeFile(last, JSON.stringify({ ...native, runtime: undefined, electron: 'old' }));
  assert.throws(() => run('scripts/package-all.mjs', '--collect-only'), /Wrong native package identity/);
  await assert.rejects(readFile(path.join(out, targets[0].name)), { code: 'ENOENT' });
  await writeFile(last, JSON.stringify(native));
  run('scripts/package-all.mjs'); run('scripts/package-all.mjs', '--collect-only'); run('scripts/verify-release.mjs');
  await writeFile(path.join(out, 'stale-electron.deb'), 'old');
  assert.throws(() => run('scripts/verify-release.mjs'), /Unexpected release entry/);
  await rm(path.join(out, 'stale-electron.deb'));
  await writeFile(path.join(dir, 'rust/native-workbench/src/main.rs'), 'new source');
  assert.throws(() => run('scripts/package-all.mjs', '--collect-only'), /Stale or incomplete native build/);
  assert.throws(() => run('scripts/verify-release.mjs'), /Not a current native release/);
});

test('the collector rejects old unpacked runtimes and unknown installers without deleting them', async t => {
  const fixture = await mkdtemp(path.join(tmpdir(), 'devkit-release-entries-'));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  await writeFile(path.join(fixture, `DevKit_ProjectCenter_${version}_node24.zip`), 'separate service');
  await checkReleaseDirectory(fixture, version);
  const old = path.join(fixture, 'DevKit-win32-x64'); await mkdir(old);
  await assert.rejects(checkReleaseDirectory(fixture, version), /DevKit-win32-x64/);
  await rm(old, { recursive: true }); await writeFile(path.join(fixture, 'old.exe'), 'do not delete');
  await assert.rejects(checkReleaseDirectory(fixture, version), /old.exe/);
  assert.equal(await readFile(path.join(fixture, 'old.exe'), 'utf8'), 'do not delete');
});

test('target checksum regeneration never indexes a retained Electron installer', async t => {
  const fixture = await mkdtemp(path.join(tmpdir(), 'devkit-checksums-'));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const folder = path.join(fixture, 'artifacts/windows-x64'); await mkdir(folder, { recursive: true });
  const current = releaseTargets(version)[0], old = releaseTargets('1.3.0')[0], bytes = Buffer.from('MZ-fixture');
  for (const target of [current, old]) await writeFile(path.join(folder, target.name), bytes);
  await writeFile(path.join(folder, `${current.name}.build.json`), JSON.stringify({ ...current, schema: receiptSchema, runtime, version, buildSha256: build, executableSha256: sha256('rust'), sha256: sha256(bytes), bytes: bytes.length }));
  await writeFile(path.join(folder, `${old.name}.build.json`), JSON.stringify({ ...old, electron: '45.0.0' }));
  await cleanArtifacts({ directory: fixture });
  assert.equal(await readFile(path.join(folder, 'SHA256SUMS'), 'utf8'), `${sha256(bytes)}  ${current.name}\n`);
  assert.deepEqual(await readFile(path.join(folder, old.name)), bytes);
});

test('artifact cleanup keeps the two newest versions and removes only managed outputs', async () => {
  const temp = await realpath(tmpdir());
  const fixture = await mkdtemp(path.join(temp, 'devkit-artifact-check-'));
  const artifacts = path.join(fixture, 'artifacts');
  async function put(relative, content = relative) {
    const filename = path.join(artifacts, relative);
    await mkdir(path.dirname(filename), { recursive: true });
    await writeFile(filename, content);
    return filename;
  }
  try {
    const recent = await put('release-1.10.0/DevKit_1.10.0_x64-setup.exe', 'current binary');
    await put('release-1.10.0/DevKit_1.10.0_x64-setup.exe.build.json', 'current receipt');
    const previous = await put('linux-arm64/DevKit_1.9.0-1_arm64.deb');
    const oldMac = await put('macos-arm64/DevKit_1.9.0_arm64.dmg');
    const recentMac = await put('macos-arm64/DevKit_1.10.0_arm64.dmg', 'current dmg');
    const prerelease = await put('release-1.10.0-rc.1/DevKit_ProjectCenter_1.10.0-rc.1_node24.zip');
    const old = await put('release-1.8.0/DevKit_ProjectCenter_1.8.0_node24.zip');
    const oldBackup = await put('previous-release-1.8.0-20261117-130000/DevKit_ProjectCenter_1.8.0_node24.zip');
    const duplicate = await put('windows-x64/DevKit_1.10.0_x64-setup.exe', 'current binary');
    await put('windows-x64/DevKit_1.10.0_x64-setup.exe.build.json', 'current receipt');
    const unrelated = await put('windows-x64/custom-tools.exe');
    const unknownReleaseFile = await put('release-1.4.0/my-notes.txt');
    const portableData = await put('release-1.3.0/DevKit-win32-x64/configs/projects.json');
    const work = await put('desktop-runtime/DevKit-win32-x64/resources/app.asar');
    const testData = await put('project-server-check-AbC789/first/configs/projects.json');
    const unrecognizedVersion = await put('release-99.0.0/notes.txt');
    const options = { directory: fixture, includeWork: true, deduplicate: true };
    const preview = await cleanArtifacts({ ...options, dryRun: true });
    assert.deepEqual(preview.kept, ['1.10.0', '1.10.0-rc.1']);
    await readFile(old);
    const result = await cleanArtifacts(options);
    assert.deepEqual(result, preview);
    for (const filename of [previous, oldMac, old, oldBackup, duplicate, work, testData]) {
      await assert.rejects(readFile(filename), { code: 'ENOENT' });
    }
    for (const filename of [recent, recentMac, prerelease, unrelated, unknownReleaseFile, portableData, unrecognizedVersion]) await readFile(filename);
    assert.deepEqual((await cleanArtifacts(options)).removed, []);

    const linked = path.join(fixture, 'linked-project');
    await mkdir(linked);
    await symlink(artifacts, path.join(linked, 'artifacts'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(cleanArtifacts({ directory: linked }), /Unsafe artifacts directory/);
  } finally {
    const resolved = await realpath(fixture);
    assert.equal(path.relative(temp, path.dirname(resolved)), '');
    assert.ok(path.basename(resolved).startsWith('devkit-artifact-check-'));
    await rm(fixture, { recursive: true, force: true });
  }
});
