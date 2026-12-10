import path from 'node:path';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { openSharedFile, isInside } from './file-share-browser.mjs';
import { sshCall } from './lan-ssh.mjs';
import { isArchiveOutput } from './archive-names.mjs';

export function checkName(name) {
  if (
    typeof name !== 'string' ||
    !name ||
    /[\\/:*?"<>|\x00-\x1f]/.test(name) ||
    /[ .]$/.test(name) ||
    /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:[ .]|$)/i.test(name)
  ) {
    throw new Error('名称无法安全跨平台解压：' + name);
  }
  return name;
}

function sourceName(name) {
  if (typeof name !== 'string' || !name || name === '.' || name === '..' || /[\\/\x00-\x1f]/.test(name))
    throw new Error('来源名称无效。');
  return name;
}

export function remoteDirectory(value, platform) {
  const dir = platform === 'win32' ? value.replaceAll('\\', '/').replace(/^([a-z]:\/)/i, '/$1') : value;
  if (!dir.startsWith('/') || dir.split('/').includes('..') || /[\x00-\x1f]/.test(dir))
    throw new Error('需要来源主机的绝对目录。');
  return path.posix.normalize(dir);
}

export async function openSource(root, protectedRoot, lan, signal) {
  let base,
    io,
    release = () => {};
  if (root.hostId) {
    const { client, platform } = await lan.archiveSftp(root.hostId);
    release = () => client.destroy();
    signal.addEventListener('abort', release, { once: true });
    try {
      signal.throwIfAborted();
      const sftp = await sshCall(client, 'sftp');
      base = await sshCall(sftp, 'realpath', remoteDirectory(root.path, platform));
      if (root.canonical && root.canonical !== base) throw new Error('远程根目录已变更，请重新登记。');
      io = {
        join: path.posix.join,
        stat: (p) => sshCall(sftp, 'lstat', p),
        canonical: (p) => sshCall(sftp, 'realpath', p),
        list: async (p) => (await sshCall(sftp, 'readdir', p)).map((item) => item.filename),
        read: async (p, expected) => {
          const handle = await sshCall(sftp, 'open', p, 'r');
          try {
            const info = await sshCall(sftp, 'fstat', handle);
            if (!info.isFile() || !same(metadata(info), expected) || (await io.canonical(p)) !== p)
              throw changed(p);
            return sftp.createReadStream(p, { handle, autoClose: true });
          } catch (error) {
            await sshCall(sftp, 'close', handle).catch(() => {});
            throw error;
          }
        },
      };
    } catch (error) {
      release();
      signal.removeEventListener('abort', release);
      throw error;
    }
  } else {
    base = root.path;
    io = {
      join: path.join,
      stat: lstat,
      canonical: realpath,
      list: readdir,
      read: async (p) => (await openSharedFile(p, protectedRoot)).handle.createReadStream(),
    };
  }
  const blocked = (p) => !root.hostId && isInside(protectedRoot, p);
  const file = (rel) => io.join(base, ...rel);
  async function inspect(rel) {
    signal.throwIfAborted();
    const p = file(rel);
    if (blocked(p)) return { kind: 'protected' };
    const stat = await io.stat(p);
    if (!stat.isFile() && !stat.isDirectory()) return { kind: 'special' };
    if ((await io.canonical(p)) !== p) throw changed(rel.join('/'));
    return metadata(stat);
  }
  return {
    base,
    inspect,
    async list(rel) {
      const before = await inspect(rel);
      if (before.kind !== 'directory') throw changed(rel.join('/'));
      const names = await io.list(file(rel));
      if (!same(before, await inspect(rel))) throw changed(rel.join('/'));
      return names.filter((n) => !['.', '..'].includes(n)).sort();
    },
    read(rel, expected, progress) {
      return Readable.from(
        (async function* () {
          const p = file(rel),
            label = rel.join('/');
          if (!same(expected, await inspect(rel))) throw changed(label);
          const source = await io.read(p, expected);
          let size = 0;
          try {
            for await (const chunk of source) {
              signal.throwIfAborted();
              size += chunk.length;
              if (size > expected.size) throw changed(label);
              progress(chunk.length);
              yield chunk;
            }
            if (size !== expected.size || !same(expected, await inspect(rel))) throw changed(label);
          } finally {
            source.destroy();
          }
        })(),
        { objectMode: false, signal },
      );
    },
    close() {
      signal.removeEventListener('abort', release);
      release();
    },
  };
}
const changed = (p) => new Error('来源发生变化或不是普通文件／目录：' + p);
function metadata(stat) {
  return {
    kind: stat.isDirectory() ? 'directory' : 'file',
    size: stat.isFile() ? stat.size : 0,
    mtime: stat.mtimeMs ?? (stat.mtime ?? 0) * 1000,
    mode: stat.mode,
    ino: stat.ino,
    dev: stat.dev,
  };
}
function same(a, b) {
  return a.kind === b.kind && a.size === b.size && a.mtime === b.mtime && a.ino === b.ino && a.dev === b.dev;
}

