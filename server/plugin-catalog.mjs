import { verify } from 'node:crypto';

export const pluginBase = 'https://github.com/suyh1/DevKit-Plugins/releases/download/official-plugins/';
export const catalogUrl = pluginBase + 'official-plugins.json';
export const catalogKey = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAoFU87W15BSmNPTB6nzsugq95YL1atIhybEJ35zyFWn8=
-----END PUBLIC KEY-----
`;
export const archiveLimit = 80 * 1024 * 1024;
export const catalogLimit = 256 * 1024;
const semver = /^[1-9]\d{0,7}\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
const hash = /^[0-9a-f]{64}$/;
export function compareVersion(a, b) {
  const left = a.split('.').map(Number), right = b.split('.').map(Number);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

// New signed IDs can use an existing host contract. Legacy adapters stay bound to their original IDs.
export const toolContracts = new Map([
  ['excel', ['excel-inspect']], ['parquet', ['parquet-view']], ['sqlite-viewer', ['sqlite-inspect']],
  ['font-inspector', ['font-inspect']], ['svg-optimizer', ['svg-optimize']],
  ['image-tools', ['image-compress','pixel-diff','favicon-kit']],
  ['geography', ['geo-coordinates','coord-convert','geojson-map']],
  ['code-format', ['code-format']],
]);
export function supportedPlugin(item) {
  const contract = toolContracts.get(item.id);
  if (contract) return item.apiVersion === 3 && item.kind === 'tool' && item.capability === 'tool-worker-v1'
    && !!item.category && item.platforms?.length === 1 && item.platforms[0] === 'all'
    && Array.isArray(item.tools) && item.tools.length === contract.length && contract.every(id => item.tools.includes(id));
  if (['mermaid', 'project-todos', 'ssh-node-win32-x64', 'ssh-node-linux-x64', 'ssh-node-linux-arm64'].includes(item.id))
    return item.apiVersion === 1;
  return item.apiVersion === 2 && !!item.category && item.kind === 'enhancement' && item.capability === 'task-search-v1'
    && item.platforms?.length === 1 && item.platforms[0] === 'all';
}

export function validateCatalog({ schema, plugins, signature }, publicKey = catalogKey) {
  if (schema !== 1 || !Array.isArray(plugins) || !plugins.length || typeof signature !== 'string' ||
      !verify(null, Buffer.from(JSON.stringify({ schema, plugins })), publicKey, Buffer.from(signature, 'base64')))
    throw new Error('官方插件清单签名无效。');
  const ids = new Set();
  for (const item of plugins) {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(item.id) || ids.has(item.id) ||
        /^(catalog|con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(item.id) ||
        (item.category !== undefined && (!/^[a-z][a-z-]{0,39}$/.test(item.category) ||
          !['kind','icon','categoryName','categoryEn','nameEn','capability'].every(key => typeof item[key] === 'string' && item[key].length > 0) ||
          !Array.isArray(item.platforms) || !item.platforms.every(p => ['all','linux-arm64','linux-x64','win32-x64','darwin-arm64'].includes(p)))) || !semver.test(item.version) ||
        !Number.isInteger(item.apiVersion) || !hash.test(item.sha256) ||
        item.filename !== item.id + '-' + item.version + '.devkit-plugin' || item.url !== pluginBase + item.filename ||
        !Number.isSafeInteger(item.size) || item.size <= 0 || item.size > archiveLimit ||
        typeof item.name !== 'string' || typeof item.description !== 'string' ||
        item.id.startsWith('ssh-node-') && (!hash.test(item.nodeSha256) || !semver.test(item.nodeVersion) || parseInt(item.nodeVersion) < 24))
      throw new Error('官方插件清单格式无效。');
    ids.add(item.id);
  }
  return plugins;
}

export async function fetchBytes(fetcher, url, limit, timeout) {
  const result = await fetcher(url, { signal: AbortSignal.timeout(timeout), cache: 'no-store' });
  if (!result.ok || !result.body) throw new Error('HTTP ' + result.status);
  const chunks = [];
  let length = 0;
  for await (const chunk of result.body) {
    length += chunk.byteLength;
    if (length > limit) throw new Error('下载内容超出大小限制。');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length);
}
