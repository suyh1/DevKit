import { mkdir, readFile } from "node:fs/promises";
import { atomicFile } from "./atomic-file.mjs";
import path from "node:path";
import { initialApiState, validateApiState } from "../shared/api-workspace.mjs";
import { acquireProjectLock } from "./project-lock.mjs";

// Explicit allowlist shared by desktop and authorized read-only clients.
// In particular, never include endpoint credentials, examples or environments.
export function apiSummary({ projects }) {
  return { projects: projects.map(({ id, name, endpoints }) => ({
    id, name, endpoints: endpoints.map(({ id, name, method, path, group }) => ({ id, name, method, path, group })),
  })) };
}

export async function createApiWorkspace(directory) {
  const folder = path.join(directory, "http");
  await mkdir(folder, { recursive: true });
  const unlock = await acquireProjectLock(folder);
  const filename = path.join(folder, "api-workspace.json");
  // A successful save reuses the previous immutable version verbatim.
  const encoded = new WeakMap();
  function encode(state) {
    if (state === null) return Buffer.from("null");
    if (!encoded.has(state)) encoded.set(state, Buffer.from(JSON.stringify(state)));
    return encoded.get(state);
  }
  function atomic({ current, previous }) {
    return atomicFile(filename, [
      Buffer.from('{"current":'), encode(current), Buffer.from(',"previous":'), encode(previous), Buffer.from('}'),
    ]);
  }
  let envelope;
  try {
    let bytes;
    try {
      bytes = await readFile(filename, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (bytes !== undefined) {
      const parsed = JSON.parse(bytes);
      envelope = {
        current: validateApiState(parsed.current),
        previous:
          parsed.previous === null ? null : validateApiState(parsed.previous),
      };
    } else {
      envelope = { current: initialApiState(), previous: null };
      await atomic(envelope);
    }
  } catch (error) {
    await unlock();
    throw new Error(
      `API工作区无法读取，原文件已保留：${filename}\n${error.message}`,
    );
  }
  let queue = Promise.resolve();
  const transaction = (action) => {
    const next = queue.then(action);
    queue = next.catch(() => {});
    return next;
  };
  const result = () =>
    structuredClone({
      state: envelope.current,
      canRestore: !!envelope.previous,
      directory: folder,
    });
  async function commit(data, revision) {
    if (revision !== envelope.current.revision)
      throw new Error("API工作区已被更新，请刷新后重试；当前草稿仍保留。");
    if (!Number.isSafeInteger(data?.revision) || data.revision < 0 || Array.isArray(data))
      throw new Error("API工作区格式或版本无效。");
    const next = {
      current: validateApiState({ ...data, revision: revision + 1 }),
      previous: envelope.current,
    };
    await atomic(next);
    envelope = next;
    return result();
  }
  return {
    get: options => transaction(() => options?.summary === true ? apiSummary(envelope.current) : result()),
    save: (data, revision) =>
      transaction(() => commit(data, revision)),
    restore: (revision) =>
      transaction(() => {
        if (!envelope.previous) throw new Error("没有可恢复的上次保存。");
        return commit(envelope.previous, revision);
      }),
    close: async () => {
      await queue;
      await unlock();
    },
  };
}
