import { workspaceLoader } from './workspace-loader.mjs';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { openTransferIndex } from './transfer-index.mjs';
import { createTransferService, openTransferFile } from './quick-transfer.mjs';

import { fail } from './collab-record.mjs';

export async function createCollabStore(directory, lan, plugins, { lazy = false } = {}) {
  const folder = path.join(directory, 'collaboration');
  await mkdir(folder, { recursive: true });
  const modules = new Map();
  let transfer, timer;
  async function load(name, file) {
    let rows;
    try {
      rows = JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      rows = [];
    }
    if (
      !Array.isArray(rows) ||
      rows.some((row) => !row || typeof row.id !== 'string' || !/^[a-f0-9-]{36}$/.test(row.id))
    )
      fail(500, '协作数据索引无效。');
    const state = { rows, file, parts: new Map(), version: randomUUID(), queue: Promise.resolve() };
    if (name === 'transfer') {
      state.save = await openTransferIndex(file, rows);
      state.sent = new Map();
      transfer = await createTransferService(folder, rows, () => { state.version = randomUUID(); });
      timer = setInterval(() => request('transfer', 'sweep').catch((error) => console.error(error.message)), 60_000);
      timer.unref();
    }
    return state;
  }
  for (const [name, label] of Object.entries({ transfer: '局域网快传' })) {
    const file = path.join(folder, name + '.json');
    modules.set(name, workspaceLoader(label, file, () => load(name, file)));
  }
  const prepare = name => modules.get(name).load();
  if (!lazy) await prepare('transfer').catch(() => {});
  const handlers = { transfer: args => transfer.request(args) };
  async function request(name, action, input = {}, access = {}) {
    if (!modules.has(name)) fail(404, '栏目不存在。');
    const state = await prepare(name);
    const perform = async () => {
      access.authorize?.();
      const commit = async (rows) => {
        await state.save(rows, access.authorize);
        state.rows = rows;
        state.version = randomUUID();
      };
      const args = { rows: state.rows, commit, action, input: input || {}, access, folder };
      if (action === 'list' && input?.sync === true) {
        if (name === 'transfer') await transfer.request({ ...args, action: 'sweep' });
        if (input.version === state.version) return { version: state.version };
        args.rows = state.rows;
        const items = await handlers[name](args);
        if (input.incremental === true) {
          // Remember IDs only. A restarted host, old tab or missed versions
          // outside this small window automatically receives a complete list.
          const prior = state.sent.get(input.version);
          if (!state.sent.has(state.version)) {
            if (state.sent.size >= 8) state.sent.delete(state.sent.keys().next().value);
            state.sent.set(state.version, new Set(items.filter(row => !row.locked && row.text?.length >= 4096).map(row => row.id)));
          }
          if (prior) for (const row of items) {
            if (prior.has(row.id) && !row.locked && row.text !== undefined) {
              delete row.text;
              row.reuseText = true;
            }
          }
        }
        return { version: state.version, items };
      }
      return handlers[name](args);
    };
    // Serialize writes by upload ID. Metadata changes remain exclusive with all
    // prior parts and later parts wait for that change before checking access.
    if (name === 'transfer' && action === 'part') {
      const id = input?.id;
      if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) fail(404, '上传已结束或过期。');
      let lane = state.parts.get(id);
      if (!lane && state.parts.size >= 12 || lane?.count >= 2) fail(429, '上传队列已满，请稍后重试。');
      if (!lane) { lane = { count: 0, tail: Promise.resolve() }; state.parts.set(id, lane); }
      lane.count++;
      const result = Promise.all([state.queue, lane.tail]).then(perform);
      lane.tail = result.catch(() => {}).finally(() => {
        if (--lane.count === 0) state.parts.delete(id);
      });
      return result;
    }
    const result = Promise.all([state.queue, ...Array.from(state.parts.values(), lane => lane.tail)]).then(perform);
    state.queue = result.catch(() => {});
    return result;
  }
  return {
    request, prepare,
    releaseDirect(owner) { transfer?.release(owner); },
    openTransfer: (input, access) => request('transfer', openTransferFile, input, access),
    async close() {
      await Promise.all([...modules.values()].map(slot => slot.settle()));
      clearInterval(timer);
      await Promise.all([...modules.values()].map(slot => slot.current()?.queue));
      await Promise.all(Array.from(modules.get('transfer').current()?.parts.values() || [], lane => lane.tail));
      await transfer?.close();
    },
  };
}
