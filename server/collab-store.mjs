import { workspaceLoader } from './workspace-loader.mjs';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { atomicFile } from './atomic-file.mjs';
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
    const state = { rows, file, version: randomUUID(), queue: Promise.resolve() };
    if (name === 'transfer') {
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
        const json = JSON.stringify(rows);
        if (Buffer.byteLength(json) > 48 * 1024 * 1024) fail(413, '栏目存储已满，请删除旧项目。');
        await atomicFile(state.file, json, 0o600, { beforeReplace: access.authorize });
        state.rows = rows;
        state.version = randomUUID();
      };
      const args = { rows: state.rows, commit, action, input: input || {}, access, folder };
      if (action === 'list' && input?.sync === true) {
        if (name === 'transfer') await transfer.request({ ...args, action: 'sweep' });
        if (input.version === state.version) return { version: state.version };
        args.rows = state.rows;
        const items = await handlers[name](args);
        return { version: state.version, items };
      }
      return handlers[name](args);
    };
    const result = state.queue.then(perform);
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
      await transfer?.close();
    },
  };
}
