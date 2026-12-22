import { constants } from 'node:fs';
import { copyFile, link, open, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// A generated name has no overwrite approval from the native save dialog.
// Claim it only after writing succeeds, even if another export races us.
async function publishUnique(temporary, filename) {
  const { dir, name, ext } = path.parse(filename);
  for (let number = 1; number <= 1000; number++) {
    const target = number === 1 ? filename : path.join(dir, `${name} (${number})${ext}`);
    try {
      try { await link(temporary, target); }
      catch (error) {
        // Removable media may not support hard links.
        if (!['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'ENOSYS'].includes(error.code)) throw error;
        await copyFile(temporary, target, constants.COPYFILE_EXCL);
      }
      return target;
    } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  throw new Error('同名文件过多，请选择其他保存文件夹。');
}

export async function atomicFile(filename, bytes, mode = 0o600, { beforeReplace, owner, onOpen, unique = false } = {}) {
  const temporary = path.join(path.dirname(filename), `.devkit-${randomUUID()}.tmp`);
  const handle = await open(temporary, 'wx', mode);
  try {
    try {
      onOpen?.();
      await handle.writeFile(bytes);
      if (owner && process.platform !== 'win32') {
        const created = await handle.stat();
        if (created.uid !== owner.uid || created.gid !== owner.gid) await handle.chown(owner.uid, owner.gid);
        await handle.chmod(mode);
      }
      await handle.sync();
    } finally { await handle.close(); }
    if (unique) return await publishUnique(temporary, filename);
    for (let attempt = 0; ; attempt++) {
      await beforeReplace?.();
      try { await rename(temporary, filename); break; }
      catch (error) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 7) throw error;
        await delay(Math.min(20 * 2 ** attempt, 250));
      }
    }
  } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}

// Build edits inside the queue against the most recently committed JSON.
// Keep the top-level object stable for readers and publish the new collections
// together, only after rename succeeds. Post-commit work may touch live sessions.
export function atomicJsonUpdates(filename, state) {
  let tail = Promise.resolve();
  function update(edit, committed) {
    const result = tail.then(async () => {
      const draft = structuredClone(state);
      const value = await edit(draft);
      await atomicFile(filename, JSON.stringify(draft, null, 2));
      Object.assign(state, draft);
      return committed ? committed(value) : value;
    });
    tail = result.catch(() => {});
    return result;
  }
  return { update, flush: () => tail };
}
