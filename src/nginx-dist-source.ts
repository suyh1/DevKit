import { distLimits, distPath, validateDistFiles } from '../shared/nginx-dist.mjs';
import { fileBase64 } from './file-base64';
import { fileDigest } from './file-digest';

export type DistFile = { name: string; blob: Blob };
export type DistSource = { name: string; items: DistFile[]; entries: string[] };
export type ManifestItem = { name: string; size: number; hash: string };
type Chunk = { name: string; offset: number; data: string };

export async function pickedSource(files: File[], signal: AbortSignal, progress: (text: string) => void) {
  const [first] = files;
  if (first?.webkitRelativePath)
    return distSource(
      first.webkitRelativePath.split('/')[0],
      files.map((blob) => ({ name: blob.webkitRelativePath, blob })),
    );
  if (files.length !== 1) throw Error('每次只选择一个目录或一个 ZIP。');
  return zipSource(first, signal, progress);
}

export async function droppedSource(data: DataTransfer, signal: AbortSignal, progress: (text: string) => void) {
  // Some browsers add text/uri-list alongside a file. Capture the file entry before the drop event ends.
  const items = Array.from(data.items).filter((item) => item.kind === 'file');
  if (items.length > 1 || data.files.length > 1) throw Error('请拖入一个 dist 目录或 ZIP。');
  const entry = items[0]?.webkitGetAsEntry?.();
  if (entry?.isDirectory) return droppedFolder(entry, signal);
  if (!data.files.length || !/\.zip$/i.test(data.files[0].name))
    throw Error('未识别到目录或 ZIP。请使用「选择文件夹」或「选择 ZIP」。');
  return zipSource(data.files[0], signal, progress);
}

export async function droppedFolder(entry: FileSystemEntry, signal: AbortSignal) {
  const files: DistFile[] = [];
  let count = 0;
  async function walk(item: FileSystemEntry, prefix: string) {
    signal.throwIfAborted();
    if (++count > distLimits.entries) throw Error('目录条目超过 20,000 项。');
    const name = distPath(prefix + item.name, false);
    if (item.isDirectory) {
      const reader = (item as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const next = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
        if (!next.length) break;
        for (const child of next) await walk(child, name + '/');
      }
    } else if (item.isFile) {
      const blob = await new Promise<File>((ok, fail) => (item as FileSystemFileEntry).file(ok, fail));
      files.push({ name, blob });
    } else throw Error('目录中包含特殊条目。');
  }
  await walk(entry, '');
  return distSource(entry.name, files);
}

export function distSource(name: string, items: DistFile[]): DistSource {
  if (items.length > distLimits.entries) throw Error('最多选择 20,000 项。');
  const seen = new Set<string>(),
    entries: string[] = [];
  let total = 0;
  const checked = items.map(({ name, blob }) => {
    name = distPath(name, false);
    if (seen.has(name.toLowerCase())) throw Error('文件重名：' + name);
    seen.add(name.toLowerCase());
    if (blob.size > distLimits.single || (total += blob.size) > distLimits.expanded)
      throw Error('单文件最多 128 MiB，展开后最多 1 GiB。');
    if (name === 'index.html' || name.endsWith('/index.html')) entries.push(name.slice(0, -10));
    return { name, blob };
  });
  if (!entries.length) throw Error('没有找到 index.html，请检查前端构建产物。');
  return { name, items: checked, entries };
}

export async function zipSource(file: File, signal: AbortSignal, progress: (text: string) => void) {
  if (!file.size || file.size > distLimits.input || !/\.zip$/i.test(file.name))
    throw Error('请选择不超过 512 MiB 的非空 ZIP。');
  const { ZipReader, BlobReader } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new BlobReader(file), { strictness: 'strict', useWebWorkers: false });
  const items: DistFile[] = [];
  let count = 0,
    total = 0;
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      signal.throwIfAborted();
      if (++count > distLimits.entries) throw Error('压缩包条目过多。');
      const name = distPath(entry.directory ? entry.filename.replace(/\/$/, '') : entry.filename, false);
      const mode = (entry.unixMode || 0) & 0o170000;
      if (entry.encrypted || entry.symlink || (mode && mode !== (entry.directory ? 0o040000 : 0o100000)))
        throw Error('拒绝符号链接、加密或特殊条目：' + name);
      if (entry.directory) continue;
      const size = entry.uncompressedSize;
      if (
        !Number.isSafeInteger(size) ||
        size < 0 ||
        size > distLimits.single ||
        (total += size) > distLimits.expanded ||
        size > Math.max(1, entry.compressedSize) * distLimits.ratio
      )
        throw Error('解压体积或膨胀比例超出安全限制：' + name);
      if (count === 1 || count % 25 === 0) progress('正在校验 ZIP · ' + count + ' 项');
      const buffers: BlobPart[] = [];
      let written = 0;
      await entry.getData(
        new WritableStream<Uint8Array>({
          write(chunk) {
            signal.throwIfAborted();
            if ((written += chunk.byteLength) > size) throw Error('解压内容超过声明大小。');
            buffers.push(new Uint8Array(chunk));
          },
        }),
        { signal, checkCrc32: true, checkOverlappingEntry: true },
      );
      if (written !== size) throw Error('压缩包内容不完整。');
      items.push({ name, blob: new Blob(buffers) });
    }
    return distSource(file.name, items);
  } finally {
    await reader.close();
  }
}

