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
import { createHash, randomUUID } from "node:crypto";
import { atomicFile } from "./atomic-file.mjs";
import { initialState, validateState } from "../shared/projects.mjs";
import { acquireProjectLock } from "./project-lock.mjs";
import { configGroup, legacyGroup, organizeConfigs, projectProfile, projectSnapshot } from './config-layout.mjs';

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

export function projectSnapshotFiles(input) {
  if (!Array.isArray(input?.snapshots) || input.snapshots.length > 30)
    throw new Error("快照列表无效。");
  const files = new Map();
  for (const snapshot of input.snapshots) {
    if (snapshot?.file === undefined) continue; // Inline legacy history.
    if (typeof snapshot.file !== 'string' || !projectSnapshot.test(snapshot.file) ||
        files.has(snapshot.file) || snapshot.state !== undefined)
      throw new Error("项目快照索引无效。");
    files.set(snapshot.file, snapshot);
  }
  return files;
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function snapshotCounts(state) {
  return {
    profiles: state.profiles.length,
    projects: state.profiles.reduce((sum, profile) => sum + profile.projects.length, 0),
  };
}
async function readSnapshot(file, id, expected) {
  const info = await lstat(file).catch(error => {
    if (error.code === 'ENOENT') throw new Error("项目快照文件缺失。");
    throw error;
  });
  if (!info.isFile() || info.size > 4_000_000) throw new Error("项目快照文件无效。");
  const bytes = await readFile(file);
  const hash = digest(bytes);
  if (expected && hash !== expected) throw new Error("项目快照文件已变化，无法使用。请核对原文件或备份。");
  const saved = JSON.parse(bytes.toString('utf8'));
  if (saved.id !== id) throw new Error("项目快照文件与索引不匹配。");
  return { state: validateState(saved.state), hash };
}

// The journal contains the complete current state, while the committed index
// references per-profile files. Both can refer to the same immutable snapshots.
async function loadProjectEnvelope(directory, input, { journal = false, links, flat } = {}) {
  const files = projectSnapshotFiles(input);
  const locate = name => flat?.get(name) ?? path.join(directory, name);
  if (!journal && input.current?.schemaVersion === 2) {
    if (!Array.isArray(input.current.profiles) || input.current.profiles.length > 30)
      throw new Error("档案索引无效。");
    input.current.profiles = await Promise.all(
      input.current.profiles.map(async ({ id }) => {
        const profile = await readFile(
          locate(profileFilename(id)),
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
  const result = validateEnvelope(input, files);
  // Check every file before admitting a generation. Bound concurrent reads
  // and discard validated history bodies in the live store, not in exports.
  const indices = input.snapshots.map((_, index) => index).filter(index => input.snapshots[index].file);
  for (let offset = 0; offset < indices.length; offset += 4) {
    const batch = await Promise.allSettled(indices.slice(offset, offset + 4).map(async index => {
      const snapshot = result.snapshots[index], name = input.snapshots[index].file;
      const { state, hash } = await readSnapshot(locate(name), snapshot.id);
      if (links) links.set(snapshot, { name, hash, counts: snapshotCounts(state) });
      else snapshot.state = state;
    }));
    const failed = batch.find(item => item.status === 'rejected');
    if (failed) throw failed.reason;
  }
  return result;
}

export function validateProjectEnvelope(input) {
  return validateEnvelope(input);
}
function validateEnvelope(input, files) {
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
      ...(files?.has(snapshot.file) ? {} : { state: validateState(snapshot.state) }),
    };
  });
  return { current, snapshots };
}

// Check the layout organizeConfigs will produce, without moving anything.
// A partially installed backup can have roots on both sides of the switch.
export async function verifyProjectRestore(root, installed = new Set(), target = root) {
  const locate = name => path.join(installed.has(name) ? target : root, name);
  const directory = locate('projects');
  const optional = file => lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
  const folder = await optional(directory);
  if (folder && !folder.isDirectory()) throw new Error('项目目录无效。');
  const flat = new Map();
  for (const name of [...await readdir(root), ...installed]) {
    const group = legacyGroup(name);
    if (!group) continue;
    const file = locate(name);
    if (!(await lstat(file)).isFile()) throw new Error('旧配置必须是普通文件：' + name);
    if (await optional(path.join(locate(group), name))) throw new Error('新旧配置同名，请核对备份：' + name);
    if (group === 'projects') flat.set(name, file);
  }
  // A pending save supersedes older profiles and the old index.
  for (const name of ['.projects-pending.json', 'projects.json']) {
    const file = flat.get(name) ?? path.join(directory, name);
    const info = await optional(file);
    if (!info) continue;
    if (!info.isFile() || info.size > 128_000_000) throw new Error('项目索引无效。');
    const input = JSON.parse(await readFile(file, 'utf8'));
    await loadProjectEnvelope(directory, input, { journal: name === '.projects-pending.json', flat });
    return;
  }
  checkMissingIndex([...flat.keys(), ...(folder ? await readdir(directory) : [])]);
}

function checkMissingIndex(names) {
  if (names.some(name => projectSnapshot.test(name) || projectProfile.test(name)))
    throw new Error('项目索引缺失，原文件已保留。');
}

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
  // Keep disk references out of the editable state and snapshot API.
  const links = new WeakMap();
  async function snapshotState(snapshot) {
    const link = links.get(snapshot);
    if (!link) return structuredClone(snapshot.state);
    return (await readSnapshot(path.join(directory, link.name), snapshot.id, link.hash)).state;
  }
  function writeEnvelope(file, current, snapshots) {
    const rows = snapshots.map(snapshot => {
      const name = links.get(snapshot)?.name;
      if (!name) return snapshot; // Recover an old journal without changing its representation.
      const { state, ...meta } = snapshot;
      return { ...meta, file: name };
    });
    return atomicFile(file, JSON.stringify({ current, snapshots: rows }));
  }
  const discard = name => unlink(path.join(directory, name)).catch(() => {}); // Retry after a backup releases its handle.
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
    const active = new Set(next.snapshots.map(snapshot => links.get(snapshot)?.name));
    for (const file of await readdir(directory)) {
      if (projectProfile.test(file) && !files.has(file)) await unlink(path.join(directory, file));
      if (projectSnapshot.test(file) && !active.has(file)) await discard(file);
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
    // The durable journal is the commit point. Only before it exists can we
    // discard newly written snapshots in response to a failure.
    const created = [];
    try {
      for (const snapshot of next.snapshots) {
        if (links.has(snapshot)) continue;
        const name = 'snapshot-v1-' + randomUUID() + '.json';
        const bytes = Buffer.from(JSON.stringify({ id: snapshot.id, state: snapshot.state }));
        if (bytes.length > 4_000_000) throw new Error("项目快照文件过大。");
        await atomicFile(path.join(directory, name), bytes);
        links.set(snapshot, { name, hash: digest(bytes), counts: snapshotCounts(snapshot.state) });
        created.push(snapshot);
      }
      await writeEnvelope(journal, next.current, next.snapshots);
    } catch (error) {
      for (const snapshot of created) {
        await discard(links.get(snapshot).name);
        links.delete(snapshot);
      }
      throw error;
    }
    for (const snapshot of created) delete snapshot.state;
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
      pending = await loadProjectEnvelope(directory, JSON.parse(journalBytes), { journal: true, links });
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
        envelope = await loadProjectEnvelope(directory, raw, { links });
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
      checkMissingIndex(await readdir(directory));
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
        return envelope.snapshots.map(snapshot => ({
          id: snapshot.id, name: snapshot.name, createdAt: snapshot.createdAt,
          ...(links.get(snapshot)?.counts ?? snapshotCounts(snapshot.state)),
        }));
      }),
    snapshot: (id) =>
      transaction(async () => {
        const snapshot = envelope.snapshots.find((item) => item.id === id);
        if (!snapshot) throw new Error("快照不存在。");
        return snapshotState(snapshot);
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
        return commit(await snapshotState(snapshot), "恢复前自动备份");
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
