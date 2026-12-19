import { randomUUID } from 'node:crypto';
import { lstat, readFile, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { atomicFile } from './atomic-file.mjs';

export const monitorSegment = /^samples-v[23]-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.json$/;
const tailLimit = 60;
export const tailByteLimit = 256_000;

function checkSamples(samples) {
  if (!Array.isArray(samples) || samples.length > 1440 || samples.some(sample => !sample ||
      typeof sample.at !== 'string' || !Number.isFinite(Date.parse(sample.at)) ||
      typeof sample.ok !== 'boolean' || !Number.isFinite(sample.elapsed) || sample.elapsed < 0))
    throw new Error('监控样本格式无效。');
}

export function monitorSegments(data) {
  if (!data.runtime || typeof data.runtime !== 'object' || Array.isArray(data.runtime) || Object.keys(data.runtime).length > 100)
    throw new Error('监控历史索引无效。');
  const names = new Map();
  for (const [id, runtime] of Object.entries(data.runtime)) {
    if (!runtime || typeof runtime !== 'object') throw new Error('监控历史索引无效。');
    if (!Object.hasOwn(runtime, 'sampleFile') && !Object.hasOwn(runtime, 'sampleTail')) {
      checkSamples(runtime.samples);
      continue;
    }
    if (![2, 3].includes(data.schemaVersion) || runtime.samples !== undefined)
      throw new Error('监控历史索引无效。');
    const add = (name, version) => {
      if (typeof name !== 'string' || !monitorSegment.test(name) || !name.startsWith('samples-v' + version) || names.has(name))
        throw new Error('监控历史索引无效。');
      names.set(name, id);
    };
    add(runtime.sampleFile, 2);
    if (Object.hasOwn(runtime, 'sampleTail')) {
      if (data.schemaVersion !== 3) throw new Error('监控历史索引无效。');
      add(runtime.sampleTail, 3);
    }
  }
  return names;
}

export async function checkMissingMonitorIndex(folder) {
  if ((await readdir(folder)).some(name => monitorSegment.test(name))) throw new Error('监控历史索引缺失。');
}

// Reject an incomplete segmented backup in staging, before replacing live data.
export async function verifyMonitorRestore(root) {
  const folder = path.join(root, 'monitor'), index = path.join(folder, 'monitors.json');
  const directory = await lstat(folder).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!directory) return;
  if (!directory.isDirectory()) throw new Error('监控历史目录无效。');
  const info = await lstat(index).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!info) return checkMissingMonitorIndex(folder);
  if (!info.isFile() || info.size > 128_000_000) throw new Error('监控历史索引无效。');
  const data = JSON.parse(await readFile(index, 'utf8'));
  if ([2, 3].includes(data?.schemaVersion)) await monitorHistory(folder).load(data);
}

// The immutable v2 file is a checkpoint. Until the next checkpoint, a small
// v3 tail records both new samples and how much of that checkpoint expired.
// Only monitors.json publishes the pair, after both files are durable.
export function monitorHistory(folder) {
  const file = name => path.join(folder, name);
  let references = new Map();
  const discard = name => unlink(file(name)).catch(() => {}); // retry orphan cleanup on next startup
  async function readSegment(name, id, limit) {
    const info = await lstat(file(name)).catch(error => {
      if (error.code === 'ENOENT') throw new Error('监控历史分卷缺失。');
      throw error;
    });
    if (!info.isFile() || info.size > limit) throw new Error('监控历史分卷无效。');
    const result = JSON.parse(await readFile(file(name), 'utf8'));
    if (result.id !== id) throw new Error('监控历史分卷与监控项不一致。');
    checkSamples(result.samples);
    return result;
  }
  async function load(data) {
    monitorSegments(data);
    for (const [id, runtime] of Object.entries(data.runtime)) {
      const { sampleFile: name, sampleTail: tail } = runtime;
      if (!name) continue;
      const base = await readSegment(name, id, 8_000_000);
      let offset = 0, count = 0;
      runtime.samples = base.samples;
      if (tail) {
        const delta = await readSegment(tail, id, tailByteLimit);
        offset = delta.offset;
        count = delta.samples.length;
        if (delta.base !== name || !Number.isSafeInteger(offset) || offset < 0 || offset >= base.samples.length ||
            count < 1 || count > tailLimit || base.samples.length - offset + count > 1440)
          throw new Error('监控增量分卷与历史不一致。');
        runtime.samples = base.samples.slice(offset).concat(delta.samples);
      }
      delete runtime.sampleFile;
      delete runtime.sampleTail;
      references.set(id, { name, tail, offset, count, samples: runtime.samples });
    }
  }
  async function clean() {
    const active = new Set([...references.values()].flatMap(item => [item.name, item.tail]));
    for (const name of await readdir(folder)) if (monitorSegment.test(name) && !active.has(name)) await discard(name);
  }
  async function save(data) {
    const next = new Map(), created = [], runtime = Object.create(null);
    async function write(version, value, limit) {
      const name = 'samples-v' + version + '-' + randomUUID() + '.json';
      const bytes = Buffer.from(JSON.stringify(value));
      if (bytes.length > limit) throw new Error('监控历史分卷过大。');
      await atomicFile(file(name), bytes);
      created.push(name);
      return name;
    }
    let schemaVersion = 1;
    try {
      for (const [id, item] of Object.entries(data.runtime)) {
        const { samples, ...rest } = item;
        if (samples.length <= 60) { runtime[id] = item; continue; }
        let entry = references.get(id);
        if (entry?.samples !== samples) {
          // Never infer a suffix from timestamps. Clock changes can prune a
          // noncontiguous set, in which case we need a fresh checkpoint.
          const drop = entry && entry.samples.length + 1 - samples.length;
          if (entry && entry.count < tailLimit && drop >= 0 && drop < entry.samples.length - entry.count &&
              samples.every((sample, index) => index === samples.length - 1 || sample === entry.samples[drop + index])) {
            const offset = entry.offset + drop, count = entry.count + 1;
            const tail = await write(3, { id, base: entry.name, offset, samples: samples.slice(-count) }, tailByteLimit);
            entry = { name: entry.name, tail, offset, count, samples };
          } else {
            entry = { name: await write(2, { id, samples }, 8_000_000), samples, offset: 0, count: 0 };
          }
        }
        schemaVersion = Math.max(schemaVersion, entry.tail ? 3 : 2);
        runtime[id] = { ...rest, sampleFile: entry.name, sampleTail: entry.tail };
        next.set(id, entry);
      }
      const bytes = Buffer.from(JSON.stringify({ ...data, schemaVersion, runtime }));
      if (bytes.length > 128_000_000) throw new Error('监控存储超过 128 MB。');
      await atomicFile(file('monitors.json'), bytes);
    } catch (error) {
      for (const name of created) await discard(name);
      throw error;
    }
    const previous = references; references = next;
    for (const [id, entry] of previous) {
      const current = next.get(id);
      if (entry.tail && entry.tail !== current?.tail) await discard(entry.tail);
      if (entry.name !== current?.name) await discard(entry.name);
    }
  }
  return { load, clean, save };
}
