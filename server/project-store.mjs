import {
  mkdir,
  readFile,
  lstat,
  unlink,
  readdir,
  copyFile,
} from "node:fs/promises";
import path from "node:path";
import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { atomicFile } from "./atomic-file.mjs";
import { initialState, validateState } from "../shared/projects.mjs";
import { acquireProjectLock } from "./project-lock.mjs";

export const profileFilename = (id) => {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(id))
    throw new Error("档案文件标识无效。");
  // Hex encoding avoids case-insensitive filename collisions on Windows.
  return `profile-${Buffer.from(id).toString("hex")}.json`;
};

export async function readProjectEnvelope(directory) {
  const input = JSON.parse(
    await readFile(path.join(directory, "projects.json"), "utf8"),
  );
  return loadProjectEnvelope(directory, input);
}

async function loadProjectEnvelope(directory, input) {
  if (input.current?.schemaVersion === 2) {
    if (!Array.isArray(input.current.profiles))
      throw new Error("档案索引无效。");
    input.current.profiles = await Promise.all(
      input.current.profiles.map(async ({ id }) => {
        const profile = await readFile(
          path.join(directory, profileFilename(id)),
          "utf8",
        )
          .then(JSON.parse)
          .catch((error) => {
            throw new Error(`档案 ${id} 无法读取：${error.message}`);
          });
        if (profile.id !== id) throw new Error("档案文件与索引不匹配。");
        return profile;
      }),
    );
  }
  return validateProjectEnvelope(input);
}

export function validateProjectEnvelope(input) {
  if (!input || typeof input !== "object") throw new Error("项目数据无效。");
  const current = validateState(input.current);
  if (!Array.isArray(input.snapshots) || input.snapshots.length > 30)
    throw new Error("快照列表无效。");
  const ids = new Set();
  const snapshots = input.snapshots.map((snapshot) => {
    if (
      !snapshot ||
      typeof snapshot.id !== "string" ||
      ids.has(snapshot.id) ||
      typeof snapshot.name !== "string" ||
      !Number.isFinite(Date.parse(snapshot.createdAt))
    )
      throw new Error("快照元数据无效。");
    ids.add(snapshot.id);
    return {
      id: snapshot.id,
      name: snapshot.name,
      createdAt: snapshot.createdAt,
      state: validateState(snapshot.state),
    };
  });
  return { current, snapshots };
}

import { configGroup, organizeConfigs } from './config-layout.mjs';

