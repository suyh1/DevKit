import path from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { networkInterfaces } from 'node:os';
import { assetHeaders } from '../shared/web-assets.mjs';

export const csp =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
export const localAddresses = () => [
  ...new Set([
    '127.0.0.1',
    ...Object.values(networkInterfaces())
      .flat()
      .filter((item) => item && item.family === 'IPv4')
      .map((item) => item.address),
  ]),
];
export async function browserAssets(dist, page) {
  const manifest = JSON.parse(await readFile(path.join(dist, '.vite', 'manifest.json'), 'utf8'));
  const allowed = new Set();
  function include(key) {
    const entry = manifest[key];
    if (!entry || allowed.has(`/${entry.file}`)) return;
    allowed.add(`/${entry.file}`);
    for (const asset of [...(entry.css || []), ...(entry.assets || [])]) allowed.add(`/${asset}`);
    for (const dependency of [...(entry.imports || []), ...(entry.dynamicImports || [])]) include(dependency);
  }
  if (!manifest[page]) throw new Error('缺少共享网页构建，请先构建应用。');
  include(page);
  allowed.delete('/' + page);
  return allowed;
}

// Only public build artifacts are fingerprinted. Never retain the bytes of
// authenticated plugin assets, HTML pages, or transfer responses here.
const hashed = /^assets\/[\w.-]+-[\w-]{8,}\.(?:m?js|css|svg|wasm|woff2|png|webp)$/;
const compressible = /\.(?:m?js|css|svg|wasm)$/;
const compress = promisify(gzip);
const compressed = new Map();
let retained = 0;
const cacheLimit = 8 * 1024 * 1024;

function acceptsGzip(header = '') {
  let fallback = false;
  for (const item of header.toLowerCase().split(',')) {
    const [name, ...parameters] = item.trim().split(/\s*;\s*/);
    const q = parameters.find(value => value.startsWith('q='));
    const accept = !q || Number(q.slice(2)) > 0;
    if (name === 'gzip') return accept;
    if (name === '*') fallback = accept;
  }
  return fallback;
}

function compressedAsset(file, key) {
  const prior = compressed.get(file);
  if (prior?.key === key) return prior.pending;
  retained -= prior?.bytes ?? 0;
  const entry = { key, bytes:0, pending:readFile(file).then(bytes => compress(bytes)) };
  compressed.set(file, entry);
  entry.pending.then(bytes => {
    if (compressed.get(file) !== entry) return;
    entry.bytes = bytes.length;
    retained += bytes.length;
    while (retained > cacheLimit || compressed.size > 256) {
      const [name, first] = compressed.entries().next().value;
      compressed.delete(name);
      retained -= first.bytes;
    }
  }, () => { if (compressed.get(file) === entry) compressed.delete(file); });
  return entry.pending;
}

export async function serveAsset(dist, file, request, response, resource = file) {
  const absolute = path.resolve(dist, file),
    relative = path.relative(dist, absolute);
  if (relative.startsWith('..') || path.isAbsolute(relative) || file.includes('\\'))
    throw Object.assign(new Error('路径无效。'), { status: 403 });
  const headers = assetHeaders(resource);
  const info = await stat(absolute,{bigint:true});
  if (!info.isFile()) throw Object.assign(new Error('资源不存在。'), {status:404});
  const key = [info.dev,info.ino,info.size,info.ctimeNs,info.mtimeNs].join('-');
  if (file === resource && hashed.test(file)) {
    headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    if (compressible.test(file) && info.size >= 512n) {
      headers.Vary = 'Accept-Encoding';
      if (acceptsGzip(request.headers['accept-encoding'])) headers['Content-Encoding'] = 'gzip';
    }
  } else if (file === 'portal.html' || file === 'transfer.html') {
    headers['Cache-Control'] = 'no-cache';
    headers.ETag = 'W/"' + key + '"';
    if (request.headers['if-none-match'] === headers.ETag) {
      response.writeHead(304, headers);
      return response.end();
    }
  }
  let content;
  if (request.method !== 'HEAD')
    content = await (headers['Content-Encoding'] ? compressedAsset(absolute,key) : readFile(absolute));
  if (content || !headers['Content-Encoding']) headers['Content-Length'] = String(content?.length ?? info.size);
  response.writeHead(200, headers);
  response.end(content);
}

export async function jsonBody(request, limit = 4_100_000) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || ''))
    throw Object.assign(new Error('需要 JSON 请求。'), { status: 415 });
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('请求过大。'), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('JSON 格式无效。');
  }
}
