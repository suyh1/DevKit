import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { chmod, copyFile, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { root, prepareDesktop } from './desktop-files.mjs';
import { desktopLocales } from './desktop-locales.mjs';
import { desktopTargets } from './release-targets.mjs';
import { sha256, verifyDesktopResources, verifyReleaseSearch, verifyRuntime } from './release-integrity.mjs';
import { copyReadme, updateReadme } from './update-readme.mjs';
import { cleanArtifacts, containsPortableData } from './clean-artifacts.mjs';

const argument = (name, fallback) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const platform = argument('platform', process.platform), arch = argument('arch', process.arch), format = argument('format', 'dir');
if (!['dir', 'deb', 'rpm', 'deb,rpm', 'nsis', 'dmg'].includes(format) || ['rpm', 'deb,rpm', 'deb'].includes(format) && platform !== 'linux' || format === 'nsis' && platform !== 'win32' || format === 'dmg' && platform !== 'darwin') throw new Error('Unsupported package format');
if (format.includes('rpm') && process.platform !== 'linux') throw Error('RPM packaging requires Linux and rpmbuild');
// The RPM carries a source-built addon. Keep DEB staging, ASAR metadata
// and npm binary verification independent, including on the same CI runner.
if (format === 'deb,rpm') {
  for (const kind of ['deb', 'rpm']) {
    execFileSync(process.execPath, [process.argv[1], '--platform=linux', '--arch=' + arch,
      '--format=' + kind, '--defer-cleanup'], { cwd: root, stdio: 'inherit' });
  }
  if (!process.argv.includes('--defer-cleanup')) await cleanArtifacts();
  process.exit(0);
}
await updateReadme();
const artifacts = path.join(await realpath(root), 'artifacts');
await mkdir(artifacts, { recursive: true });
if (!(await lstat(artifacts)).isDirectory() || path.relative(artifacts, await realpath(artifacts))) throw new Error('Unsafe artifacts directory');
const scratch = await mkdtemp(path.join(artifacts, 'desktop-package-'));
try {
  const { manifest, staging, rpmXcap } = await prepareDesktop(platform, arch, scratch, format);
  const localZips = process.env.DEVKIT_ELECTRON_ZIP_DIR;
  if (localZips) {
    const name = `electron-v${manifest.devDependencies.electron}-${platform}-${arch}.zip`;
    const sums = await readFile(path.join(localZips, 'SHASUMS256.txt'), 'utf8');
    const expected = sums.split(/\r?\n/).find(line => line.trim().endsWith(`*${name}`) || line.trim().endsWith(` ${name}`))?.split(/\s+/)[0];
    if (!expected || sha256(await readFile(path.join(localZips, name))) !== expected) throw new Error(`Local Electron ZIP checksum mismatch: ${name}`);
    console.log(`Verified local Electron ZIP: ${name}`);
  }
  const output = format === 'dir'
    ? path.join(artifacts, `release-${manifest.version}`)
    : process.env.DEVKIT_KEEP_PACKAGE_RUNTIME === '1'
      ? path.join(artifacts, 'desktop-runtime')
      : path.join(scratch, 'runtime');
  await mkdir(output, { recursive: true });
  if (!(await lstat(output)).isDirectory() || path.relative(output, await realpath(output))) throw new Error('Unsafe runtime output directory');
  const runtime = path.join(output, `DevKit-${platform}-${arch}`);
  const existing = await lstat(runtime).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (existing && (!existing.isDirectory() || path.relative(runtime, await realpath(runtime)))) throw new Error('Unsafe runtime replacement');
  if (existing && await containsPortableData(runtime))
    throw new Error('为保护已有配置与插件，未覆盖此目录。' + runtime);
  const [destination] = await packager({
    dir: staging, out: output, name: 'DevKit',
    executableName: platform === 'darwin' ? 'DevKit' : 'devkit', platform, arch, electronVersion: manifest.devDependencies.electron,
    ...(localZips ? { electronZipDir: localZips } : {}),
    ...(platform === 'win32' ? { icon: path.join(root, 'build', 'icons', 'icon.ico') } : platform === 'darwin' ? { icon: path.join(root, 'build', 'icons', 'icon.icns') } : {}),
    asar: { unpack: '**/*.node' }, prune: false, overwrite: true,
  });
  const app = platform === 'darwin' ? path.join(destination, 'DevKit.app') : destination;
  await desktopLocales(app, platform, { prune: true });
  const asarPath = path.join(app, platform === 'darwin' ? 'Contents/Resources' : 'resources', 'app.asar');
  if (platform === 'win32' || platform === 'darwin') {
    const commandDirectory = platform === 'darwin' ? path.join(path.dirname(asarPath), 'bin') : path.join(destination, 'bin');
    await mkdir(commandDirectory, { recursive: true });
    const command = path.join(commandDirectory, platform === 'darwin' ? 'devkit' : 'devkit.cmd');
    await copyFile(path.join(root, 'build', 'cli', platform === 'darwin' ? 'devkit-macos.sh' : 'devkit.cmd'), command);
    if (platform === 'darwin') await chmod(command, 0o755);
  }
  await verifyReleaseSearch(root, path.join(root, 'dist'));
  const buildSha256 = await verifyRuntime(root, asarPath, manifest.version, platform + '-' + arch, rpmXcap);
  await copyReadme(destination, 'LICENSE-DevKit');
  await verifyDesktopResources(destination, platform);
  if (platform === 'linux' && format !== 'dir') {
    const python = process.env.DEVKIT_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
    for (const kind of format.split(',')) execFileSync(python, [path.join(root, 'scripts', `make-${kind}.py`), destination, manifest.version, arch, '--defer-cleanup'], { stdio: 'inherit', cwd: root });
  } else if (format === 'nsis') {
    process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL ??= '5';
    const { build, Platform, Arch } = await import('electron-builder');
    await build({ publish: 'never', prepackaged: destination, targets: Platform.WINDOWS.createTarget(['nsis'], arch === 'arm64' ? Arch.arm64 : Arch.x64), config: {
      appId: 'io.devkit.desktop', productName: 'DevKit', directories: { output: path.join(root, 'artifacts', `windows-${arch}`), buildResources: path.join(root, 'build') },
      artifactName: 'DevKit_${version}_${arch}-setup.${ext}', npmRebuild: false,
      win: { icon: path.join(root, 'build', 'icons', 'icon.ico') },
      nsis: { oneClick: false, perMachine: false, differentialPackage: false, useZip: false, allowToChangeInstallationDirectory: true, installerLanguages: ['zh_CN', 'en_US'], include: path.join(root, 'build/preserve-configs.nsh') },
    } });
    const name = `DevKit_${manifest.version}_${arch}-setup.exe`;
    const checksum = sha256(await readFile(path.join(root, 'artifacts', `windows-${arch}`, name)));
    await writeFile(path.join(root, 'artifacts', `windows-${arch}`, 'SHA256SUMS'), `${checksum}  ${name}\n`);
  } else if (format === 'dmg') {
    if (process.platform !== 'darwin') throw new Error('Building macOS .dmg requires a macOS host');
    const appBundle = path.join(destination, 'DevKit.app');
    const executable = path.join(appBundle, 'Contents', 'MacOS', 'DevKit');
    const packagedArch = execFileSync('lipo', ['-archs', executable], { encoding: 'utf8' }).trim();
    const targetArch = arch === 'x64' ? 'x86_64' : arch;
    if (packagedArch !== targetArch) throw new Error(`Incorrect macOS executable architecture: ${packagedArch}; expected ${targetArch}`);
    console.log(`Verified macOS executable architecture: ${packagedArch}`);
    const unpacked = path.join(appBundle, 'Contents', 'Resources', 'app.asar.unpacked');
    for (const entry of await readdir(unpacked, { withFileTypes: true, recursive: true }).catch(() => [])) {
      if (entry.isFile() && entry.name.endsWith('.node')) {
        execFileSync('codesign', ['--force', '--sign', '-', path.join(entry.parentPath, entry.name)], { stdio: 'inherit' });
      }
    }
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', appBundle], { stdio: 'inherit' });
    execFileSync('codesign', ['--verify', '--deep', '--strict', appBundle], { stdio: 'inherit' });
    const folder = path.join(root, 'artifacts', `macos-${arch}`);
    await mkdir(folder, { recursive: true });
    const dmgRoot = path.join(scratch, 'dmg-root');
    await mkdir(dmgRoot, { recursive: true });
    execFileSync('ditto', [appBundle, path.join(dmgRoot, 'DevKit.app')], { stdio: 'inherit' });
    // The disk image is assembled separately from the unpacked runtime.
    // Ship the guides and notices next to the app without modifying the signed bundle.
    await copyReadme(dmgRoot, 'LICENSE-DevKit');
    for (const notice of ['LICENSE', 'LICENSES.chromium.html']) {
      await copyFile(path.join(destination, notice), path.join(dmgRoot, notice));
    }
    await verifyDesktopResources(dmgRoot, platform);
    await symlink('/Applications', path.join(dmgRoot, 'Applications'));
    await writeFile(path.join(dmgRoot, '首次打开说明.txt'), [
      `DevKit ${manifest.version} (macOS ${arch})`,
      '',
      '1. 将 DevKit.app 拖入 Applications（应用程序）文件夹。',
      '2. 当前版本未配置 Apple 开发者签名；如果系统提示“已损坏”或“无法验证开发者”，请在终端执行一次：',
      '   xattr -cr /Applications/DevKit.app',
      '3. 配置与数据默认保存在 ~/Library/Application Support/DevKit/configs/，覆盖升级不会丢失。',
      '',
    ].join('\n'), 'utf8');
    const name = `DevKit_${manifest.version}_${arch}.dmg`;
    const dmgPath = path.join(folder, name);
    await rm(dmgPath, { force: true });
    execFileSync('hdiutil', ['create', '-volname', `DevKit ${manifest.version}`, '-srcfolder', dmgRoot, '-ov', '-format', 'UDZO', '-imagekey', 'zlib-level=6', dmgPath], { stdio: 'inherit' });
    execFileSync('hdiutil', ['verify', dmgPath], { stdio: 'inherit' });
    const checksum = sha256(await readFile(dmgPath));
    await writeFile(path.join(folder, 'SHA256SUMS'), `${checksum}  ${name}\n`);
  } else console.log(`Desktop app: ${destination}`);
  for (const kind of format === 'dir' ? [] : format.split(',')) {
    const target = desktopTargets(manifest.version).find(item => item.format === kind && item.arch === arch);
    if (!target) throw Error(`Unsupported installer: ${kind} ${arch}`);
    const { name } = target;
    const folder = path.join(artifacts, target.folder);
    await copyReadme(folder);
    const bytes = await readFile(path.join(folder, name));
    console.log('Installer:', name, bytes.length, 'bytes');
    await writeFile(path.join(folder, `${name}.build.json`), JSON.stringify({ version: manifest.version, electron: manifest.devDependencies.electron, platform, arch, format: kind, name, bytes: bytes.length, sha256: sha256(bytes), buildSha256 }, null, 2) + '\n');
  }
} finally {
  const resolved = await realpath(scratch);
  if (path.relative(artifacts, path.dirname(resolved)) || !path.basename(resolved).startsWith('desktop-package-')) throw new Error('Unsafe desktop package directory');
  await rm(scratch, { recursive: true, force: true, maxRetries: 2 });
}
if (!process.argv.includes('--defer-cleanup')) await cleanArtifacts();
