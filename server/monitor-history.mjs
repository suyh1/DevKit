import { randomUUID } from 'node:crypto';
import { lstat, readFile, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { atomicFile } from './atomic-file.mjs';

export const monitorSegment = /^samples-v2-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.json$/;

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
    if (!Object.hasOwn(runtime, 'sampleFile')) {
      checkSamples(runtime.samples);
      continue;
    }
    const name = runtime.sampleFile;
    if (data.schemaVersion !== 2 || typeof name !== 'string' || !monitorSegment.test(name) || runtime.samples !== undefined || names.has(name))
      throw new Error('监控历史索引无效。');
    names.set(name, id);
  }
  return names;
}

// Reject an incomplete segmented backup in staging, before replacing live data.
export async function verifyMonitorRestore(root) {
  const folder = path.join(root, 'monitor'), index = path.join(folder, 'monitors.json');
  const directory = await lstat(folder).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!directory) return;
  if (!directory.isDirectory()) throw new Error('监控历史目录无效。');
  const info = await lstat(index).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!info) return;
  if (!info.isFile() || info.size > 128_000_000) throw new Error('监控历史索引无效。');
  const data = JSON.parse(await readFile(index, 'utf8'));
  if (data?.schemaVersion === 2) await monitorHistory(folder).load(data);
}

// Samples are immutable after publication. Keep small histories inline and
// replace only changed large histories, with monitors.json as the commit point.
export function monitorHistory(folder) {
  const file = name => path.join(folder, name);
  let references = new Map();
  const discard = name => unlink(file(name)).catch(() => {}); // retry orphan cleanup on next startup
  async function load(data) {
    for (const [name, id] of monitorSegments(data)) {
      const runtime = data.runtime[id];
      const info = await lstat(file(name)).catch(error => {
        if (error.code === 'ENOENT') throw new Error('监控历史分卷缺失。');
        throw error;
      });
      if (!info.isFile() || info.size > 8_000_000) throw new Error('监控历史分卷无效。');
      const result = JSON.parse(await readFile(file(name), 'utf8'));
      if (result.id !== id) throw new Error('监控历史分卷与监控项不一致。');
      checkSamples(result.samples);
      runtime.samples = result.samples;
      delete runtime.sampleFile;
      references.set(id, { name, samples: runtime.samples });
    }
  }
  async function clean() {
    const active = new Set([...references.values()].map(item => item.name));
    for (const name of await readdir(folder)) if (monitorSegment.test(name) && !active.has(name)) await discard(name);
  }
  async function save(data) {
    const next = new Map(), created = [], runtime = Object.create(null);
    try {
      for (const [id, item] of Object.entries(data.runtime)) {
        const { samples, ...rest } = item;
        if (samples.length <= 60) { runtime[id] = item; continue; }
        let entry = references.get(id);
        if (entry?.samples !== samples) {
          entry = { name: 'samples-v2-' + randomUUID() + '.json', samples };
          const bytes = Buffer.from(JSON.stringify({ id, samples }));
          if (bytes.length > 8_000_000) throw new Error('监控历史分卷过大。');
          await atomicFile(file(entry.name), bytes);
          created.push(entry.name);
        }
        runtime[id] = { ...rest, sampleFile: entry.name };
        next.set(id, entry);
      }
      const bytes = Buffer.from(JSON.stringify({ ...data, schemaVersion: next.size ? 2 : 1, runtime }));
      if (bytes.length > 128_000_000) throw new Error('监控存储超过 128 MB。');
      await atomicFile(file('monitors.json'), bytes);
    } catch (error) {
      for (const name of created) await discard(name);
      throw error;
    }
    const previous = references; references = next;
    for (const [id, entry] of previous) if (entry !== next.get(id)) await discard(entry.name);
  }
  return { load, clean, save };
}
