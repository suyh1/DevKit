// Precompressed Nginx representations are part of the same resource. A
// representation which is already being served must never silently go stale.
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { gzip, gunzip, brotliCompress, brotliDecompress, constants } from 'node:zlib';
import { distBase, distLimits } from '../shared/nginx-dist.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const compressGzip = promisify(gzip), compressBr = promisify(brotliCompress);
const expandGzip = promisify(gunzip), expandBr = promisify(brotliDecompress);

export function compressVariant(name, bytes, maxOutputLength = distLimits.single) {
  return name.endsWith('.gz')
    ? compressGzip(bytes, { maxOutputLength })
    : compressBr(bytes, { maxOutputLength, params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
}

export async function inspectVariants(job, inspect) {
  let slot = job.files.length;
  // A differently cased suffix may already name the same destination.
  // Never schedule an implicit write on top of an explicit package file.
  const folded = process.platform === 'win32' || process.platform === 'darwin'
    ? new Set(job.files.map(file => file.name.toLowerCase())) : null;
  const supplied = name => folded ? folded.has(name.toLowerCase()) : job.byName.has(name);
  for (const group of job.groups.values()) {
    const source = job.byName.get(group.base);
    // With a compressed-only input, an existing plain version is authoritative.
    if (!source) {
      if (job.rollback) continue;
      group.original = await inspect(group.base);
      group.exists ||= !!group.original;
      job.dependencies.set(group.base, group.original);
      // With no incoming original we cannot rebuild a neighbouring variant.
      // Lock and compare it, even when it was omitted from the package.
      for (const suffix of ['.br', '.gz']) {
        const name = group.base + suffix;
        if (supplied(name)) continue;
        const other = await inspect(name);
        job.dependencies.set(name, other);
        if (other) {
          group.exists = true;
          group.peer = { name, hash: other.hash, same: true };
        }
      }
      continue;
    }
    const filename = group.base.slice(group.base.lastIndexOf('/') + 1);
    if (source.same || group.base.length > 1021 || filename.length > 252 ||
        (process.platform !== 'win32' && Buffer.byteLength(filename) > 252) ||
        distBase(group.base + '.gz') !== group.base) continue;
    for (const ext of ['.gz', '.br']) {
      const name = group.base + ext;
      if (supplied(name)) continue;
      const before = await inspect(name);
      if (!before) {
        // Also detect a newly created sidecar between review and commit.
        (group.absent ??= []).push(name);
        continue;
      }
      if (job.rollback && job.owned.get(name) !== before.hash)
        throw Error('压缩副本已被外部修改，无法安全回滚：' + name);
      group.exists = true;
      const limit = Math.min(distLimits.single, Math.ceil(source.size * 1.02) + 65536);
      group.extra.push({ name, base: group.base, before, slot: slot++, limit });
    }
  }
}

// Validate uploaded gzip and Brotli streams before touching any live files.
// Cap both an individual expansion and cumulative work across the whole bundle.
export async function prepareVariants(job, read, write) {
  let expanded = 0;
  for (const group of job.groups.values()) {
    if (group.keep || group.members.every(file => file.same)) continue;
    const source = job.byName.get(group.base);
    const expected = source || group.original;
    // A standalone file named *.br or *.gz may be an arbitrary download.
    // Only decode it when there is another representation to compare.
    if (!expected && !group.peer && group.members.length === 1) continue;
    if (!job.rollback) {
      let hash = expected?.hash;
      const variants = group.peer ? [...group.members, group.peer] : group.members;
      for (const file of variants) {
        if (file === source) continue;
        const encoded = await read(file);
        const expand = file.name.endsWith('.gz') ? expandGzip : expandBr;
        let content;
        try {
          content = await expand(encoded, {
            maxOutputLength: Math.max(1, Math.min(expected?.size ?? distLimits.single, distLimits.expanded * 2 - expanded)),
          });
        } catch {
          throw Error('预压缩副本无效、超限或与原文件不匹配，请重新构建：' + file.name);
        }
        expanded += content.length;
        const actual = sha(content);
        if (expanded > distLimits.expanded * 2 || hash && hash !== actual)
          throw Error('预压缩副本与原文件不一致，请重新构建：' + file.name);
        hash = actual;
      }
    }
    if (!group.extra.length) continue;
    const bytes = await read(source);
    for (const file of group.extra) {
      const encoded = await compressVariant(file.name, bytes, file.limit);
      await write(file, encoded);
      file.hash = sha(encoded);
      file.size = encoded.length;
      file.complete = true;
    }
  }
}
