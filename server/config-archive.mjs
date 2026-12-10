import path from 'node:path';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { Readable, addAbortSignal } from 'node:stream';
import { atomicFile } from './atomic-file.mjs';

const lockDirectories = new Set(['', 'http', 'jar', 'monitor', 'nginx']);
export const configRestoreDirectory = '.devkit-restore';
export const configArchiveEntryLimit = 100_000;
const changed = () => new Error('打包期间配置文件发生变化，请稍后重新下载。');

async function openMember({ filename, stat }) {
  if (await realpath(filename) !== filename) throw changed();
  const handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  try {
    const info = await handle.stat({ bigint: true });
    const sameFile = info.dev === stat.dev && info.ino === stat.ino;
    const sameContent = info.mtimeNs === stat.mtimeNs && info.size === stat.size;
    if (!info.isFile() || !sameFile || !sameContent || await realpath(filename) !== filename) throw changed();
    return handle.createReadStream();
  } catch (error) { await handle.close(); throw error; }
}

export async function configArchive(directory, signal) {
  const { ZipFile } = await import('yazl');
  const root = await realpath(directory);
  const directories = [], files = [];
  async function collect(relative) {
    signal?.throwIfAborted();
    const folder = path.join(root, relative);
    if (await realpath(folder) !== folder) throw changed();
    directories.push(path.posix.join('configs', relative));
    if (directories.length + files.length > configArchiveEntryLimit) throw new Error('配置文件和目录过多，无法导出。');
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.isFile()) continue;
      if (!relative && entry.name.toLowerCase() === configRestoreDirectory) continue;
      if (relative === 'sharing' && entry.name === 'archive-products') continue;
      if (entry.name.toLowerCase() === '.lock' && lockDirectories.has(relative)) continue;
      if (/^\.devkit-[a-f0-9-]{36}\.tmp$/.test(entry.name)) continue;
      if (entry.name.includes('\\')) throw new Error('文件名包含反斜线，无法安全打包：' + entry.name);
      const member = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) { await collect(member); continue; }
      const filename = path.join(root, member);
      const stat = await lstat(filename, { bigint: true });
      if (!stat.isFile()) throw changed();
      files.push({ name: 'configs/' + member, filename, stat });
      if (directories.length + files.length > configArchiveEntryLimit) throw new Error('配置文件和目录过多，无法导出。');
    }
  }
  await collect('');

  async function* compress() {
    signal?.throwIfAborted();
    const zip = new ZipFile();
    let current;
    zip.on('error', error => zip.outputStream.destroy(error));
    if (signal) addAbortSignal(signal, zip.outputStream);
    try {
      for (const name of directories) zip.addEmptyDirectory(name);
      for (const file of files) {
        const options = { mtime: file.stat.mtime, mode: Number(file.stat.mode), size: Number(file.stat.size) };
        zip.addReadStreamLazy(file.name, options, callback => {
          openMember(file).then(source => {
            if (zip.outputStream.destroyed) { source.destroy(); return; }
            current = source;
            source.once('error', error => zip.outputStream.destroy(error));
            callback(null, source);
          }, callback);
        });
      }
      zip.end();
      yield* zip.outputStream;
    } finally {
      current?.destroy();
      zip.outputStream.destroy();
    }
  }
  return Readable.from(compress(), { objectMode: false });
}

export async function saveConfigArchive(directory, destination) {
  const root = await realpath(directory);
  const parent = await realpath(path.dirname(destination));
  const relative = path.relative(root, parent);
  if (!(relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))) {
    throw new Error('请将 ZIP 保存到 configs 目录以外的位置。');
  }
  const archive = await configArchive(root);
  try { await atomicFile(destination, archive); }
  finally { archive.destroy(); }
}
