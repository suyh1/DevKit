import { execFileSync } from 'node:child_process';
import { copyFile, chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { root } from './desktop-files.mjs';
import { updateReadme } from './update-readme.mjs';
import { cleanArtifacts } from './clean-artifacts.mjs';
import { nativePreviewVersion, releaseTargets, sha256 } from './release-integrity.mjs';
import { checkProgram } from '../server/backend-launch.mjs';

await updateReadme();
const manifest = path.join(root, 'rust', 'desktop', 'Cargo.toml');
const version = nativePreviewVersion(JSON.parse(await readFile(path.join(root, 'package.json'))).version, process.env.GITHUB_RUN_NUMBER || '0');
const target = releaseTargets(version).find(t => t.platform === process.platform && t.arch === process.arch);
if (!target) throw new Error(`Unsupported native preview target: ${process.platform} ${process.arch}`);
const previewRoot = path.join(root, 'artifacts', 'rust-preview');
const destination = path.join(previewRoot, 'artifacts', target.folder);
const packaged = path.join(destination, target.name);
await mkdir(destination, { recursive: true });
const scratch = await mkdtemp(path.join(tmpdir(), 'devkit-rust-preview-'));
const run = (cmd, args, options = {}) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', windowsHide: true, ...options });
function cargoOutput(args, env = process.env) {
  return run('cargo', args, { env, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}
function buildMessages(args, env) {
  return cargoOutput(['rustc', '--locked', '--release', '--message-format=json-render-diagnostics', ...args], env).trim().split(/\r?\n/).map(line => JSON.parse(line));
}
const copy = async (source, filename) => {
  await mkdir(path.dirname(filename), { recursive: true });
  await copyFile(source, filename);
};
try {
  const machine = run('rustc', ['-vV'], { stdio: 'pipe', encoding: 'utf8' }).match(/^host: (\S+)/m)[1];
  const manifests = [manifest];
  let keyboard;
  const desktopLink = [];
  if (target.platform === 'linux') {
    const keyboardManifest = path.join(root, 'rust/x11-keyboard/Cargo.toml');
    manifests.push(keyboardManifest);
    const result = buildMessages(['--manifest-path', keyboardManifest, '--lib']);
    keyboard = result.find(m => m.target?.name === 'devkit_x11_keyboard' && m.target.crate_types.includes('cdylib'))?.filenames.find(f => f.endsWith('.so'));
    if (!keyboard) throw new Error('Missing native X11 keyboard adapter');
    desktopLink.push('--', '-C', 'link-arg=-Wl,-rpath,$ORIGIN/../lib/devkit-rust-preview');
  }
  const windowsTarget = target.platform === 'win32' ? ['--target', machine] : [];
  const buildEnv = target.platform === 'win32' ? { ...process.env, CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS: '-C target-feature=+crt-static' } : process.env;
  const output = buildMessages(['--manifest-path', manifest, '--bin', 'devkit-desktop', ...windowsTarget, ...desktopLink], buildEnv);
  const binary = output.find(item => item.target?.name === 'devkit-desktop' && item.executable)?.executable;
  if (!binary || !(await checkProgram(binary)).every(result => result.ok)) throw new Error('Native desktop binary is missing or has the wrong executable format');
  const packages = new Map();
  for (const file of manifests) {
    const metadata = JSON.parse(cargoOutput(['metadata', '--locked', '--format-version', '1', '--manifest-path', file, '--filter-platform', machine]));
    for (const pkg of metadata.packages) if (pkg.source) packages.set(pkg.id, pkg);
  }
  const notices = [await readFile(path.join(root, 'rust/desktop/assets/NotoSansSC-OFL.txt'), 'utf8')];
  for (const pkg of [...packages.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const dir = path.dirname(pkg.manifest_path);
    const files = await readdir(dir, { withFileTypes: true, recursive: true });
    const licenses = files.filter(f => f.isFile() && /^(?:licen[sc]e|copying|notice|ofl)(?:$|[._-])/i.test(f.name));
    notices.push(`${pkg.name} ${pkg.version}\n${pkg.repository || pkg.source}\n${pkg.license || ''}`);
    for (const file of licenses) notices.push(await readFile(path.join(file.parentPath, file.name), 'utf8'));
    if (pkg.license_file) notices.push(await readFile(path.resolve(dir, pkg.license_file), 'utf8'));
  }
  const payload = path.join(scratch, 'payload');
  await mkdir(payload);
  await copy(path.join(root, 'LICENSE'), path.join(payload, 'LICENSE'));
  await copy(path.join(root, 'README.md'), path.join(payload, 'README.md'));
  await writeFile(path.join(payload, 'THIRD-PARTY.txt'), notices.join('\n\n'));
  const image = path.join(scratch, target.name);
  if (target.platform === 'win32') {
    const nsis = process.env.DEVKIT_MAKENSIS || path.join(process.env['ProgramFiles(x86)'], 'NSIS', 'makensis.exe');
    run(nsis, ['/V2', `/DPACKAGE_FILE=${image}`, `/DBINARY=${binary}`, `/DPAYLOAD=${payload}`, path.join(root, 'rust', 'packaging', 'preview.nsi')]);
  } else if (target.platform === 'linux') {
    const deb = path.join(scratch, 'deb');
    const arch = target.arch === 'x64' ? 'amd64' : 'arm64';
    await copy(binary, path.join(deb, 'usr/bin/devkit-rust-preview'));
    await chmod(path.join(deb, 'usr/bin/devkit-rust-preview'), 0o755);
    const keyboardPath = path.join(deb, 'usr/lib/devkit-rust-preview/libxkbcommon-x11.so.0');
    await copy(keyboard, keyboardPath);
    for (const name of await readdir(payload)) await copy(path.join(payload, name), path.join(deb, 'usr/share/doc/devkit-rust-preview', name));
    await copy(path.join(root, 'build/icons/128x128.png'), path.join(deb, 'usr/share/icons/hicolor/128x128/apps/devkit-rust-preview.png'));
    await mkdir(path.join(deb, 'usr/share/applications'), { recursive: true });
    await writeFile(path.join(deb, 'usr/share/applications/devkit-rust-preview.desktop'), '[Desktop Entry]\nType=Application\nName=DevKit Rust Preview\nExec=devkit-rust-preview\nIcon=devkit-rust-preview\nCategories=Development;\nTerminal=false\n');
    await mkdir(path.join(deb, 'DEBIAN'));
    await mkdir(path.join(scratch, 'debian'));
    await writeFile(path.join(scratch, 'debian/control'), 'Source: devkit-rust-preview\nSection: devel\nPriority: optional\nMaintainer: DevKit <suyhem@163.com>\n\nPackage: devkit-rust-preview\nArchitecture: any\nDescription: DevKit native desktop preview\n');
    const dependencyReport = run('dpkg-shlibdeps', ['-O', `-e${path.join(deb, 'usr/bin/devkit-rust-preview')}`, `-e${keyboardPath}`], { cwd: scratch, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
    const dependencies = dependencyReport.match(/^shlibs:Depends=(.+)$/m)?.[1];
    if (!dependencies) throw new Error('Missing Debian runtime dependency report');
    await writeFile(path.join(deb, 'DEBIAN/control'), `Package: devkit-rust-preview\nVersion: ${version.replace('-', '~')}-1\nArchitecture: ${arch}\nDepends: ${dependencies}\nMaintainer: DevKit <suyhem@163.com>\nDescription: DevKit native Rust desktop migration preview\n`);
    run('dpkg-deb', ['--root-owner-group', '--build', deb, image]);
    run('dpkg-deb', ['--info', image]);
  } else {
    const volume = path.join(scratch, 'volume');
    const app = path.join(volume, 'DevKit Rust Preview.app');
    const contents = path.join(app, 'Contents');
    await copy(binary, path.join(contents, 'MacOS/devkit-desktop'));
    await chmod(path.join(contents, 'MacOS/devkit-desktop'), 0o755);
    for (const name of await readdir(payload)) await copy(path.join(payload, name), path.join(contents, 'Resources', name));
    await copy(path.join(root, 'build/icons/icon.icns'), path.join(contents, 'Resources/icon.icns'));
    const base = version.split('-')[0];
    await writeFile(path.join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>io.github.suyh1.devkit.rustpreview</string><key>CFBundleName</key><string>DevKit Rust Preview</string><key>CFBundleExecutable</key><string>devkit-desktop</string><key>CFBundleIconFile</key><string>icon.icns</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>${base}</string><key>CFBundleVersion</key><string>${process.env.GITHUB_RUN_NUMBER || '1'}</string></dict></plist>\n`);
    run('codesign', ['--force', '--sign', '-', app]);
    run('codesign', ['--verify', '--strict', app]);
    run('hdiutil', ['create', '-fs', 'HFS+', '-volname', 'DevKit Rust Preview', '-srcfolder', volume, image]);
    run('hdiutil', ['verify', image]);
  }
  await copy(image, packaged);
  const digest = sha256(await readFile(packaged));
  await writeFile(path.join(destination, 'SHA256SUMS'), `${digest}  ${target.name}\n`);
  await cleanArtifacts({ directory: previewRoot });
  console.log(await realpath(packaged));
} finally {
  await rm(scratch, { recursive: true, force: true });
}
