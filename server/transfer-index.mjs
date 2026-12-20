import { createHash } from 'node:crypto';
import { lstat, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { atomicFile } from './atomic-file.mjs';
import { fail } from './collab-record.mjs';

const limit = 48 * 1024 * 1024;
const digest = content => createHash('sha256').update(content).digest('hex');
const invalid = () => fail(500, '快传文字文件无效，请检查主机备份。');
const concurrency = 4;
// Wait for in-flight writes before unwinding a failed migration.
async function batches(items, operation) {
  for (let i = 0; i < items.length; i += concurrency) {
    const results = await Promise.allSettled(items.slice(i,i+concurrency).map(operation));
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
}

export async function verifyTransferRestore(directory) {
  const file = path.join(directory, 'collaboration', 'transfer.json');
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size > limit) invalid();
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  try {
    const rows = JSON.parse(await readFile(file, 'utf8'));
    if (!Array.isArray(rows) || rows.some(row => typeof row?.id !== 'string' || !/^[a-f0-9-]{36}$/.test(row.id))) invalid();
    await openTransferIndex(file, rows);
  } catch (cause) {
    throw new Error('快传索引或长文字文件缺失或损坏，请重新选择完整的配置备份。', { cause });
  }
}

// Messages are immutable. Keep small messages inline, and publish the index
// only after the bodies it references are durable. Old inline indexes remain
// readable and migrate on the next successful change.
export async function openTransferIndex(file, rows) {
  const filename = id => path.join(path.dirname(file), 'transfer-text-' + id + '.json');
  const refs = new WeakMap();
  let current = new Set();
  let total = 0;
  const seen = new Set();
  await batches(rows, async row => {
    if (seen.has(row.id)) invalid();
    seen.add(row.id);
    if (!Object.hasOwn(row, 'textDigest')) return;
    const { textDigest } = row;
    if (row.kind === 'file' || Object.hasOwn(row, 'text') || typeof textDigest !== 'string' || !/^[a-f0-9]{64}$/.test(textDigest)) invalid();
    const name = filename(row.id);
    const info = await lstat(name);
    if (!info.isFile() || info.size > 64000 * 6 + 2 || (total += info.size) > limit) invalid();
    const bytes = await readFile(name);
    if (digest(bytes) !== textDigest) invalid();
    const text = JSON.parse(bytes.toString('utf8'));
    if (typeof text !== 'string' || text.length > 64000 || Buffer.byteLength(text) !== row.size) invalid();
    delete row.textDigest;
    row.text = text;
    current.add(row.id);
    refs.set(row, { textDigest, size:bytes.length });
  });

  const discard = async id => {
    try { await unlink(filename(id)); }
    catch (e) { if (e.code !== 'ENOENT') console.warn('未能清理快传文字文件', e.code); }
  };
  return async function save(next, authorize) {
    const keep = new Set(), pending = [];
    let extraBytes = 0;
    const compact = next.map(row => {
      if (row.kind === 'file' || row.text.length < 4096) return row;
      const { text, ...metadata } = row;
      let ref = refs.get(row);
      if (!ref) {
        const bytes = Buffer.from(JSON.stringify(text));
        ref = { textDigest:digest(bytes), size:bytes.length };
        pending.push({ row, ref, bytes });
      }
      // Count the original JSON representation, including quotes and escapes.
      extraBytes += ref.size - 66 - ('textDigest'.length - 'text'.length);
      keep.add(row.id);
      return { ...metadata, textDigest:ref.textDigest };
    });
    const json = JSON.stringify(compact);
    if (Buffer.byteLength(json) + extraBytes > limit) fail(413, '栏目存储已满，请删除旧项目。');
    const written = [];
    try {
      await batches(pending, async ({row, bytes}) => {
        await atomicFile(filename(row.id), bytes, 0o600, { beforeReplace:authorize });
        written.push(row.id);
      });
      await atomicFile(file, json, 0o600, { beforeReplace:authorize });
    } catch (error) {
      await batches(written, discard);
      throw error;
    }
    for (const { row, ref } of pending) refs.set(row, ref);
    await batches([...current].filter(id => !keep.has(id)), discard);
    current = keep;
  };
}