export async function createProjectStore(root) {
  await mkdir(root, { recursive: true });
  const releaseLock = await acquireProjectLock(root);
  let directory, sharing;
  try {
    await organizeConfigs(root);
    directory = await configGroup(root, 'projects');
    sharing = await configGroup(root, 'sharing');
  } catch (error) { await releaseLock(); throw error; }
  const filename = path.join(directory, "projects.json");
  const journal = path.join(directory, ".projects-pending.json");
  // Preserve the recovery format and all 30 snapshots. Reuse the same
  // encoded snapshot bytes in both journal and index until eviction.
  const encoded = new WeakMap();
  function writeEnvelope(file, current, snapshots) {
    const chunks = [Buffer.from('{"current":' + JSON.stringify(current) + ',"snapshots":[')];
    for (const snapshot of snapshots) {
      if (chunks.length > 1) chunks.push(Buffer.from(','));
      if (!encoded.has(snapshot)) encoded.set(snapshot, Buffer.from(JSON.stringify(snapshot)));
      chunks.push(encoded.get(snapshot));
    }
    chunks.push(Buffer.from(']}'));
    return atomicFile(file, chunks);
  }
  const profiles = new Map();
  async function stamp(file) {
    try {
      const info = await lstat(file, { bigint: true });
      if (info.isFile()) return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  async function saveProfile(name, profile) {
    const file = path.join(directory, name), cached = profiles.get(name);
    const bytes = JSON.stringify(profile, null, 2);
    let signature = await stamp(file);
    if (signature && signature === cached?.signature && cached.bytes === bytes) return;
    // External edits and interrupted saves invalidate the last known bytes.
    if (!signature || (await readFile(file, "utf8")) !== bytes) {
      await atomicFile(file, bytes);
      signature = await stamp(file);
    }
    profiles.set(name, { signature, bytes });
  }
  let envelope;
  async function materialize(next) {
    const files = new Set();
    for (const profile of next.current.profiles) {
      const name = profileFilename(profile.id);
      files.add(name);
      await saveProfile(name, profile);
    }
    await writeEnvelope(filename, {
      schemaVersion: 2,
      revision: next.current.revision,
      profiles: next.current.profiles.map(({ id }) => ({ id })),
    }, next.snapshots);
    for (const name of profiles.keys()) if (!files.has(name)) profiles.delete(name);
    for (const file of await readdir(directory)) {
      if (
        /^profile-(?:[a-f0-9]{2}){1,80}\.json$/.test(file) &&
        !files.has(file)
      )
        await unlink(path.join(directory, file));
    }
    await unlink(journal);
  }
  let pending;
  async function recover() {
    if (!pending) return;
    await materialize(pending);
    envelope = pending;
    pending = undefined;
  }
  async function persist(next) {
    await writeEnvelope(journal, next.current, next.snapshots);
    pending = next;
    await recover();
  }
  try {
    let journalBytes;
    try {
      journalBytes = await readFile(journal, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (journalBytes !== undefined) {
      pending = validateProjectEnvelope(JSON.parse(journalBytes));
      await recover();
    }
    let raw;
    try {
      if (!envelope) raw = JSON.parse(await readFile(filename, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT")
        throw new Error(`项目数据无法读取，原文件已保留：${error.message}`);
    }
    if (raw !== undefined) {
      try {
        envelope = await loadProjectEnvelope(directory, raw);
        if (raw.current.schemaVersion === 1) {
          await copyFile(
            filename,
            path.join(directory, "projects.v1.backup.json"),
            constants.COPYFILE_EXCL,
          ).catch((error) => {
            if (error.code !== "EEXIST") throw error;
          });
          await persist(envelope);
        }
      } catch (error) {
        throw new Error(`项目数据无法读取，原文件已保留：${error.message}`);
      }
    } else if (!envelope) {
      envelope = { current: initialState(), snapshots: [] };
      await persist(envelope);
    }
  } catch (error) {
    await releaseLock();
    throw error;
  }
  let queue = Promise.resolve();
  const clone = (value) => structuredClone(value);
  function transaction(action) {
    const promise = queue.then(async () => {
      await recover();
      return action();
    });
    queue = promise.catch(() => {});
    return promise;
  }
  async function commit(data, name) {
    if (!Number.isSafeInteger(data?.revision) || data.revision < 0)
      throw new Error("项目格式或版本无效。");
    const current = validateState({
      ...data,
      revision: envelope.current.revision + 1,
    });
    const backup = {
      id: randomUUID(),
      name,
      createdAt: new Date().toISOString(),
      state: envelope.current,
    };
    const next = {
      current,
      snapshots: [backup, ...envelope.snapshots].slice(0, 30),
    };
    await persist(next);
    envelope = next;
    return clone(current);
  }
  function checkRevision(revision) {
    if (revision !== envelope.current.revision) {
      const error = new Error(
        "其他使用者已更新数据。请刷新后合并修改；当前编辑内容仍保留。",
      );
      error.status = 409;
      throw error;
    }
  }
  return {
    directory: root,
    summary: () => transaction(async () => ({
      profiles: envelope.current.profiles.map(({ id, name, projects }) =>
        ({ id, name, projects: projects.map(({ id, name }) => ({ id, name })) })),
    })),
    get: () =>
      transaction(async () => {
        return clone(envelope.current);
      }),
    save: (data, revision) =>
      transaction(async () => {
        checkRevision(revision);
        return commit(data, "修改前自动备份");
      }),
    snapshots: () =>
      transaction(async () => {
        return envelope.snapshots.map(({ state, ...meta }) => ({
          ...meta,
          projects: state.profiles.reduce(
            (count, profile) => count + profile.projects.length,
            0,
          ),
          profiles: state.profiles.length,
        }));
      }),
    snapshot: (id) =>
      transaction(async () => {
        const snapshot = envelope.snapshots.find((item) => item.id === id);
        if (!snapshot) throw new Error("快照不存在。");
        return clone(snapshot.state);
      }),
    backup: (name) =>
      transaction(async () => {
        if (typeof name !== "string" || !name.trim() || name.length > 100)
          throw new Error("快照名称需为 1–100 字符。");
        const snapshot = {
          id: randomUUID(),
          name: name.trim(),
          createdAt: new Date().toISOString(),
          state: envelope.current,
        };
        const next = {
          ...envelope,
          snapshots: [snapshot, ...envelope.snapshots].slice(0, 30),
        };
        await persist(next);
        envelope = next;
        return snapshot.id;
      }),
    restore: (id, revision) =>
      transaction(async () => {
        checkRevision(revision);
        const snapshot = envelope.snapshots.find((item) => item.id === id);
        if (!snapshot) throw new Error("快照不存在。");
        return commit(snapshot.state, "恢复前自动备份");
      }),
    settings: async () => {
      try {
        return JSON.parse(
          await readFile(path.join(sharing, "sharing.json"), "utf8"),
        );
      } catch (error) {
        if (error.code === "ENOENT") return {};
        throw error;
      }
    },
    saveSettings: (value) =>
      transaction(() => atomicFile(path.join(sharing, "sharing.json"), JSON.stringify(value, null, 2))),
    close: async () => {
      await queue;
      await releaseLock();
    },
  };
}
