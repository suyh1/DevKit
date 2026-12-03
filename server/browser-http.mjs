import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { assetContentType, initSync, publicFiles } from './browser-assets-core.mjs';
export { csp } from './browser-policy.mjs';
export const localAddresses = () => [
  ...new Set([
    '127.0.0.1',
    ...Object.values(networkInterfaces())
      .flat()
      .filter((item) => item && item.family === 'IPv4')
      .map((item) => item.address),
  ]),
];
let assetsCore;
function loadAssetsCore() {
  return assetsCore ??= readFile(new URL('./browser-assets-core_bg.wasm', import.meta.url))
    .then(module => initSync({ module }))
    .catch(error => { assetsCore = undefined; throw error; });
}
export async function browserAssets(dist, page) {
  const [manifest] = await Promise.all([readFile(path.join(dist, '.vite', 'manifest.json')), loadAssetsCore()]);
  return new Set(publicFiles(manifest, page).map(file => '/' + file));
}

export async function serveAsset(dist, file, request, response) {
  const absolute = path.resolve(dist, file),
    relative = path.relative(dist, absolute);
  if (relative.startsWith('..') || path.isAbsolute(relative) || file.includes('\\'))
    throw Object.assign(new Error('路径无效。'), { status: 403 });
  const [content] = await Promise.all([readFile(absolute), loadAssetsCore()]);
  response.writeHead(200, {
    'Content-Type': assetContentType(path.extname(file).slice(1)),
  });
  response.end(request.method === 'HEAD' ? undefined : content);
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
