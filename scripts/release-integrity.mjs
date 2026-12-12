import { readFile, readdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { extractFile, listPackage } from '@electron/asar';
import { desktopLocales } from './desktop-locales.mjs';
import { validateCatalog, supportedPlugin, supportedPluginFor, toolContracts, workspaceIds } from '../server/plugin-catalog.mjs';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const desktopSources = ['main.cjs', 'preload.cjs', 'desktop-message-preload.cjs', 'remote-navigation-preload.cjs', 'policy.cjs', 'desktop-preferences.cjs', 'direct-save.cjs', 'macos-cli-registration.cjs', 'security.json'];
export async function verifyReleaseSearch(root, dist) {
  const { browserAssets } = await import('../server/browser-http.mjs');
  const allowed = await browserAssets(dist, 'portal.html');
  const files = await readdir(dist, { recursive: true });
  for (const name of [...allowed, ...files]) {
    if (/(?:^|\/)(task-search(?:\/|$)|ort-wasm-|action-vectors\.json$)|\.onnx$|(?:^|\/)\.offline-source\.json$|\.devkit-plugin$/.test(name.replaceAll('\\', '/')))
      throw new Error('Optional search or plugin payload found in core: ' + name);
  }
  const catalog = validateCatalog(JSON.parse(await readFile(path.join(root, 'official-plugins.json'), 'utf8')));
  for (const id of toolContracts.keys()) {
    if (!catalog.some(item => item.id === id && supportedPlugin(item))) throw new Error('Missing tool plugin adapter: ' + id);
  }
  for (const id of [...workspaceIds, 'project-archive', 'linux-manual', 'file-transfer', 'telnet']) {
    if (!catalog.some(item => item.id === id && supportedPlugin(item))) throw new Error('Missing workspace or protocol adapter: ' + id);
  }
  for (const { platform, arch } of releaseTargets('1.0.0')) {
    const target = platform + '-' + arch;
    if (!catalog.some(item => item.id === 'serial-driver-' + target && supportedPluginFor(item, target)))
      throw new Error('Missing serial driver: ' + target);
  }
  if (!catalog.some(p => p.capability === 'task-search-v1' && p.apiVersion === 2)) throw new Error('Missing search plugin entry');
}
export async function verifyReleaseReadmes(root, directory) {
  for (const name of ['README.md', 'README.zh-CN.md', 'app-icon.svg', 'docs/assets/download-en.svg', 'docs/assets/download-zh-CN.svg']) {
    const [source, packaged] = await Promise.all([root, directory].map(base => readFile(path.join(base, name), 'utf8')));
    if (source.replaceAll('\r\n', '\n') !== packaged.replaceAll('\r\n', '\n')) throw new Error(`Stale release documentation: ${name}`);
  }
}
export async function verifyDesktopResources(directory, platform) {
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
  ];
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
  const catalog = path.join(root, 'official-plugins.json');
  validateCatalog(JSON.parse(await readFile(catalog, 'utf8')));
  files.push({ source: catalog, archive: 'official-plugins.json' });
  for (const folder of ['server', 'shared']) {
    try { await walk(path.join(root, folder), '', folder); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  for (const name of desktopSources) files.push({ source: path.join(root, 'electron', name), archive: name });
  files.push({ source: path.join(root, 'build', 'icons', '128x128.png'), archive: 'tray-icon.png' });
  // A previous installer can have the same app sources but different packaging inputs.
  const hashes = [];
  for (const script of ['desktop-locales.mjs', 'desktop-files.mjs', 'package-desktop.mjs', 'make-deb.py',
    'server-runtime.json', 'server-runtime-files.json', 'update-readme.mjs']) {
    const source = await readFile(new URL(script, import.meta.url), 'utf8');
    hashes.push(`${script}\0${sha256(source.replaceAll('\r\n', '\n'))}`);
  }
  for (const file of files.filter(file => file.archive !== 'server/todo-lists.mjs').sort((a, b) => a.archive.localeCompare(b.archive, 'en'))) {
    const expected = sha256(await readFile(file.source));
    if (archive && sha256(extractFile(archive, file.archive.split('/').join(path.sep))) !== expected) throw new Error(`Stale runtime content: ${archive}: ${file.archive}`);
    hashes.push(`${file.archive}\0${expected}`);
  }
  return sha256(hashes.join('\n'));
}
export async function verifyRuntime(root, archive, version) {
  const packaged = JSON.parse(extractFile(archive, 'package.json').toString('utf8'));
  if (packaged.version !== version) throw new Error(`Stale runtime version: ${archive}`);
  const optionalPayload = listPackage(archive).map(name => name.replaceAll('\\', '/')).find(name =>
    /^\/ssh-node(?:\/|$)|^\/server\/(?:todo-lists\.mjs$|linux-manual\/)|\/node_modules\/(?:prettier|@faker-js|@serialport|basic-ftp|modern-tar|@novnc|protobufjs)(?:\/|$)|\/mermaid\.min[-.]|(?:^|\/)\.offline-source\.json$|\.devkit-plugin$/.test(name));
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
