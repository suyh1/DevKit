import { execFileSync } from 'node:child_process';
import { access, readFile, mkdir, copyFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { root } from './desktop-files.mjs';
import { buildFingerprint, releaseTargets, validateIdentity } from './release-integrity.mjs';
import { copyReadme, updateReadme } from './update-readme.mjs';
import { cleanArtifacts } from './clean-artifacts.mjs';

const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const collectOnly = process.argv.includes('--collect-only');
if (process.argv.slice(2).some(argument => argument !== '--collect-only')) throw new Error('Supported option: --collect-only (collect already-built current-version packages)');
await updateReadme();
const targets = releaseTargets(manifest.version);
// RPM and DMG need different build hosts. Collect the non-native inputs
// from matching builds; every package still goes through validateIdentity.
const needsOtherHost = target => target.format === 'rpm' && (process.platform !== 'linux' || process.arch !== target.arch)
  || target.format === 'dmg' && process.platform !== 'darwin';
const output = path.join(root, 'artifacts', `release-${manifest.version}`);
async function existingInput(target) {
  for (const dir of [path.join(root, 'artifacts', target.folder), output]) {
    const source = path.join(dir, target.name);
    try {
      await access(source);
      await access(`${source}.build.json`);
      return source;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  throw Error(`Missing ${target.name} and its .build.json. Build for ${target.platform}-${target.arch} from this same version and source, or collect matching CI artifacts with --collect-only.`);
}
if (!collectOnly) for (const target of targets.filter(needsOtherHost)) await existingInput(target);
// Build sequentially: electron-builder and runtime staging use shared build caches.
for (const target of collectOnly ? [] : targets) {
  // Build only the native RPM alongside its DEB. Other RPMs are collected from matching builders.
  if (target.format === 'rpm' || needsOtherHost(target)) continue;
  const format = target.format === 'deb' && process.platform === 'linux' && target.arch === process.arch
    ? 'deb,rpm' : target.format;
  console.log(`Packaging ${target.folder} (${manifest.version})`);
  execFileSync(process.execPath, [path.join(root, 'scripts/package-desktop.mjs'), `--platform=${target.platform}`, `--arch=${target.arch}`, `--format=${format}`, '--defer-cleanup'], { cwd: root, stdio: 'inherit', windowsHide: true });
}
const buildSha256 = await buildFingerprint(root);
const checksums = [], files = [], sources = [];
for (const target of targets) {
  const source = collectOnly || needsOtherHost(target) ? await existingInput(target)
    : path.join(root, 'artifacts', target.folder, target.name);
  const bytes = await readFile(source);
  const identity = JSON.parse(await readFile(`${source}.build.json`, 'utf8'));
  const sha256 = validateIdentity(identity, target, manifest.version, bytes, buildSha256);
  if (identity.electron !== manifest.devDependencies.electron) throw new Error(`Wrong Electron version: ${target.name}`);
  sources.push({ source, target });
  checksums.push(`${sha256}  ${target.name}`);
  files.push({ target: target.folder, name: target.name, bytes: bytes.length, sha256, buildSha256 });
}
await mkdir(output, { recursive: true });
for (const { source, target } of sources) {
  const destination = path.join(output, target.name);
  if (source === destination) continue;
  await copyFile(source, destination);
  await copyFile(`${source}.build.json`, `${destination}.build.json`);
}
await writeFile(path.join(output, 'SHA256SUMS'), checksums.join('\n') + '\n');
await writeFile(path.join(output, 'release.json'), JSON.stringify({ version: manifest.version, electron: manifest.devDependencies.electron, buildSha256, files }, null, 2) + '\n');
await copyReadme(output);
await cleanArtifacts({ deduplicate: true });
console.log(`All packages and SHA256SUMS: ${output}`);
