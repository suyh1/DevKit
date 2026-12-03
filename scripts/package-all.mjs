import { readFile, copyFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { artifactDirectory, plainPath, root } from './desktop-files.mjs';
import { buildFingerprint, checkReleaseDirectory, receiptSchema, releaseTargets, runtime, validateIdentity } from './release-integrity.mjs';
import { copyReadme, updateReadme } from './update-readme.mjs';
import { cleanArtifacts } from './clean-artifacts.mjs';

const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
if (process.argv.slice(2).some(argument => argument !== '--collect-only')) throw new Error('Supported option: --collect-only (collect already-built current-version packages)');
await updateReadme();
const targets = releaseTargets(manifest.version);
const buildSha256 = await buildFingerprint(root);
const output = await artifactDirectory(`release-${manifest.version}`);
await checkReleaseDirectory(output, manifest.version);
const checksums = [], files = [], sources = [];
for (const target of targets) {
  let source = path.join(root, 'artifacts', target.folder, target.name);
  try { await plainPath(source); }
  catch (error) { if (error.code !== 'ENOENT') throw error; source = path.join(output, target.name); }
  const bytes = await readFile(await plainPath(source));
  const identity = JSON.parse(await readFile(await plainPath(`${source}.build.json`), 'utf8'));
  validateIdentity(identity, target, manifest.version, bytes, buildSha256);
  sources.push({ source, target });
  checksums.push(`${identity.sha256}  ${target.name}`);
  files.push(identity);
}
for (const { source, target } of sources) {
  const destination = path.join(output, target.name);
  if (source === destination) continue;
  await copyFile(source, destination);
  await copyFile(`${source}.build.json`, `${destination}.build.json`);
}
// Verify the destination, not just the source: a concurrent rebuild between
// the two passes must not leave a seemingly valid aggregate manifest.
for (const [i, target] of targets.entries()) {
  const dest = path.join(output, target.name);
  const receipt = JSON.parse(await readFile(await plainPath(`${dest}.build.json`)));
  validateIdentity(receipt, target, manifest.version, await readFile(await plainPath(dest)), buildSha256);
  if (receipt.sha256 !== files[i].sha256 || receipt.executableSha256 !== files[i].executableSha256) throw new Error(`Package changed during collection: ${target.name}`);
}
await writeFile(path.join(output, 'SHA256SUMS'), checksums.join('\n') + '\n');
await writeFile(path.join(output, 'release.json'), JSON.stringify({ schema: receiptSchema, runtime, version: manifest.version, buildSha256, files }, null, 2) + '\n');
await copyReadme(output);
await cleanArtifacts({ deduplicate: true });
console.log(`All packages and SHA256SUMS: ${output}`);
