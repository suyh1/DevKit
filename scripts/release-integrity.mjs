import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { plainPath } from './desktop-files.mjs';

export const runtime = 'devkit-native-workbench';
export const receiptSchema = 'devkit.native-installer.v1';
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const hashPattern = /^[a-f0-9]{64}$/;

export function releaseTargets(version) {
  if (!/^\d+\.\d+\.\d+(?:-rust\.[1-9]\d*)?$/.test(version)) throw new Error('Invalid desktop release version');
  return [
    { platform: 'win32', arch: 'x64', format: 'nsis', triple: 'x86_64-pc-windows-msvc', folder: 'windows-x64', name: `DevKit_${version}_x64-setup.exe` },
    { platform: 'linux', arch: 'x64', format: 'deb', triple: 'x86_64-unknown-linux-gnu', folder: 'linux-x64', name: `DevKit_${version}-1_amd64.deb` },
    { platform: 'linux', arch: 'arm64', format: 'deb', triple: 'aarch64-unknown-linux-gnu', folder: 'linux-arm64', name: `DevKit_${version}-1_arm64.deb` },
    { platform: 'darwin', arch: 'arm64', format: 'dmg', triple: 'aarch64-apple-darwin', folder: 'macos-arm64', name: `DevKit_${version}_arm64.dmg` },
  ];
}

// Hash native source (including embedded markup/styles), locked dependencies,
// packaging rules and shipped documentation. No dist/, staged runtime or git-HEAD proxy.
export async function buildFingerprint(root) {
  const inputs = [
    'rust/native-workbench/Cargo.toml', 'rust/native-workbench/Cargo.lock', 'rust/text-tools/Cargo.toml',
    'scripts/package-desktop.mjs', 'scripts/release-integrity.mjs', 'scripts/desktop-files.mjs',
    'rust/packaging/desktop.nsi', 'rust/ui-home/LICENSE-lucide', 'LICENSE', 'README.md',
    'build/icons/128x128.png', 'build/icons/icon.ico', 'build/icons/icon.icns',
  ];
  async function walk(folder) {
    for (const entry of await readdir(path.join(root, folder), { withFileTypes: true })) {
      const file = `${folder}/${entry.name}`;
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile()) inputs.push(file);
      else throw new Error(`Unsupported build input: ${file}`);
    }
  }
  for (const dir of ['rust/native-workbench/src', 'rust/text-tools/src']) await walk(dir);
  for (const dir of ['src', 'shared']) {
    for (const entry of await readdir(path.join(root, dir))) if (entry.endsWith('.css')) inputs.push(`${dir}/${entry}`);
  }
  const hash = createHash('sha256');
  for (const file of inputs.sort()) hash.update(`${file}\0${sha256(await readFile(await plainPath(path.join(root, file))))}\n`);
  return hash.digest('hex');
}

export function checkNativeBinary(b, target) {
  const pe = b.length >= 64 ? b.readUInt32LE(60) : 0;
  const valid = target.platform === 'win32' ? b.toString('ascii', 0, 2) === 'MZ' && pe >= 64 && pe + 26 <= b.length && b.readUInt32LE(pe) === 0x4550 && b.readUInt16LE(pe + 4) === 0x8664 && b.readUInt16LE(pe + 24) === 0x20b
    : target.platform === 'linux' ? b.length >= 64 && b.subarray(0, 6).equals(Buffer.from([0x7f, 69, 76, 70, 2, 1])) && [2, 3].includes(b.readUInt16LE(16)) && b.readUInt16LE(18) === (target.arch === 'x64' ? 62 : 183)
    : target.platform === 'darwin' && b.length >= 32 && b.readUInt32LE(0) === 0xfeedfacf && b.readUInt32LE(4) === 0x0100000c && b.readUInt32LE(12) === 2;
  if (!valid) throw new Error(`Not the expected native executable for ${target.triple}`);
}

export function validateIdentity(identity, target, version, bytes, buildSha256) {
  if (identity.schema !== receiptSchema || identity.runtime !== runtime || 'electron' in identity || identity.version !== version ||
      ['name', 'platform', 'arch', 'format', 'triple'].some(key => identity[key] !== target[key])) throw new Error(`Wrong native package identity: ${target.name}`);
  if (!hashPattern.test(buildSha256) || identity.buildSha256 !== buildSha256 || !hashPattern.test(identity.executableSha256)) throw new Error(`Stale or incomplete native build: ${target.name}`);
  if (!bytes.length || identity.bytes !== bytes.length || identity.sha256 !== sha256(bytes)) throw new Error(`Package checksum / size mismatch: ${target.name}`);
  const valid = target.format === 'nsis' ? bytes.toString('ascii', 0, 2) === 'MZ' : target.format === 'deb' ? bytes.toString('ascii', 0, 8) === '!<arch>\n' : bytes.length >= 512 && bytes.toString('ascii', bytes.length - 512, bytes.length - 508) === 'koly';
  if (!valid) throw new Error(`Unexpected installer format: ${target.name}`);
}

// A reused release directory may contain an old unpacked desktop or an extra
// installer. Do not delete unknown files, and never bless such a directory.
export async function checkReleaseDirectory(dir, version) {
  const allowed = new Set(['README.md', 'LICENSE', 'SHA256SUMS', 'release.json', `DevKit_ProjectCenter_${version}_node24.zip`,
    'PROJECT-SERVER-SHA256SUMS', 'project-server.json', 'project-server-verification.json']);
  for (const { name } of releaseTargets(version)) { allowed.add(name); allowed.add(`${name}.build.json`); }
  await plainPath(dir, true);
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name === 'docs') {
      for (const file of await readdir(path.join(dir, 'docs'), { recursive: true, withFileTypes: true })) {
        if (!file.isDirectory() && !(file.isFile() && /\.(?:md|txt|pdf|png)$/i.test(file.name))) throw new Error(`Unexpected release document: ${file.name}`);
      }
      continue;
    }
    if (entry.isFile() && allowed.has(entry.name)) continue;
    throw new Error(`Unexpected release entry (move it aside before collecting): ${entry.name}`);
  }
}