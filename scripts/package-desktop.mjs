import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { artifactDirectory, plainPath, root } from './desktop-files.mjs';
import { buildFingerprint, checkNativeBinary, receiptSchema, releaseTargets, runtime, sha256, validateIdentity } from './release-integrity.mjs';
import { updateReadme } from './update-readme.mjs';
import { cleanArtifacts } from './clean-artifacts.mjs';

await updateReadme();
const { version } = JSON.parse(await readFile(path.join(root, 'package.json')));
const options = {};
for (const arg of process.argv.slice(2)) {
  const match = /^--(platform|arch|format)=([a-z0-9]+)$/.exec(arg);
  if (!match || match[1] in options) throw new Error(`Unsupported desktop package option: ${arg}`);
  options[match[1]] = match[2];
}
const target = releaseTargets(version).find(t => t.platform === (options.platform || process.platform) && t.arch === (options.arch || process.arch));
if (!target) throw new Error('Unsupported desktop target');
if (target.platform !== process.platform || target.arch !== process.arch) throw new Error(`Build ${target.folder} on a matching native host, not ${process.platform}-${process.arch}`);
if (options.format && options.format !== target.format) throw new Error(`Unsupported desktop package format: expected ${target.format}`);

const run = (cmd, args, options = {}) => execFileSync(cmd, args, { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 100 * 1024 * 1024, windowsHide: true, ...options });
const machine = run('rustc', ['-vV']).match(/^host: (\S+)/m)?.[1];
if (machine !== target.triple) throw new Error(`Native Rust toolchain ${target.triple} required; found ${machine}`);
const buildSha256 = await buildFingerprint(root);
const dir = await artifactDirectory(target.folder);
const scratch = await mkdtemp(path.join(await artifactDirectory(), 'desktop-package-'));
const payload = path.join(scratch, 'payload');
const image = path.join(scratch, target.name);
const docs = ['LICENSE', 'README.md', 'THIRD-PARTY.txt'];
const manifest = path.join(root, 'rust/native-workbench/Cargo.toml');

async function copy(src, dest, mode) {
  await mkdir(path.dirname(dest), { recursive: true });
  await copyFile(src, dest);
  if (mode) await chmod(dest, mode);
}

async function notices() {
  const metadata = JSON.parse(run('cargo', ['metadata', '--locked', '--format-version=1', '--filter-platform', machine, '--manifest-path', manifest]));
  assert.equal(metadata.packages.find(pkg => pkg.name === runtime && !pkg.source)?.version, version, 'Native desktop version must match package.json');
  const texts = [await readFile(path.join(root, 'rust/ui-home/LICENSE-lucide'), 'utf8')];
  for (const pkg of metadata.packages.filter(pkg => pkg.source)) {
    const source = path.dirname(pkg.manifest_path);
    texts.push(`${pkg.name} ${pkg.version}\n${pkg.repository || pkg.source}\n${pkg.license || ''}`);
    const files = (await readdir(source, { withFileTypes: true, recursive: true })).filter(f => f.isFile() && /^(?:licen[sc]e|copying|notice|ofl)(?:$|[._-])/i.test(f.name));
    for (const file of files) texts.push(await readFile(path.join(file.parentPath, file.name), 'utf8'));
    if (pkg.license_file) texts.push(await readFile(path.resolve(source, pkg.license_file), 'utf8'));
    // Git workspace members can inherit license files from their workspace root.
    if (!files.length && !pkg.license_file && pkg.source.startsWith('git+')) {
      const repo = run('git', ['-C', source, 'rev-parse', '--show-toplevel']).trim();
      for (const f of (await readdir(repo)).filter(n => /^licen[sc]e(?:$|[.-])/i.test(n))) texts.push(await readFile(path.join(repo, f), 'utf8'));
    }
  }
  await writeFile(path.join(payload, 'THIRD-PARTY.txt'), [...new Set(texts)].join('\n\n'));
}

async function verifyFiles(base, expected) {
  const entries = await readdir(base, { recursive: true, withFileTypes: true });
  const files = entries.filter(e => !e.isDirectory()).map(e => path.relative(base, path.join(e.parentPath, e.name)).split(path.sep).join('/'));
  assert.deepEqual(files.sort(), [...expected].sort(), 'Unrecognized or missing installer payload');
  for (const name of files) await plainPath(path.join(base, name));
}