export function archiveRule(value) {
  const names = value.projects ?? [];
  if (
    !Array.isArray(names) ||
    names.length > 5000 ||
    !Array.isArray(value.excludes) ||
    value.excludes.length > 100
  )
    throw new Error('项目或排除规则过多。');
  if (!['zip', 'tar.gz'].includes(value.format) || !['current', 'children'].includes(value.mode))
    throw new Error('打包模式或格式无效。');
  const split = Number(value.splitMiB || 0);
  if (
    !Number.isInteger(split) ||
    split < 0 ||
    split > 4096 ||
    ((split || value.encrypt) && value.format !== 'zip')
  )
    throw new Error('加密和分卷需要 ZIP，分卷大小为 1–4096 MiB。');
  const folder = value.folder || [];
  if (!Array.isArray(folder) || folder.length > 64) throw new Error('目录层级过多。');
  return {
    rootId: String(value.rootId),
    folder: folder.map(checkName),
    mode: value.mode,
    projects: [...new Set(names.map(checkName))],
    separate: value.mode === 'children' && value.separate === true,
    format: value.format,
    splitMiB: split,
    encrypt: value.encrypt === true,
    hidden: value.hidden === true,
    env: value.env !== false,
    saveOutput: value.saveOutput === true,
    excludes: value.excludes.map(({ name, scope }) => {
      if (!['first', 'any'].includes(scope)) throw new Error('排除深度无效。');
      return { name: sourceName(name), scope };
    }),
  };
}

export async function scanArchive(source, root, rule, check) {
  const entries = [],
    skipped = [],
    samples = new Set();
  let bytes = 0,
    files = 0,
    visited = 0,
    omitted = 0;
  function skip(name, reason) {
    omitted++;
    if (skipped.length < 150) skipped.push({ name, reason });
  }
  async function walk(rel, name, group, depth) {
    check();
    if (++visited > 100_000 || depth > 64) throw new Error('超过 100000 项或 64 层，请缩小范围。');
    const leaf = rel.at(-1);
    if (isArchiveOutput(leaf)) return skip(name, '打包成品');
    const deny = rule.excludes.some((e) => e.name === leaf && (e.scope === 'any' || depth === 1));
    if (depth > 0 && (deny || (rule.env && /^\.env(?:$|\.)/.test(leaf) && leaf !== '.env.example')))
      return skip(name, '排除规则');
    const info = await source.inspect(rel);
    if (!['file', 'directory'].includes(info.kind)) return skip(name, '受保护目录、链接或特殊文件');
    if (info.kind === 'directory' && depth > 0 && leaf.startsWith('.') && rule.hidden) return skip(name, '点目录');
    checkName(name.split('/').at(-1));
    const portable = name.normalize('NFC').toLowerCase();
    if (samples.has(portable)) throw new Error('跨平台名称冲突：' + name);
    samples.add(portable);
    entries.push({ rel, name, group, ...info });
    if (info.kind === 'file') {
      files++;
      bytes += info.size;
      if (!Number.isSafeInteger(bytes) || bytes > 16 * 1024 ** 3) throw new Error('单次输入上限为 16 GiB。');
    } else {
      for (const child of await source.list(rel)) {
        if (/[\/\\\x00]/.test(child)) throw new Error('不支持的文件名：' + child);
        await walk([...rel, child], name + '/' + child, group, depth + 1);
      }
    }
  }
  if (rule.mode === 'current') {
    const name = rule.folder.at(-1) || root.basename;
    await walk(rule.folder, name, name, 0);
  } else {
    if (!rule.projects.length) throw new Error('请至少选择一个项目。');
    for (const name of rule.projects) {
      if (rule.hidden && name.startsWith('.'))
        throw new Error('此项目已被排除：' + name);
      const rel = [...rule.folder, name];
      if ((await source.inspect(rel)).kind !== 'directory') throw changed(name);
      await walk(rel, name, name, 0);
    }
  }
  if (!files) throw new Error('所选项目没有可打包的普通文件。');
  return { entries, bytes, files, skipped, omitted };
}
