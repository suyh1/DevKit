import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { homedir } from 'node:os';
import { serviceDirectory } from './backend-launch.mjs';
import { atomicFile } from './atomic-file.mjs';
import { pathKey } from './jar-process.mjs';

const maxBytes = 512 * 1024;
const extensions = new Set(['.yml', '.yaml', '.properties', '.json', '.xml', '.toml', '.ini', '.conf', '.cfg']);
const checksum = bytes => createHash('sha256').update(bytes).digest('hex');
const supportedName = name => typeof name === 'string' && name.length <= 255 &&
  !name.startsWith('.') && !/[\\/:\u0000-\u001f]/.test(name) &&
  extensions.has(path.extname(name).toLowerCase()) &&
  !/\.pid\.devkit\.json$|\.supervisor\.json$/i.test(name);

async function readDocument(filename) {
  const entry = await lstat(filename);
  if (!entry.isFile() || entry.nlink !== 1) throw new Error('配置必须是普通文件，不能使用链接。');
  const handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1 || info.dev !== entry.dev || info.ino !== entry.ino) throw new Error('配置文件已被替换，请刷新后重试。');
    if (info.size > maxBytes) throw new Error('单个配置文件最多 512 KiB。');
    const buffer = Buffer.alloc(info.size + 1);
    const { bytesRead } = await handle.read(buffer, { length: buffer.length });
    const latest = await handle.stat();
    if (bytesRead !== info.size || latest.size !== info.size || latest.mtimeMs !== info.mtimeMs) throw new Error('配置文件正在变化，请刷新后重试。');
    const bytes = buffer.subarray(0, bytesRead);
    let content;
    try { content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
    catch { throw new Error('仅支持 UTF-8 文本配置。'); }
    if (content.includes('\0')) throw new Error('配置不是有效的文本文件。');
    return { bytes, info, content, hash: checksum(bytes) };
  } finally { await handle.close(); }
}

// Each request visits just one level. Use a platform-independent relative
// name on the wire: older peers reject the slash rather than editing a
// similarly-named file in the top level of the service.
const maxDepth = 8;
const excluded = /^(?:node_modules|vendor|config-backups|official-plugins|appdata|backups?|logs?|secrets?|credentials?|private|certs?|keys?|ssh|system volume information|\$recycle\.bin)$/i;
function safeSegment(name) {
  return name.length > 0 && name.length <= 255 && !name.startsWith('.') && name.isWellFormed() &&
    !/[\\/<>:"|?*\x00-\x1f\x7f]|[ .]$/.test(name) &&
    !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:[ .]|$)/i.test(name);
}
function canDescend(root) {
  const key = pathKey(root);
  const components = root.slice(path.parse(root).root.length).split(path.sep);
  if (components.some(name => /^(?:\.ssh|\.devkit(?:-ssh)?|\.git|\.aws|\.kube|\.gnupg|credentials?|secrets?)$/i.test(name))) return false;
  if (key === pathKey(path.parse(root).root) || key === pathKey(homedir())) return false;
  const protectedRoots = process.platform === 'win32'
    ? [process.env.SystemRoot || 'C:\\Windows', process.env.ProgramData && path.join(process.env.ProgramData, 'Microsoft')]
    : ['/boot', '/dev', '/etc', '/private/etc', '/proc', '/sys', '/System', '/bin', '/sbin', '/usr/bin', '/usr/sbin'];
  return !protectedRoots.some(dir => dir && (key === pathKey(dir) || key.startsWith(pathKey(dir) + path.sep)));
}

async function withDirectory(root, parts, validate, run) {
  const changed = () => Error('服务配置目录已变化或包含链接，请重新读取。');
  const nodes = [];
  let handle;
  try {
    let directory = root;
    for (const part of ['', ...parts]) {
      if (part) directory = path.join(directory, part);
      const info = await lstat(directory);
      if (!info.isDirectory() || pathKey(await realpath(directory)) !== pathKey(directory) ||
          (nodes.length && info.dev !== nodes[0].dev)) throw changed();
      nodes.push({ directory, dev: info.dev, ino: info.ino });
    }
    async function check() {
      for (const node of nodes) {
        const info = await lstat(node.directory);
        if (!info.isDirectory() || info.dev !== node.dev || info.ino !== node.ino) throw changed();
      }
      if (pathKey(await realpath(directory)) !== pathKey(directory)) throw changed();
      await validate?.();
    }
    let ioDirectory = directory;
    // On Linux, bind nested reads, temporary writes and the final rename
    // to the same directory even if another process renames its parent.
    if (parts.length && process.platform === 'linux') {
      handle = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
      const info = await handle.stat();
      if (info.dev !== nodes.at(-1).dev || info.ino !== nodes.at(-1).ino) throw changed();
      ioDirectory = '/proc/self/fd/' + handle.fd;
    }
    await check();
    const result = await run({ directory, ioDirectory, check, nodes });
    await check();
    return result;
  } finally { await handle?.close(); }
}

