import path from 'node:path';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, rename, realpath, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';
import { sshCall } from './lan-ssh.mjs';
import { remoteDirectory } from './archive-source.mjs';

export async function saveArchiveOutput(
  destination,
  products,
  folder,
  lan,
  signal,
  readProduct = (item) => createReadStream(path.join(folder, item.name)),
) {
  if (!destination?.output) throw new Error('请在规则中选择成品保存目录。');
  const name = 'devkit-archive-' + randomUUID(),
    partial = '.' + name + '.part';
  if (!destination.hostId) {
    const base = await realpath(destination.output);
    if (base !== destination.output || !(await lstat(base)).isDirectory()) throw new Error('输出目录已移动。');
    const stage = path.join(base, partial);
    await mkdir(stage, { mode: 0o700 });
    try {
      for (const item of products)
        await pipeline(
          await readProduct(item),
          createWriteStream(path.join(stage, item.name), { flags: 'wx', mode: 0o600 }),
          { signal },
        );
      signal.throwIfAborted();
      await rename(stage, path.join(base, name));
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
    return path.join(base, name);
  }
  const { client, platform } = await lan.archiveSftp(destination.hostId);
  const abort = () => client.destroy();
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    const sftp = await sshCall(client, 'sftp');
    const base = await sshCall(sftp, 'realpath', remoteDirectory(destination.output, platform));
    if (destination.outputCanonical !== base) throw new Error('远端保存目录已变更，请重新选择。');
    const stage = path.posix.join(base, partial),
      final = path.posix.join(base, name);
    await sshCall(sftp, 'mkdir', stage, { mode: 0o700 });
    try {
      for (const item of products)
        await pipeline(
          createReadStream(path.join(folder, item.name)),
          sftp.createWriteStream(path.posix.join(stage, item.name), { flags: 'wx', mode: 0o600 }),
          { signal },
        );
      signal.throwIfAborted();
      await sshCall(sftp, 'rename', stage, final);
      return final;
    } catch (error) {
      if (!client.destroyed && !signal.aborted) {
        for (const item of products)
          await sshCall(sftp, 'unlink', path.posix.join(stage, item.name)).catch(() => {});
        await sshCall(sftp, 'rmdir', stage).catch(() => {});
      }
      throw error;
    }
  } finally {
    signal.removeEventListener('abort', abort);
    client.destroy();
  }
}
