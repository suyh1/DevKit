import { lstat, readdir, readFile, realpath, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './desktop-files.mjs';
import { fileDigest as digest, isPluginData } from './release-integrity.mjs';
import { libraryName } from '../shared/plugin-catalog-v3.mjs';
import { catalogLimit, validateCatalog } from '../server/plugin-catalog.mjs';

const versionPattern = '(\\d+\\.\\d+\\.\\d+(?:-[\\da-zA-Z.-]+)?)';
const releasePattern = new RegExp(`^release-${versionPattern}$`);
const backupPattern = new RegExp(`^previous-release-${versionPattern}-\\d{8}-\\d{6}$`);
const packagePattern = new RegExp(`^DevKit_${versionPattern}(?:_(x64|arm64)-setup\\.exe|-1_(amd64|arm64)\\.deb|_(x64|arm64)\\.dmg)$`);
const rpmPattern = new RegExp(`^DevKit-(\\d+\\.\\d+\\.\\d+)-1\\.(x86_64|aarch64)\\.rpm$`);
const installer = name => name.match(packagePattern) || name.match(rpmPattern);
const targetPattern = /^(?:(?:windows|linux|macos)-(?:x64|arm64)|linux-(?:x64|arm64)-rpm)$/;
// The offline command is generated inside desktop staging / desktop-package-* only.
// Never remove a user's standalone scripts or inputs by extension.
const workDirectories = new Set(['desktop-runtime', 'desktop-staging', 'electron-smoke', 'generated-java', 'portal-regression', 'sharing-smoke']);
const targetMetadata = new Set(['docs', 'README.md', 'README.zh-CN.md', 'app-icon.svg', 'LICENSE', 'runtime-report.json', 'SHA256SUMS']);
const builderFiles = new Set(['builder-debug.yml', 'builder-effective-config.yaml', 'latest.yml', 'latest-mac.yml']);
const nsisPayload = new RegExp(`^DevKit-${versionPattern}-x64\\.nsis\\.(?:7z|zip)$`, 'i');
const releaseMetadata = new Set([...targetMetadata, 'ALL-SHA256SUMS', 'PROJECT-SERVER-SHA256SUMS', 'release.json', 'project-server.json', 'project-server-verification.json']);

function compareNumeric(left, right) {
  const a = BigInt(left), b = BigInt(right);
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareVersions(left, right) {
  const parse = version => version.match(/^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/).slice(1);
  const [aMajor, aMinor, aPatch, aPre] = parse(left);
  const [bMajor, bMinor, bPatch, bPre] = parse(right);
  const core = compareNumeric(aMajor, bMajor) || compareNumeric(aMinor, bMinor) || compareNumeric(aPatch, bPatch);
  if (core || aPre === bPre) return core;
  if (!aPre || !bPre) return aPre ? -1 : 1;
  const a = aPre.split('.'), b = bPre.split('.');
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    if (a[index] === b[index]) continue;
    const aNumeric = /^\d+$/.test(a[index]), bNumeric = /^\d+$/.test(b[index]);
    if (aNumeric && bNumeric) return compareNumeric(a[index], b[index]);
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
    return a[index] < b[index] ? -1 : 1;
  }
  return a.length - b.length;
}

function packageVersion(folder, name) {
  const rpm = name.match(rpmPattern);
  if (rpm) return folder === `linux-${rpm[2] === 'x86_64' ? 'x64' : 'arm64'}-rpm` ? rpm[1] : undefined;
  const match = name.match(packagePattern);
  if (!match) return undefined;
  const [, version, windowsArch, debArch, macosArch] = match;
  const expected = windowsArch ? `windows-${windowsArch}` : macosArch ? `macos-${macosArch}` : `linux-${debArch === 'amd64' ? 'x64' : debArch}`;
  return folder === expected ? version : undefined;
}

function isReleaseOutput(entry, version) {
  return entry.isFile() && (installer(entry.name)?.[1] === version
    || entry.name === `DevKit_ProjectCenter_${version}_node24.zip`)
    || entry.isDirectory() && /^DevKit-(win32|linux|darwin)-(x64|arm64)$/.test(entry.name);
}

function isReleaseMetadata(entry, version) {
  if (releaseMetadata.has(entry.name)) return entry.name === 'docs' ? entry.isDirectory() : entry.isFile();
  return entry.isFile() && installer(entry.name.replace(/\.(build\.json|blockmap)$/, ''))?.[1] === version;
}

async function maybeRead(filename) {
  try { return await readFile(filename, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

// A retained version may have several timestamped backups. Remove a backup
// only if every managed file (including build receipts) has an identical
// counterpart in its canonical release. Never traverse links or portable apps.
async function duplicateBackup(source, destination, files, version) {
  const names = new Set(files.filter(file => file.isFile()).map(file => file.name));
  const packages = files.filter(file => file.isFile() && isReleaseOutput(file, version));
  if (!packages.length || files.some(file => !packages.includes(file) && !isReleaseMetadata(file, version))) return false;
  for (const file of packages) {
    const receipt = file.name.endsWith('.zip') ? 'project-server.json' : file.name + '.build.json';
    if (!names.has(receipt)) return false;
  }
  async function compare(left, right, entries) {
    for (const entry of entries) {
      const original = path.join(left, entry.name), copy = path.join(right, entry.name);
      const info = await lstat(copy).catch(error => { if (error.code !== 'ENOENT') throw error; });
      if (!info || (!entry.isFile() && !entry.isDirectory())) return false;
      if (entry.isDirectory()) {
        if (!info.isDirectory() || !await compare(original, copy, await readdir(original, { withFileTypes:true }))) return false;
      } else if (!info.isFile() || !info.size || (await lstat(original)).size !== info.size ||
          await digest(original) !== await digest(copy)) return false;
    }
    return true;
  }
  return compare(source, destination, files);
}

// Historical catalogs are user files. Only a verified V3 inventory can identify
// generated packages, and the file itself must still match its signed content.
async function inventory(folder, publicKey) {
  const file = path.join(folder, libraryName);
  try {
    const info = await lstat(file);
    if (info.isFile() && info.size <= catalogLimit) {
      const source = JSON.parse(await readFile(file, 'utf8'));
      return validateCatalog(source, publicKey);
    }
  } catch {
    // A missing, unreadable or untrusted catalog never authorizes cleanup.
  }
  return [];
}

async function matchesPackage(folder, item) {
  const file = path.join(folder, item.filename);
  const info = await lstat(file);
  return info.isFile() && info.size === item.size && await digest(file) === item.sha256;
}

async function supersededPlugins(folder, files, publicKey) {
  const names = new Set(files.filter(file => file.isFile()).map(file => file.name));
  if (!names.has(libraryName)) return [];
  const current = new Map((await inventory(folder, publicKey)).map(item => [item.id, item]));
  const superseded = [];
  for (const name of names) {
    // Old hash-named packages are safe to discard only alongside a verified replacement.
    const match = /^([a-z][a-z0-9-]{0,63})-([a-f0-9]{64})\.devkit-plugin$/.exec(name);
    if (!match) continue;
    const item = current.get(match[1]);
    if (item && names.has(item.filename) && await matchesPackage(folder, item) &&
        await digest(path.join(folder, name)) === match[2]) superseded.push(path.join(folder, name));
  }
  return superseded;
}

export async function containsPortableData(filename, packages = new Set()) {
  const entries = await readdir(filename, { withFileTypes: true, recursive: true });
  return entries.some(entry => {
    if (entry.isFile() && entry.parentPath === filename && packages.has(entry.name)) return false;
    return isPluginData(entry.name) || (!entry.isFile() && ['configs', 'data'].includes(entry.name.toLowerCase()));
  });
}

export async function cleanArtifacts({ directory = root, includeWork = false, deduplicate = false, dryRun = false, publicKey } = {}) {
  const project = await realpath(directory);
  const known = new Map((await inventory(project, publicKey)).map(item => [item.filename, item]));
  const base = path.join(project, 'artifacts');
  const info = await lstat(base).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!info) return { kept: [], removed: [], protectedPaths: [] };
  if (!info.isDirectory() || path.relative(base, await realpath(base))) throw new Error('Unsafe artifacts directory');

  async function inside(filename) {
    const relative = path.relative(base, await realpath(filename));
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error(`Unsafe cleanup path: ${filename}`);
  }

  const removed = [];
  const protectedPaths = [];
  async function remove(filename, protectPortableData = false, packages) {
    const entry = await lstat(filename).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!entry || entry.isSymbolicLink()) return;
    await inside(filename);
    if (protectPortableData && entry.isDirectory() && await containsPortableData(filename, packages)) {
      protectedPaths.push(path.relative(project, filename));
      return;
    }
    removed.push(path.relative(project, filename));
    if (!dryRun) await rm(filename, { recursive: entry.isDirectory(), force: true, maxRetries: 2 });
  }

  const entries = await readdir(base, { withFileTypes: true });
  const releases = new Map();
  const targets = [];
  const versions = new Set();
  for (const entry of entries.filter(item => item.isDirectory())) {
    const version = entry.name.match(releasePattern)?.[1] ?? entry.name.match(backupPattern)?.[1];
    const filename = path.join(base, entry.name);
    if (version) {
      await inside(filename);
      const files = await readdir(filename, { withFileTypes: true });
      const packages = new Set();
      for (const file of files) {
        const item = known.get(file.name);
        if (file.isFile() && item && await matchesPackage(filename, item)) packages.add(file.name);
      }
      if (files.some(item => isReleaseOutput(item, version))) versions.add(version);
      releases.set(entry.name, { version, files, packages });
    } else if (targetPattern.test(entry.name)) {
      await inside(filename);
      const files = await readdir(filename, { withFileTypes: true });
      const packages = files.filter(file => file.isFile() && packageVersion(entry.name, file.name));
      for (const file of packages) versions.add(packageVersion(entry.name, file.name));
      targets.push({ folder: entry.name, filename, files, packages });
    }
  }

  const kept = [...versions].sort((left, right) => compareVersions(right, left)).slice(0, 2);
  for (const [name, { version, files, packages }] of releases) {
    if (kept.includes(version)) {
      if (deduplicate && backupPattern.test(name)) {
        const source = path.join(base, name), target = 'release-' + version;
        if (releases.has(target) && await duplicateBackup(source, path.join(base, target), files, version)) await remove(source, true);
        else protectedPaths.push(path.relative(project, source));
        continue;
      }
      for (const filename of await supersededPlugins(path.join(base, name), files, publicKey)) await remove(filename);
      continue;
    }
    if (files.every(item => packages.has(item.name) || isReleaseOutput(item, version) || isReleaseMetadata(item, version))) await remove(path.join(base, name), true, packages);
    else protectedPaths.push(path.relative(project, path.join(base, name)));
  }

  for (const target of targets) {
    const deleted = new Set();
    for (const file of target.packages) {
      const version = packageVersion(target.folder, file.name);
      const filename = path.join(target.filename, file.name);
      const duplicate = path.join(base, `release-${version}`, file.name);
      const receipt = `${file.name}.build.json`;
      let redundant = !kept.includes(version);
      if (!redundant && deduplicate && releases.has(`release-${version}`)) {
        await inside(path.dirname(duplicate));
        const aggregateFiles = releases.get(`release-${version}`).files;
        if ([file.name, receipt].every(name => aggregateFiles.some(entry => entry.isFile() && entry.name === name))
            && target.files.some(entry => entry.isFile() && entry.name === receipt)) {
          const receiptText = await maybeRead(`${filename}.build.json`);
          redundant = !!receiptText && receiptText === await maybeRead(`${duplicate}.build.json`)
            && (await lstat(duplicate)).size === (await lstat(filename)).size
            && await digest(duplicate) === await digest(filename);
        }
      }
      if (!redundant) continue;
      await remove(filename);
      await remove(`${filename}.build.json`);
      deleted.add(file.name);
    }
    for (const file of target.files.filter(item => item.isFile())) {
      if (builderFiles.has(file.name) || (target.folder === 'windows-x64' && nsisPayload.test(file.name))
          || (file.name.endsWith('.blockmap') && packageVersion(target.folder, file.name.slice(0, -9)))) await remove(path.join(target.filename, file.name));
    }
    const remaining = target.packages.filter(file => !deleted.has(file.name));
    if (!remaining.length) {
      for (const file of target.files.filter(item => targetMetadata.has(item.name) && isReleaseMetadata(item)))
        await remove(path.join(target.filename, file.name), true);
      if (!dryRun && !(await readdir(target.filename)).length) {
        await inside(target.filename);
        await rmdir(target.filename);
      }
    } else if ((deleted.size || remaining.length > 1) && !dryRun) {
      const hashes = [];
      for (const file of remaining) hashes.push(`${await digest(path.join(target.filename, file.name))}  ${file.name}`);
      const checksums = path.join(target.filename, 'SHA256SUMS');
      if (!target.files.some(file => file.name === 'SHA256SUMS' && !file.isFile())) await writeFile(checksums, `${hashes.join('\n')}\n`);
    }
  }

  if (includeWork) {
    // Only the test runner owns this directory. Never follow the configured offline library.
    const fixtures = entries.find(item => item.isDirectory() && item.name === 'test-plugins');
    if (fixtures) {
      const folder = path.join(base, fixtures.name);
      await inside(folder);
      for (const file of await readdir(folder, { withFileTypes:true })) {
        const item = known.get(file.name);
        if (file.isFile() && item && await matchesPackage(folder, item)) await remove(path.join(folder, file.name));
      }
    }
    for (const entry of entries) {
      const generated = workDirectories.has(entry.name) || /^(desktop-package|project-server-check|nsis-configs|region-overlay|capture-test)-[\da-zA-Z]{6}$/.test(entry.name);
      if ((entry.isDirectory() && generated) || (entry.isFile() && entry.name === 'configs-installer-verification.json')) {
        await remove(path.join(base, entry.name), ['desktop-runtime', 'desktop-staging'].includes(entry.name));
      }
    }
  }
  return { kept, removed, protectedPaths };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--dry-run' && arg !== '--retention-only')) throw new Error('Supported options: --dry-run, --retention-only');
  const full = !args.includes('--retention-only');
  const { kept, removed, protectedPaths } = await cleanArtifacts({ includeWork: full, deduplicate: full, dryRun: args.includes('--dry-run') });
  for (const filename of removed) console.log(`${args.includes('--dry-run') ? 'Would remove' : 'Removed'} ${filename}`);
  for (const filename of protectedPaths) console.log(`Preserved data or unrecognized files in ${filename}`);
  console.log(`Kept package versions: ${kept.join(', ') || 'none'}`);
}
