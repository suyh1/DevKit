import { readFile, readdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { extractFile, listPackage } from '@electron/asar';
import { validatePluginCatalog } from './plugin-versions.mjs';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const desktopSources = ['main.cjs', 'preload.cjs', 'desktop-message-preload.cjs', 'remote-navigation-preload.cjs', 'policy.cjs', 'desktop-preferences.cjs', 'direct-save.cjs', 'macos-cli-registration.cjs', 'security.json'];
export async function verifyReleaseSearch(root, dist) {
  const { browserAssets } = await import('../server/browser-http.mjs');
  const { searchStaticFiles, taskWorkerPath } = await import('../shared/web-assets.mjs');
  const allowed = await browserAssets(dist, 'portal.html');
  if (!allowed.has('/' + taskWorkerPath) || !(await stat(path.join(dist, taskWorkerPath))).size) {
    throw new Error('Offline search worker is missing from the shared application.');
  }
  const sources = searchStaticFiles.map(file => [path.join('public', file), file]);
  for (const suffix of ['mjs', 'wasm']) {
    const asset = [...allowed].find(file => file.startsWith('/assets/ort-wasm-simd-threaded-') && file.endsWith('.' + suffix));
    if (!asset) throw new Error('Offline search runtime missing: ' + suffix);
    sources.push([path.join('node_modules/onnxruntime-web/dist', 'ort-wasm-simd-threaded.' + suffix), asset.slice(1)]);
  }
  for (const [source, file] of sources) {
    const digest = bytes => sha256(/\.(json|txt)$/.test(file) ? bytes.toString('utf8').replaceAll('\r\n', '\n') : bytes);
    if (!allowed.has('/' + file) || digest(await readFile(path.join(root, source))) !== digest(await readFile(path.join(dist, file)))) {
      throw new Error('Stale offline search asset: ' + file);
    }
  }
}
export async function verifyReleaseReadmes(root, directory) {
  for (const name of ['README.md', 'README.zh-CN.md', 'app-icon.svg', 'docs/assets/download-en.svg', 'docs/assets/download-zh-CN.svg']) {
    const [source, packaged] = await Promise.all([root, directory].map(base => readFile(path.join(base, name), 'utf8')));
    if (source.replaceAll('\r\n', '\n') !== packaged.replaceAll('\r\n', '\n')) throw new Error(`Stale release documentation: ${name}`);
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
  // The host pins official packages at its top level, outside the web asset allowlist.
  const catalog = files.find(item => item.archive === 'dist/.vite/official-plugins.json');
  if (!catalog) throw new Error('Missing official plugin catalog');
  validatePluginCatalog(JSON.parse(await readFile(catalog.source, 'utf8')));
  catalog.archive = 'official-plugins.json';
  for (const folder of ['server', 'shared']) {
    try { await walk(path.join(root, folder), '', folder); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  for (const name of desktopSources) files.push({ source: path.join(root, 'electron', name), archive: name });
  files.push({ source: path.join(root, 'build', 'icons', '128x128.png'), archive: 'tray-icon.png' });
  const hashes = [];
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
    /^\/ssh-node(?:\/|$)|^\/server\/todo-lists\.mjs$|\/mermaid\.min[-.]|\.devkit-plugin$/.test(name));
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
