import { createWriteStream } from 'node:fs';
import { rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { ZipFile } from 'yazl';
import { createTarPacker } from 'modern-tar';
import { ZipWriter, SplitDataWriter } from '@zip.js/zip.js';

export async function writeArchive({ source, entries, rule, password, directory, stem, signal, progress }) {
  const paths = [],
    streams = [];
  function destination(name) {
    const stream = createWriteStream(path.join(directory, name), { flags: 'wx', mode: 0o600, signal });
    paths.push(name);
    streams.push(stream);
    return stream;
  }
  function* volumes() {
    for (let i = 1; ; i++) {
      if (i > 2048) throw new Error('分卷超过 2048 个，请增大分卷大小。');
      yield Writable.toWeb(destination(stem + '.z' + String(i).padStart(2, '0')));
    }
  }
  try {
    if (rule.format === 'zip' && !rule.encrypt && !rule.splitMiB) {
      const archive = new ZipFile();
      let current;
      archive.on('error', (error) => archive.outputStream.destroy(error));
      const finished = pipeline(archive.outputStream, destination(stem + '.zip'), { signal });
      finished.catch(() => {});
      try {
        for (const entry of entries) {
          const options = { mode: entry.mode & 0xffff, mtime: new Date(entry.mtime) };
          if (entry.kind === 'directory') archive.addEmptyDirectory(entry.name, options);
          else
            archive.addReadStreamLazy(entry.name, { ...options, size: entry.size }, (callback) => {
              if (signal.aborted || archive.outputStream.destroyed) return callback(new Error('打包已中断。'));
              current = source.read(entry.rel, entry, progress);
              current.once('error', (error) => archive.outputStream.destroy(error));
              callback(null, current);
            });
        }
        archive.end();
        await finished;
      } finally {
        current?.destroy();
        archive.outputStream.destroy();
        await finished.catch(() => {});
      }
    } else if (rule.format === 'zip') {
      const sink = rule.splitMiB
        ? new SplitDataWriter(volumes(), rule.splitMiB * 1024 ** 2)
        : Writable.toWeb(destination(stem + '.zip'));
      const writer = new ZipWriter(sink, {
        useWebWorkers: false,
        level: 6,
        bufferedWrite: false,
        ...(rule.encrypt ? { password, encryptionStrength: 3 } : {}),
      });
      for (const entry of entries) {
        signal.throwIfAborted();
        const directory = entry.kind === 'directory';
        const stream = directory ? undefined : source.read(entry.rel, entry, progress);
        try {
          await writer.add(entry.name, stream && Readable.toWeb(stream), {
            directory,
            lastModDate: new Date(entry.mtime),
            unixMode: entry.mode & 0xffff,
            signal,
          });
        } finally {
          stream?.destroy();
        }
      }
      await writer.close();
      if (rule.splitMiB) {
        const last = paths.pop(),
          final = stem + '.zip';
        await rename(path.join(directory, last), path.join(directory, final));
        paths.push(final);
      }
    } else {
      const pack = createTarPacker();
      const finished = pipeline(Readable.fromWeb(pack.readable), createGzip(), destination(stem + '.tar.gz'), {
        signal,
      });
      finished.catch(() => {});
      try {
        for (const entry of entries) {
          signal.throwIfAborted();
          const sink = pack.controller.add({
            name: entry.name,
            type: entry.kind,
            size: entry.size,
            mode: entry.mode & 0o777,
            mtime: new Date(entry.mtime),
          });
          if (entry.kind === 'directory') await sink.close();
          else await pipeline(source.read(entry.rel, entry, progress), Writable.fromWeb(sink), { signal });
        }
        pack.controller.finalize();
        await finished;
      } catch (error) {
        pack.controller.error(error);
        await finished.catch(() => {});
        throw error;
      }
    }
    return await Promise.all(
      paths.map(async (name) => ({ name, size: (await stat(path.join(directory, name))).size })),
    );
  } finally {
    for (const stream of streams) stream.destroy();
  }
}