export async function jarConfigs(folder, item, action, value, options = {}) {
  const root = serviceDirectory(item);
  const list = action === 'config-list';
  const relative = list ? value.subdirectory ?? '' : value.name;
  if (typeof relative !== 'string' || relative.length > 4096 || (!list && value.subdirectory))
    throw Error('请选择工作目录下的配置文件。');
  const parts = relative === '' ? [] : relative.split('/');
  const base = list ? '' : parts.pop();
  const extended = options.remoteAdmin === true && canDescend(root);
  const blocked = [pathKey(folder), pathKey(path.dirname(folder))];
  const canEnter = (directory, name) => safeSegment(name) && !excluded.test(name) &&
    !blocked.includes(pathKey(path.join(directory, name)));
  if (parts.length && !extended) throw Object.assign(Error('未获准浏览服务配置子目录。'), { status: 403 });
  if (parts.length > maxDepth || parts.some((segment, index) => !canEnter(path.join(root, ...parts.slice(0, index)), segment)))
    throw Error('配置目录不在允许范围内，最多进入 8 层普通子目录。');
  return withDirectory(root, parts, options.ensureCurrent, async ({ directory, ioDirectory, check, nodes }) => {
    const allowed = name => supportedName(name) && (!parts.length || safeSegment(name)) &&
      pathKey(path.join(directory, name)) !== pathKey(path.join(folder, 'instances.json'));
    if (list) {
      const entries = await readdir(ioDirectory, { withFileTypes: true });
      const names = items => items.map(entry => entry.name).sort((a, b) => a.localeCompare(b));
      const files = names(entries.filter(entry => entry.isFile() && allowed(entry.name)));
      if (!extended) return { directory, files };
      const folders = parts.length === maxDepth ? [] :
        names(entries.filter(entry => entry.isDirectory() && canEnter(directory, entry.name)));
      return { directory, files, folders, subdirectory: relative };
    }
    if (!allowed(base)) throw Error('请选择服务工作目录下支持的配置文件。');
    const filename = path.join(ioDirectory, base);
    const key = pathKey(path.join(directory, base));
    const backupDirectory = path.join(folder, 'config-backups');
    const backupFile = path.join(backupDirectory, checksum(key) + '.bak');
    async function checkBackupDirectory() {
      if (!(await lstat(backupDirectory)).isDirectory() ||
          pathKey(await realpath(backupDirectory)) !== pathKey(backupDirectory)) throw Error('配置备份目录不可用。');
    }
    const { name, hash, content } = value;
    if (action === 'config-backup') {
      // Preserve the original top-level backup lookup, even after a file
      // disappears. Nested references must still name a safe regular file.
      if (parts.length) await readDocument(filename);
      try {
        await checkBackupDirectory();
        const backup = await readDocument(backupFile);
        await checkBackupDirectory();
        return { name, content: backup.content, hash: backup.hash };
      } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    }
    const current = await readDocument(filename);
    // Scope optimistic concurrency to the selected service and physical file.
    // Retain legacy flat-file content hashes for old desktop/web clients.
    const version = doc => parts.length
      ? checksum(JSON.stringify([item.id, nodes, key, doc.info.dev, doc.info.ino, doc.hash]))
      : doc.hash;
    if (action === 'config-read') return { name, content: current.content, hash: version(current) };
    const conflict = () => Error('配置文件已被其他操作修改。请先重新读取磁盘版本，再核对并保存。');
    if (action !== 'config-save' || hash !== version(current)) throw conflict();
    if (typeof content !== 'string' || !content.isWellFormed() || content.includes('\0') || Buffer.byteLength(content) > maxBytes)
      throw Error('配置必须是 512 KiB 以内的 UTF-8 文本。');
    if (content === current.content) return { name, content, hash };
    async function verifyOriginal() {
      await check();
      const latest = await readDocument(filename);
      if (latest.hash !== current.hash || ['ino', 'dev', 'mode', 'uid', 'gid'].some(field => latest.info[field] !== current.info[field]))
        throw conflict();
      await check();
    }
    const bytes = Buffer.from(content, 'utf-8');
    await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
    await checkBackupDirectory();
    await atomicFile(backupFile, current.bytes, 0o600, {
      async beforeReplace() { await checkBackupDirectory(); await verifyOriginal(); },
    });
    await atomicFile(filename, bytes, current.info.mode & 0o777, { owner: current.info, beforeReplace: verifyOriginal });
    if (!parts.length) return { name, content, hash: checksum(bytes) };
    const saved = await readDocument(filename);
    if (!saved.bytes.equals(bytes)) throw conflict();
    return { name, content, hash: version(saved) };
  });
}