async function makeWindows(binary) {
  const nsis = process.env.DEVKIT_MAKENSIS || path.join(process.env['ProgramFiles(x86)'], 'NSIS', 'makensis.exe');
  run(nsis, ['/V2', `/DPACKAGE_FILE=${image}`, `/DBINARY=${binary}`, `/DPAYLOAD=${payload}`, `/DVERSION=${version}`, `/DICON=${path.join(root, 'build/icons/icon.ico')}`, path.join(root, 'rust/packaging/desktop.nsi')]);
  const dest = path.join(scratch, 'install');
  // NSIS requires the /D argument to be last and unquoted, including spaces.
  run(image, ['/S', '/NOINTEGRATION', `/D=${dest}`], { windowsVerbatimArguments: true });
  await verifyFiles(dest, [...docs, 'devkit.exe', 'uninstall.exe']);
  return { installed: path.join(dest, 'devkit.exe'), after: async () => {
    await mkdir(path.join(dest, 'configs')); await writeFile(path.join(dest, 'configs/test'), 'keep');
    run(path.join(dest, 'uninstall.exe'), ['/S', `_?=${dest}`], { windowsVerbatimArguments: true });
    assert.equal(await readFile(path.join(dest, 'configs/test'), 'utf8'), 'keep');
    assert.equal(await lstat(path.join(dest, 'devkit.exe')).catch(e => { if (e.code !== 'ENOENT') throw e; }), undefined);
  } };
}

async function makeDeb(binary) {
  const deb = path.join(scratch, 'deb'), exe = 'usr/bin/devkit';
  const arch = target.arch === 'x64' ? 'amd64' : 'arm64';
  const docFiles = docs.map(name => `usr/share/doc/devkit/${name}`);
  const desktop = 'usr/share/applications/devkit.desktop', icon = 'usr/share/icons/hicolor/128x128/apps/devkit.png';
  await copy(binary, path.join(deb, exe), 0o755);
  for (const file of docFiles) await copy(path.join(payload, path.basename(file)), path.join(deb, file));
  await copy(path.join(root, 'build/icons/128x128.png'), path.join(deb, icon));
  await mkdir(path.dirname(path.join(deb, desktop)), { recursive: true });
  await writeFile(path.join(deb, desktop), '[Desktop Entry]\nType=Application\nName=DevKit\nExec=/usr/bin/devkit\nIcon=devkit\nCategories=Development;\nTerminal=false\n');
  await mkdir(path.join(scratch, 'debian'));
  await writeFile(path.join(scratch, 'debian/control'), 'Source: devkit\nSection: devel\nPriority: optional\nMaintainer: DevKit <suyhem@163.com>\n\nPackage: devkit\nArchitecture: any\nDescription: Native desktop workbench\n');
  const depends = run('dpkg-shlibdeps', ['-O', `-e${path.join(deb, exe)}`], { cwd: scratch }).match(/^shlibs:Depends=(.+)$/m)?.[1];
  if (!depends) throw new Error('Missing Debian runtime dependency report');
  await mkdir(path.join(deb, 'DEBIAN'));
  // winit loads display libraries dynamically, so shlibdeps alone is insufficient.
  await writeFile(path.join(deb, 'DEBIAN/control'), `Package: devkit\nVersion: ${version.replace('-', '~')}-1\nArchitecture: ${arch}\nDepends: ${depends}, libxkbcommon0, libxkbcommon-x11-0, libx11-6, libxcb1, libwayland-client0, libfontconfig1\nRecommends: fonts-noto-cjk\nMaintainer: DevKit <suyhem@163.com>\nDescription: DevKit native desktop workbench\n`);
  run('dpkg-deb', ['--root-owner-group', '-Zgzip', '-z1', '--build', deb, image]);
  assert.equal(run('dpkg-deb', ['-f', image, 'Architecture']).trim(), arch);
  const dest = path.join(scratch, 'extract');
  run('dpkg-deb', ['-x', image, dest]);
  await verifyFiles(dest, [exe, ...docFiles, desktop, icon]);
  return { installed: path.join(dest, exe) };
}

