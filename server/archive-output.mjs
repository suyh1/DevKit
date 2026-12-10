import path from 'node:path';
import { constants, createWriteStream } from 'node:fs';
import { copyFile, link, lstat, mkdir, realpath, rm, rmdir, unlink } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';
import { sshCall } from './lan-ssh.mjs';
import { checkName, remoteDirectory } from './archive-source.mjs';
import { archiveExtension } from './archive-names.mjs';

async function publishLocal(from, to) {
  try { await link(from, to); }
  catch (error) {
    // FAT and some network drives do not support hard links.
    if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV'].includes(error.code)) throw error;
    await copyFile(from, to, constants.COPYFILE_EXCL);
  }
}

async function saveOutput(base, layout, products, openProduct, io, signal) {
  signal.throwIfAborted();
  const stage = io.join(base, `.devkit-archive-${randomUUID()}.part`);
  const staged = products.map((_, index) => io.join(stage, String(index)));
  await io.mkdir(stage);
  try {
    for (const [index, product] of products.entries()) {
      signal.throwIfAborted();
      await pipeline(await openProduct(product), io.write(staged[index]), { signal });
    }
    for (let attempt = 1; attempt <= 1000; attempt++) {
      signal.throwIfAborted();
      const stem = attempt === 1 ? layout.name : `${layout.name}-${attempt}`;
      const folder = layout.separate ? io.join(base, stem) : base;
      const destinations = products.map(({ name }) => io.join(folder, layout.separate ? name : stem + archiveExtension(name)));
      let createdFolder = false;
      let published = 0;
      try {
        if (layout.separate) {
          await io.mkdir(folder);
          createdFolder = true;
        }
        for (const [index, destination] of destinations.entries()) {
          signal.throwIfAborted();
          await io.publish(staged[index], destination);
          published++;
        }
        return layout.separate ? folder : destinations.at(-1);
      } catch (error) {
        for (let index = published - 1; index >= 0; index--)
          await io.rollback(staged[index], destinations[index]);
        if (createdFolder) await io.rmdir(folder);
        if (error.code !== 'EEXIST') throw error;
      }
    }
    throw new Error('同名成品太多，请更换保存目录。');
  } finally {
    await io.removeStage(stage, staged);
  }
}

export async function saveArchiveOutput(destination, layout, products, openProduct, lan, signal) {
  if (!destination?.output) throw new Error('请在规则中选择成品保存目录。');
  checkName(layout.name);
  products.forEach(product => checkName(product.name));
  if (!destination.hostId) {
    const base = await realpath(destination.output);
    if (base !== destination.output || !(await lstat(base)).isDirectory()) throw new Error('输出目录已移动。');
    return saveOutput(base, layout, products, openProduct, {
      join: path.join,
      mkdir: target => mkdir(target, { mode: 0o700 }),
      write: target => createWriteStream(target, { flags: 'wx', mode: 0o600 }),
      publish: publishLocal,
      rollback: (_source, target) => unlink(target),
      rmdir,
      removeStage: target => rm(target, { recursive: true, force: true }),
    }, signal);
  }

  const { client, platform } = await lan.archiveSftp(destination.hostId);
  const abort = () => client.destroy();
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    const sftp = await sshCall(client, 'sftp');
    const base = await sshCall(sftp, 'realpath', remoteDirectory(destination.output, platform));
    if (destination.outputCanonical !== base) throw new Error('远端保存目录已变更，请重新选择。');
    // Stream cancellation and the publish loop stop between files, with the connection still open for cleanup.
    signal.removeEventListener('abort', abort);
    const exists = async target => {
      try { return !!(await sshCall(sftp, 'lstat', target)); }
      catch (error) { if (error.code === 2) return false; throw error; }
    };
    async function createAt(target, operation) {
      if (await exists(target)) throw Object.assign(new Error('已有同名成品。'), { code: 'EEXIST' });
      try { await operation(); }
      catch (error) {
        if (await exists(target).catch(() => false)) error.code = 'EEXIST';
        throw error;
      }
    }
    return await saveOutput(base, layout, products, openProduct, {
      join: path.posix.join,
      mkdir: target => createAt(target, () => sshCall(sftp, 'mkdir', target, { mode: 0o700 })),
      write: target => sftp.createWriteStream(target, { flags: 'wx', mode: 0o600 }),
      publish: (from, to) => createAt(to, () => sshCall(sftp, 'rename', from, to)),
      rollback: (from, to) => sshCall(sftp, 'rename', to, from),
      rmdir: target => sshCall(sftp, 'rmdir', target),
      async removeStage(target, files) {
        await Promise.allSettled(files.map(file => sshCall(sftp, 'unlink', file)));
        await sshCall(sftp, 'rmdir', target).catch(() => {});
      },
    }, signal);
  } finally {
    signal.removeEventListener('abort', abort);
    client.destroy();
  }
}
