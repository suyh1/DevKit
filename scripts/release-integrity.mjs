import { createReadStream } from 'node:fs';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { extractFile, listPackage } from '@electron/asar';
import { checkXcap, checkRpmXcap } from './xcap.mjs';
import { desktopLocales } from './desktop-locales.mjs';
import policy from './runtime-assets.json' with { type: 'json' };

const pluginData = new Set(policy.pluginData);
export function isPluginData(name) {
  const lower = name.toLowerCase();
  return pluginData.has(lower) || lower.endsWith('.devkit-plugin');
}
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export async function fileDigest(filename) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}
export const desktopSources = ['main.cjs', 'desktop-cli.mjs', 'preload.cjs', 'desktop-message-preload.cjs', 'log-view-preload.cjs', 'xcap.cjs', 'capture-desktop.cjs', 'capture-scroll.cjs', 'capture-visibility.cjs', 'region-capture.cjs', 'region-preload.cjs', 'remote-navigation-preload.cjs', 'policy.cjs', 'desktop-preferences.cjs', 'direct-save.cjs', 'macos-cli-registration.cjs', 'security.json'];
export async function runtimeAssets(root) {
  return JSON.parse(await readFile(path.join(root, 'scripts/runtime-assets.json'), 'utf8'));
}
// Produce a single Node module with only the three shared calculation paths.
// It lives inside desktop staging, never in browser dist or the server ZIP.
export async function desktopCommand(root) {
  const { desktopCommand: archive } = await runtimeAssets(root);
  if (!archive) return;
  if (archive !== 'check-offline.mjs') throw new Error('Invalid desktop command');
  const { build } = await import('vite');
  const output = await build({
    root, configFile: false, envFile: false, publicDir: false, logLevel: 'silent',
    ssr: { noExternal: true, target: 'node' },
    build: {
      ssr: path.join(root, 'scripts', archive), write: false, target: 'node24', minify: true,
      rolldownOptions: { output: { codeSplitting: false, format: 'es' } },
    },
  });
  const chunks = output.output;
  if (chunks.length !== 1 || chunks[0].type !== 'chunk' ||
      chunks[0].imports.some(name => !name.startsWith('node:')) ||
      chunks[0].dynamicImports.some(name => name !== chunks[0].fileName) || Buffer.byteLength(chunks[0].code) > 512 * 1024) {
    throw new Error('Unexpected dependencies or size in the offline command');
  }
  return { archive, content: Buffer.from(chunks[0].code) };
}
export async function verifyReleaseSearch(root, dist) {
  const { browserAssets } = await import('../server/browser-http.mjs');
  const assets = await runtimeAssets(root);
  const chunk = new RegExp(assets.chunk);
  const allowed = new Set(Array.from(await browserAssets(dist, 'portal.html'), name => name.slice(1)));
  const chunks = new Set(JSON.parse(await readFile(path.join(dist, '.vite/runtime-chunks.json'), 'utf8')));
  for (const name of chunks) {
    if (!chunk.test(name)) throw new Error('Unexpected asset payload: ' + name);
  }
  const files = await readdir(dist, { recursive: true, withFileTypes: true });
  for (const entry of files) {
    if (entry.isDirectory()) continue;
    if (!entry.isFile()) throw new Error('Unexpected payload: ' + entry.name);
    allowed.add(path.relative(dist, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'));
  }
  for (const name of allowed) {
    if (name.split('/').some(isPluginData) || (!assets.dist.includes(name) && !chunks.has(name)))
      throw new Error('Optional search or plugin payload found in core: ' + name);
  }
}
export async function verifyReleaseReadmes(root, directory) {
  for (const name of ['README.md', 'README.zh-CN.md', 'app-icon.svg', 'docs/assets/download-en.svg', 'docs/assets/download-zh-CN.svg']) {
    const [source, packaged] = await Promise.all([root, directory].map(base => readFile(path.join(base, name), 'utf8')));
    if (source.replaceAll('\r\n', '\n') !== packaged.replaceAll('\r\n', '\n')) throw new Error(`Stale release documentation: ${name}`);
  }
}
export async function verifyDesktopResources(directory, platform, { installed = false } = {}) {
  if (!installed && (await readdir(directory, { recursive: true, withFileTypes: true })).some(entry => isPluginData(entry.name)))
    throw Error('Installed plugin data found in desktop package');
  await desktopLocales(platform === 'darwin' ? path.join(directory, 'DevKit.app') : directory, platform);
  if ((await readdir(path.join(directory, 'docs'))).includes('design')) {
    throw new Error('Internal design materials found in desktop package');
  }
}
export function releaseTargets(version) {
  return [
    { platform: 'win32', arch: 'x64', format: 'nsis', folder: 'windows-x64', name: `DevKit_${version}_x64-setup.exe` },
    { platform: 'linux', arch: 'x64', format: 'deb', folder: 'linux-x64', name: `DevKit_${version}-1_amd64.deb` },
    { platform: 'linux', arch: 'arm64', format: 'deb', folder: 'linux-arm64', name: `DevKit_${version}-1_arm64.deb` },
    { platform: 'darwin', arch: 'arm64', format: 'dmg', folder: 'macos-arm64', name: `DevKit_${version}_arm64.dmg` },
    { platform: 'linux', arch: 'x64', format: 'rpm', folder: 'linux-x64-rpm', name: `DevKit-${version}-1.x86_64.rpm` },
    { platform: 'linux', arch: 'arm64', format: 'rpm', folder: 'linux-arm64-rpm', name: `DevKit-${version}-1.aarch64.rpm` },
  ];
}

// The public release is independent of CI retention. Build inputs, scratch
// files, optional plugin packages and unrelated archives never enter it.
export async function releaseAssets(directory, version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Expected a stable release version');
  const desktop = releaseTargets(version);
  const zip = `DevKit_ProjectCenter_${version}_node24.zip`;
  const names = [...desktop.map(item => item.name), zip, 'SHA256SUMS', 'PROJECT-SERVER-SHA256SUMS',
    'release.json', 'project-server.json', 'project-server-verification.json'];
  const assets = [];
  for (const name of names) {
    const file = path.join(directory, name), info = await lstat(file);
    if (!info.isFile() || !info.size || info.size >= 2 ** 31) throw Error('Invalid release asset: ' + name);
    assets.push({ name, size: info.size, digest: 'sha256:' + await fileDigest(file) });
  }
  const text = name => readFile(path.join(directory, name), 'utf8');
  const manifest = JSON.parse(await text('release.json'));
  if (manifest.version !== version || !/^[0-9a-f]{64}$/.test(manifest.buildSha256) ||
      !Array.isArray(manifest.files) || manifest.files.length !== desktop.length) throw Error('Invalid desktop release manifest');
  for (const { name, folder } of desktop) {
    const identity = manifest.files.find(file => file.name === name && file.target === folder);
    const asset = assets.find(file => file.name === name);
    if (identity?.buildSha256 !== manifest.buildSha256 || identity.bytes !== asset.size || 'sha256:' + identity.sha256 !== asset.digest)
      throw Error('Desktop release mismatch: ' + name);
  }
  const server = JSON.parse(await text('project-server.json'));
  const proof = JSON.parse(await text('project-server-verification.json'));
  const archive = assets.find(file => file.name === zip);
  if (server.name !== zip || server.version !== version || server.bytes !== archive.size || 'sha256:' + server.sha256 !== archive.digest ||
      proof.version !== version || proof.zip !== zip || proof.sha256 !== server.sha256 || proof.actualExtractedNodeServer !== true)
    throw Error('Standalone server verification mismatch');
  const line = item => item.digest.slice(7) + '  ' + item.name;
  if ((await text('SHA256SUMS')).trim() !== assets.slice(0, desktop.length).map(line).join('\n') ||
      (await text('PROJECT-SERVER-SHA256SUMS')).trim() !== line(archive)) throw Error('Release checksums do not match');
  return assets;
}
export async function buildFingerprint(root, archive) {
  const files = [];
  async function walk(folder, relative = '', prefix = 'dist') {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path.join(folder, entry.name), name, prefix);
      else if (entry.isFile() && !/\.(?:check|test)\.m?[jt]s$|\.d\.mts$/.test(name)) files.push({ source: path.join(folder, entry.name), archive: `${prefix}/${name}` });
      else if (entry.isFile()) continue;
      else throw new Error(`Unsupported build input: ${entry.name}`);
    }
  }
  await walk(path.join(root, 'dist'));
  const command = await desktopCommand(root);
  if (command) files.push(command);
  for (const name of (await runtimeAssets(root)).sources) files.push({ source: path.join(root, name), archive: name });
  for (const name of desktopSources) files.push({ source: path.join(root, 'electron', name), archive: name });
  files.push({ source: path.join(root, 'build', 'icons', '128x128.png'), archive: 'tray-icon.png' });
  // A previous installer can have the same app sources but different packaging inputs.
  const hashes = [];
  for (const script of ['desktop-locales.mjs', 'xcap.mjs', 'desktop-files.mjs', 'package-desktop.mjs', 'make-deb.py',
    'make-rpm.py', 'build-rpm-xcap.py', '../build/linux/xcap/Cargo.toml', '../build/linux/xcap/Cargo.lock',
    '../build/linux/xcap/zig-requirements.txt', 'linux_runtime_report.py', 'verify-rpm.py', '../build/linux/devkit.spec.in',
    'runtime-assets.json', 'server-runtime.json', 'server-runtime-files.json', 'update-readme.mjs']) {
    const source = await readFile(new URL(script, import.meta.url), 'utf8');
    hashes.push(`${script}\0${sha256(source.replaceAll('\r\n', '\n'))}`);
  }
  for (const file of files.sort((a, b) => a.archive.localeCompare(b.archive, 'en'))) {
    const expected = sha256(file.content ?? await readFile(file.source));
    if (archive && sha256(extractFile(archive, file.archive.split('/').join(path.sep))) !== expected) throw new Error(`Stale runtime content: ${archive}: ${file.archive}`);
    hashes.push(`${file.archive}\0${expected}`);
  }
  return sha256(hashes.join('\n'));
}
export async function verifyRuntime(root, archive, version, target, rpmXcap) {
  const packaged = JSON.parse(extractFile(archive, 'package.json').toString('utf8'));
  if (packaged.version !== version) throw new Error(`Stale runtime version: ${archive}`);
  const allowed = new Set([...desktopSources, (await runtimeAssets(root)).desktopCommand, 'tray-icon.png', 'package.json', 'LICENSE',
    ...(await runtimeAssets(root)).sources]);
  for (const name of await readdir(path.join(root, 'dist'), { recursive: true })) allowed.add('dist/' + name.split(path.sep).join('/'));
  if(target){
    const addon = await readFile(archive+'.unpacked/xcap.node');
    if (rpmXcap) checkRpmXcap(addon, target, rpmXcap);
    else checkXcap(addon, target);
    if(!extractFile(archive,'LICENSE-node-screenshots').length) throw Error('Missing XCap license');
    allowed.add('xcap.node'); allowed.add('LICENSE-node-screenshots');
  }
  const modules = JSON.parse(await readFile(new URL('./server-runtime.json', import.meta.url), 'utf8'));
  const optionalPayload = listPackage(archive).map(name => name.replaceAll('\\', '/').replace(/^\//, '')).find(name => {
    if (name.split('/').some(isPluginData)) return true;
    if (allowed.has(name) || ['server', 'shared', 'dist', 'node_modules'].includes(name)) return false;
    if (name.endsWith('.node') || name.includes('/node_modules/')) return true;
    return !modules.some(pkg => {
      const base = 'node_modules/' + pkg;
      return name === base || name.startsWith(base + '/') || base.startsWith(name + '/');
    });
  });
  if (optionalPayload) throw new Error('Optional plugin payload found in desktop package: ' + optionalPayload);
  return buildFingerprint(root, archive);
}
export function validateIdentity(identity, target, version, bytes, buildSha256) {
  if (identity.version !== version || identity.platform !== target.platform || identity.arch !== target.arch || identity.name !== target.name || identity.format !== target.format) throw new Error(`Wrong package identity: ${target.name}`);
  if (identity.buildSha256 !== buildSha256) throw new Error(`Package contains a different build: ${target.name}`);
  const digest = sha256(bytes);
  if (identity.sha256 !== digest || identity.bytes !== bytes.length) throw new Error(`Package checksum / size mismatch: ${target.name}`);
  return digest;
}