async function makeMac(binary) {
  const volume = path.join(scratch, 'volume'), app = path.join(volume, 'DevKit.app');
  const exe = 'Contents/MacOS/devkit';
  await copy(binary, path.join(app, exe), 0o755);
  for (const name of docs) await copy(path.join(payload, name), path.join(app, 'Contents/Resources', name));
  await copy(path.join(root, 'build/icons/icon.icns'), path.join(app, 'Contents/Resources/icon.icns'));
  await writeFile(path.join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>io.devkit.desktop</string><key>CFBundleName</key><string>DevKit</string><key>CFBundleExecutable</key><string>devkit</string><key>CFBundleIconFile</key><string>icon.icns</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>${version.split('-')[0]}</string><key>CFBundleVersion</key><string>${version.match(/-rust\.(\d+)$/)?.[1] || '1'}</string></dict></plist>\n`);
  run('codesign', ['--force', '--sign', '-', app]);
  const signed = sha256(await readFile(path.join(app, exe)));
  await symlink('/Applications', path.join(volume, 'Applications'));
  run('hdiutil', ['create', '-fs', 'HFS+', '-format', 'UDZO', '-volname', 'DevKit', '-srcfolder', volume, image]);
  run('hdiutil', ['verify', image]);
  const mount = path.join(scratch, 'mounted'); await mkdir(mount);
  run('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, image]);
  const mountedApp = path.join(mount, 'DevKit.app');
  const installed = path.join(mountedApp, exe);
  try {
    run('codesign', ['--verify', '--strict', mountedApp]);
    await verifyFiles(mountedApp, [exe, 'Contents/Info.plist', 'Contents/_CodeSignature/CodeResources', ...[...docs, 'icon.icns'].map(n => `Contents/Resources/${n}`)]);
    assert.equal(sha256(await readFile(installed)), signed);
    return { installed, expectedHash: signed, after: () => run('hdiutil', ['detach', mount]) };
  } catch (error) { run('hdiutil', ['detach', mount]); throw error; }
}

try {
  // Set an explicit target, including on Windows: a static CRT for the app
  // must not disable proc-macros needed by the build host.
  const buildEnv = { ...process.env };
  if (target.platform === 'win32') {
    delete buildEnv.RUSTFLAGS; delete buildEnv.CARGO_ENCODED_RUSTFLAGS;
    buildEnv.CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS = '-C target-feature=+crt-static';
  }
  const messages = run('cargo', ['build', '--locked', '--release', '--target', machine, '--bin', runtime, '--manifest-path', manifest, '--message-format=json-render-diagnostics'], { env: buildEnv });
  const outputs = messages.trim().split(/\r?\n/).map(line => JSON.parse(line)).filter(m => m.reason === 'compiler-artifact' && m.target?.name === runtime && m.target.kind.includes('bin') && m.executable);
  if (outputs.length !== 1) throw new Error('Expected one locked native Cargo binary (no prepackaged runtime input)');
  const binary = outputs[0].executable, bytes = await readFile(binary);
  checkNativeBinary(bytes, target);
  await mkdir(payload);
  for (const name of ['LICENSE', 'README.md']) await copy(path.join(root, name), path.join(payload, name));
  await notices();
  const { installed, expectedHash = sha256(bytes), after } = await ({ nsis: makeWindows, dmg: makeMac, deb: makeDeb })[target.format](binary);
  try {
    assert.equal(sha256(await readFile(installed)), expectedHash, 'Installed executable differs from native build');
    const empty = path.join(scratch, 'empty'); await mkdir(empty);
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (k.toUpperCase() === 'PATH') delete env[k];
    env.PATH = empty;
    run(installed, ['--self-check'], { cwd: empty, env, stdio: 'inherit', timeout: 120000 });
    // The narrow layout has an independent drawer, keyboard loop and result
    // wrap. Check the installed executable here, not just a debug build.
    const narrow = path.join(scratch, 'native-narrow.png');
    run(installed, ['--capture', narrow, '390', '720', 'dark'], { cwd: empty, env, stdio: 'inherit', timeout: 120000 });
    const png = await readFile(narrow);
    assert.ok(png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && png.readUInt32BE(16) === 390 && png.readUInt32BE(20) === 720, 'Missing narrow native framebuffer');
  } finally { await after?.(); }
  if (await buildFingerprint(root) !== buildSha256) throw new Error('Native sources changed during packaging; rebuild before collecting');
  const installer = await readFile(image), hash = sha256(installer);
  const identity = { schema: receiptSchema, runtime, version, ...target, bytes: installer.length, sha256: hash, executableSha256: expectedHash, buildSha256 };
  validateIdentity(identity, target, version, installer, buildSha256);
  // Publish only verified bytes. An interrupted replacement cannot validate against an old receipt.
  await writeFile(`${image}.build.json`, JSON.stringify(identity, null, 2) + '\n');
  await writeFile(path.join(scratch, 'SHA256SUMS'), `${hash}  ${target.name}\n`);
  for (const name of [target.name, `${target.name}.build.json`, 'SHA256SUMS']) await rename(path.join(scratch, name), path.join(dir, name));
  console.log(`Verified native package: ${path.join(dir, target.name)}`);
} finally { await rm(scratch, { recursive: true, force: true, maxRetries: 2 }); }
await cleanArtifacts();