export function selectedFiles(source: DistSource, prefix: string) {
  if (!source.entries.includes(prefix)) throw Error('请选择站点入口。');
  const selected = source.items
    .filter((f) => f.name.startsWith(prefix))
    .map((f) => ({
      name: f.name.slice(prefix.length),
      size: f.blob.size,
      blob: f.blob,
    }));
  validateDistFiles(selected);
  return selected;
}

// Inspect literal references only. Do not parse untrusted HTML into a live DOM or load any URL.
async function checkHome(files: DistFile[], uri: string, allowMissing: boolean) {
  const home = files.find((item) => item.name === 'index.html')!.blob;
  if (home.size > 8 * 1024 * 1024) throw Error('首页超过 8 MiB，无法核对。');
  const html = await home.text(),
    names = new Set(files.map((item) => item.name));
  if (html.includes('\0') || !html.trim()) throw Error('首页不是有效的文本文件。');
  const base = 'https://static.invalid' + uri;
  const references = new Set<string>(), missing: string[] = [];
  for (const match of html.matchAll(/<(?:script|link)\b[^<>]*?\s(?:src|href)\s*=\s*["']([^"'<>]+)["']/gi)) {
    const path = match[1].trim().split(/[?#]/, 1)[0];
    if (!/\.(?:m?js|css)$/i.test(path) || /^(?:[a-z]+:|\/\/)/i.test(path)) continue;
    // URL normalizes traversal and backslashes. Reject these before turning a
    // missing reference into a request to inspect a file on the target host.
    if (/[\\\x00-\x1f]|%2f|%5c/i.test(path) || decodeURIComponent(path).split('/').includes('..'))
      throw Error('首页引用包含无效路径：' + path);
    const ref = decodeURIComponent(new URL(path, base).pathname);
    if (!ref.startsWith(uri)) throw Error('首页引用访问前缀不符：' + path);
    const name = distPath(ref.slice(uri.length));
    if (references.has(name)) continue;
    references.add(name);
    if (references.size > distLimits.entries) throw Error('首页引用的静态资源超过 20,000 项。');
    if (!names.has(name)) {
      if (!allowMissing) throw Error('首页引用缺失或访问前缀不符：' + path);
      missing.push(name);
    }
  }
  return { references: [...references], missing };
}

function appendUnique(target: string[], entries: string[]) {
  const seen = new Set(target);
  for (const name of entries) if (!seen.has(name)) target.push(name);
}

export async function manifest(
  files: DistFile[],
  uri: string,
  signal: AbortSignal,
  progress: (text: string) => void,
  missing?: string[],
  references?: string[],
) {
  signal.throwIfAborted();
  const home = await checkHome(files, uri, missing !== undefined);
  const result: ManifestItem[] = [];
  for (const item of files) {
    signal.throwIfAborted();
    if (result.length % 25 === 0) progress('校验文件 · ' + result.length + ' / ' + files.length);
    // A LAN HTTP page lacks SubtleCrypto. Use the same streaming SHA-256 as file transfers.
    const hash = await fileDigest(item.blob, undefined, () => signal.aborted);
    signal.throwIfAborted();
    result.push({ name: item.name, size: item.blob.size, hash });
  }
  const bytes = new Blob([JSON.stringify(result), missing ? JSON.stringify(home.missing) : '',
    references ? JSON.stringify(home.references) : '']).size;
  if (bytes > 3_950_000) throw Error('清单过大，请缩小部署范围。');
  if (missing) appendUnique(missing, home.missing);
  if (references) appendUnique(references, home.references);
  return result;
}

export async function uploadFiles(
  files: DistFile[],
  changed: number[],
  signal: AbortSignal,
  send: (chunks: Chunk[]) => Promise<{ received: number }>,
  progress: (text: string) => void,
) {
  let batch: Chunk[] = [],
    bytes = 0,
    done = 0;
  const total = changed.reduce((n, i) => n + files[i].blob.size, 0);
  async function flush() {
    if (!batch.length) return;
    signal.throwIfAborted();
    const reply = await send(batch);
    if (reply.received !== bytes) throw Error('分块传输未确认。');
    done += bytes;
    batch = [];
    bytes = 0;
    progress('目标主机已接收 ' + (done / 1048576).toFixed(2) + ' / ' + (total / 1048576).toFixed(2) + ' MiB');
  }
  for (const i of changed) {
    const { blob, name } = files[i];
    let offset = 0;
    do {
      signal.throwIfAborted();
      const chunk = blob.slice(offset, offset + distLimits.chunk - bytes);
      batch.push({ name, offset, data: await fileBase64(chunk) });
      bytes += chunk.size;
      offset += chunk.size;
      if (batch.length === 100 || bytes === distLimits.chunk) await flush();
    } while (offset < blob.size);
  }
  await flush();
}
