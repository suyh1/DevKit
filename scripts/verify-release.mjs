import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';
import { plainPath, root } from './desktop-files.mjs';
import { buildFingerprint, checkReleaseDirectory, releaseTargets, receiptSchema, runtime, validateIdentity } from './release-integrity.mjs';

const { version } = JSON.parse(await readFile(path.join(root, 'package.json')));
const folder = path.resolve(process.argv[2] || path.join(root, 'artifacts', `release-${version}`));
await checkReleaseDirectory(folder, version);
const manifest = JSON.parse(await readFile(path.join(folder, 'release.json')));
const targets = releaseTargets(version), buildSha256 = await buildFingerprint(root);
if (manifest.schema !== receiptSchema || manifest.runtime !== runtime || 'electron' in manifest || manifest.version !== version || manifest.buildSha256 !== buildSha256 || manifest.files?.length !== targets.length) throw new Error('Not a current native release manifest');
const lines = [];
for (const target of targets) {
  const filename = path.join(folder, target.name);
  const bytes = await readFile(await plainPath(filename));
  const identity = manifest.files.find(f => f.name === target.name);
  assert.ok(identity, `Missing release entry: ${target.name}`);
  validateIdentity(identity, target, version, bytes, buildSha256);
  // GitHub releases carry the receipts inside release.json. Local aggregates
  // also retain the target sidecars; a conflicting one must fail verification.
  const sidecar = await plainPath(`${filename}.build.json`).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (sidecar) assert.deepEqual(JSON.parse(await readFile(sidecar)), identity, `Release entry differs from build receipt: ${target.name}`);
  lines.push(`${identity.sha256}  ${target.name}`);
}
assert.equal(await readFile(path.join(folder, 'SHA256SUMS'), 'utf8'), lines.join('\n') + '\n');
console.log(`Verified four native ${version} installers; shared source fingerprint ${buildSha256}`);