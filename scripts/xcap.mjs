import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { unpackTar } from 'modern-tar';

// SHA-256 of the native addon within each lockfile-pinned npm archive.
const targets = {
  'win32-x64': ['win32-x64-msvc', '6c35b478456f35cc1069d340a8f5b021eac3ca24336bb90550b00082687da4a1'],
  'darwin-arm64': ['darwin-arm64', '8c2dc56bd4eee87a423d5ab9595dc1fc1dc952a669b3fabf090a16f85027f067'],
  'linux-x64': ['linux-x64-gnu', 'fe3dd5fc45d86e1847fb54d6188a51c067b86de0e333bfac295b7ef0cc2473b4'],
  'linux-arm64': ['linux-arm64-gnu', '3ee8c43b2dd36a5c5fbc75f30ce4182faae5985c97e018f2d012a910b64a9165'],
};
export function checkXcap(bytes, target) {
  if (createHash('sha256').update(bytes).digest('hex') !== targets[target]?.[1])
    throw Error('Unexpected XCap native module for ' + target);
}

export function checkRpmXcap(bytes, target, receipt) {
  if (!['linux-x64', 'linux-arm64'].includes(target) || target !== 'linux-' + receipt?.arch ||
      createHash('sha256').update(bytes).digest('hex') !== receipt.sha256) {
    throw Error('RPM XCap differs from the source build for ' + target);
  }
}

export async function stageXcap(root, staging, platform, arch, format = 'dir') {
  const key = platform + '-' + arch;
  if (!targets[key]) throw Error('Unsupported XCap target ' + key);
  const output = path.join(staging, 'xcap.node');
  let receipt;
  if (format === 'rpm') {
    if (platform !== 'linux') throw Error('Only Linux RPMs use the glibc 2.28 build');
    receipt = JSON.parse(execFileSync(process.env.DEVKIT_PYTHON || 'python3',
      [path.join(root, 'scripts/build-rpm-xcap.py'), arch, output],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
    checkRpmXcap(await readFile(output), key, receipt);
    console.log('Verified RPM XCap build', receipt);
  } else {
    await stageNpmXcap(root, key, output);
  }
  await licenseXcap(root, staging);
  return receipt;
}

async function stageNpmXcap(root, key, output) {
  const [suffix] = targets[key],
    pkg = 'node-screenshots-' + suffix,
    file = 'node-screenshots.' + suffix + '.node';
  let bytes;
  try {
    bytes = await readFile(path.join(root, 'node_modules', pkg, file));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    // npm omits other architectures, e.g. on the Intel runner producing an Apple Silicon DMG.
    const lock = JSON.parse(await readFile(path.join(root, 'package-lock.json'), 'utf8')).packages[
      'node_modules/' + pkg
    ];
    const response = await fetch(lock.resolved, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw Error('Failed to download ' + pkg);
    const archive = Buffer.from(await response.arrayBuffer());
    if ('sha512-' + createHash('sha512').update(archive).digest('base64') !== lock.integrity)
      throw Error('Bad integrity for ' + pkg);
    const entries = await unpackTar(gunzipSync(archive));
    bytes = entries.find((item) => item.header.name === 'package/' + file)?.data;
  }
  checkXcap(bytes, key);
  await writeFile(output, bytes);
}

async function licenseXcap(root, staging) {
  // The npm metadata declares Apache-2.0 while the bundled LICENSE also carries an MIT notice.
  const notice = await readFile(path.join(root, 'node_modules', 'node-screenshots', 'LICENSE'), 'utf8');
  const apache = await readFile(path.join(root, 'node_modules', 'typescript', 'LICENSE.txt'), 'utf8');
  await writeFile(
    path.join(staging, 'LICENSE-node-screenshots'),
    [
      'node-screenshots / XCap',
      'https://github.com/nashaofu/node-screenshots',
      'https://github.com/nashaofu/xcap',
      notice,
      apache,
    ].join('\n'),
  );
}
