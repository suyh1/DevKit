import { validateDeclaration, validateVariants } from '../shared/plugin-contract-v2.mjs';
import { desktopOwner } from '../shared/workspace-plugins.mjs';
import { verify } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import catalog from '../official-plugins.json' with { type: 'json' };

const releases = 'https://github.com/suyh1/DevKit-Plugins/releases/download/';
export const pluginBase = releases + 'official-plugins/';
export const catalogUrl = releases + 'plugin-catalog-v2/official-plugins.json';
export const catalogKey = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAoFU87W15BSmNPTB6nzsugq95YL1atIhybEJ35zyFWn8=
-----END PUBLIC KEY-----
`;
export const archiveLimit = 80 * 1024 * 1024;
export const catalogLimit = 256 * 1024;
const semver = /^[1-9]\d{0,7}\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
const hash = /^[0-9a-f]{64}$/;
function officialPackageUrl(url, filename) {
  if (url === pluginBase + filename) return true;
  if (typeof url !== 'string' || !url.startsWith(releases)) return false;
  // Compare the signed string directly. URL normalization could hide extra path components.
  const [tag, file, extra] = url.slice(releases.length).split('/', 3);
  return /^plugins-\d{8}-[a-f0-9]{12}$/.test(tag) && file === filename && extra === undefined;
}

export function compareVersion(a, b) {
  const left = a.split('.').map(Number), right = b.split('.').map(Number);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

// Keep the original adapter ownership for existing installations. Ordinary
// desktop extensions can be installed from a newer verified catalog.
const bundled = structuredClone(validateCatalog(catalog));
const contracts = new Map(bundled.map(item => [item.id, item]));
// Resolve the signed owner of a host adapter even when its code is absent.
// Callers still have to acquire a lease on that installation before executing it.
export function pluginContract(group, slot, platform = process.platform + '-' + process.arch) {
  return bundled.find(item => item.contributes[group]?.includes(slot) &&
    (item.platforms.includes('all') || item.platforms.includes(platform)));
}
const searchContract = pluginContract('features', 'task-search-v1');
export const toolContracts = new Map(bundled.filter(item => item.capability === 'tool-worker-v1')
  .map(item => [item.id, item.tools.slice()]));
export const workspaceIds = new Set(bundled.filter(item => item.capability === 'workspace-ui-v1').map(item => item.id));
const groups = new Set(['tools', 'workspaces', 'protocols', 'features']);
const contractFields = ['kind', 'apiVersion', 'capability', 'platforms', 'tools', 'contributes'];

function validContributions(slots) {
  if (!slots || typeof slots !== 'object' || Array.isArray(slots)) return false;
  let count = 0;
  for (const [group, names] of Object.entries(slots)) {
    if (!groups.has(group) || !Array.isArray(names) || new Set(names).size !== names.length ||
        !names.every(name => typeof name === 'string' && name.length <= 64 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name))) return false;
    count += names.length;
  }
  return count > 0;
}

function desktopContract(item, base) {
  const worker = item.kind === 'tool' && item.apiVersion === 3 && item.capability === 'tool-worker-v1';
  const panel = item.kind === 'workspace' && item.apiVersion === 4 && item.capability === 'workspace-ui-v1';
  if ((!worker && !panel) || !isDeepStrictEqual(item.platforms, ['all'])) return false;
  if (base && ['kind', 'apiVersion', 'capability'].some(field => base[field] !== item[field])) return false;
  const mutable = worker ? 'tools' : 'workspaces';
  const slots = item.contributes[mutable];
  if (!slots?.length || !isDeepStrictEqual(item.tools, worker ? slots : undefined)) return false;
  for (const group of groups) {
    if (group !== mutable && !isDeepStrictEqual(item.contributes[group], base?.contributes[group])) return false;
  }
  return slots.every(id => {
    const owner = desktopOwner(mutable, id);
    return !owner || owner === item.id;
  });
}

function validDesktop(item) {
  if (item.desktop === undefined) return true;
  if (!Array.isArray(item.desktop) || item.desktop.length > 128) return false;
  const seen = new Set();
  for (const entry of item.desktop) {
    if (!entry || !['tools', 'workspaces'].includes(entry.group) ||
        !item.contributes[entry.group]?.includes(entry.id) || seen.has(entry.id)) return false;
    seen.add(entry.id);
    for (const key of ['name', 'description', 'sample', 'input', 'output', 'action', 'component']) {
      if (entry[key] !== undefined && (typeof entry[key] !== 'string' || entry[key].length > (key === 'sample' ? 8192 : 512))) return false;
    }
    for (const key of ['examples', 'commands']) {
      const values = entry[key];
      if (values !== undefined && (!Array.isArray(values) || values.length > 32 ||
          !values.every(v => typeof v === 'string' && v.trim() && !/[\r\n]/.test(v) && v.length <= 120))) return false;
    }
  }
  return true;
}

export function supportedPlugin(item) {
  return supportedPluginFor(item, process.platform + '-' + process.arch);
}
export function supportedPluginFor(item, platform) {
  if (item?.format === 2) {
    try { validateDeclaration(item); } catch { return false; }
    if (item.publisher !== 'suyh1' || !semver.test(item.version)) return false;
    if (['theme','ui'].includes(item.kind)) return isDeepStrictEqual(item.platforms,['all']);
  }
  if (!item?.category || !semver.test(item.version) || !validContributions(item.contributes) ||
      item.id === 'core' || Object.hasOwn(Object.prototype, item.id) || !validDesktop(item)) return false;
  if (item.client !== undefined && (item.client !== true || !['tool-worker-v1', 'task-search-v1'].includes(item.capability))) return false;
  if (item.panels !== undefined && (item.panels !== true || item.kind !== 'tool')) return false;
  if (item.collaboration !== undefined && (item.collaboration !== true || !item.contributes.workspaces?.length)) return false;
  if (item.service !== undefined && (!item.service || item.service.version !== 1 ||
      !hash.test(item.service.digest) || !(item.contributes.workspaces?.length || item.contributes.protocols?.length) ||
      Object.keys(item.service).some(key => !['version','digest','background','publicRoute','resources','consent'].includes(key)) ||
      ['publicRoute','resources','background'].some(key => item.service[key] !== undefined && typeof item.service[key] !== 'boolean') ||
      (item.service.publicRoute && item.contributes.workspaces?.some(id => ['api','assets','official-plugins'].includes(id))) ||
      (item.service.consent && (!item.service.background || !['enable','disable'].every(key =>
        typeof item.service.consent[key] === 'string' && item.service.consent[key].length <= 512))))) return false;
  // Independent signed search providers share one extension contract.
  const contract = contracts.get(item.id) ?? (item.kind === 'enhancement' ? searchContract : undefined);
  if (!contract || !contractFields.every(key => isDeepStrictEqual(item[key], contract[key])))
    return desktopContract(item, contract);
  if (item.kind === 'tool' && !isDeepStrictEqual(item.tools, item.contributes.tools)) return false;
  // Drivers run on this host. SSH runtimes are selected for the remote target.
  return item.kind !== 'driver' || item.platforms.includes(platform);
}

export function validateCatalog({ schema, plugins, signature }, publicKey = catalogKey) {
  if (![1,2].includes(schema) || !Array.isArray(plugins) || !plugins.length || typeof signature !== 'string' ||
      !verify(null, Buffer.from(JSON.stringify({ schema, plugins })), publicKey, Buffer.from(signature, 'base64')))
    throw new Error('官方插件清单签名无效。');
  if (Buffer.byteLength(JSON.stringify({schema,plugins,signature})) > catalogLimit) throw Error('插件目录超出大小限制。');
  if (schema === 2) {
    validateVariants(plugins);
    if (plugins.some(p => p.publisher !== 'suyh1')) throw Error('签名发布者不匹配。');
  } else if (plugins.some(p => p.format !== undefined)) throw Error('请使用新版签名目录。');
  const ids = new Set();
  const claims = new Set();
  for (const item of plugins) {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(item.id) || ids.has(item.id) ||
        /^(catalog|con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(item.id) ||
        (item.category !== undefined && ((schema === 1 && !/^[a-z][a-z-]{0,39}$/.test(item.category)) ||
          !['kind','icon','categoryName','categoryEn','nameEn','capability'].every(key => typeof item[key] === 'string' && item[key].length > 0) ||
          !Array.isArray(item.platforms) || !item.platforms.every(p => ['all','linux-arm64','linux-x64','win32-x64','darwin-arm64'].includes(p)))) || !semver.test(item.version) ||
        !Number.isInteger(item.apiVersion) || !hash.test(item.sha256) ||
        item.filename !== item.id + '-' + item.version + '.devkit-plugin' || !officialPackageUrl(item.url, item.filename) ||
        !Number.isSafeInteger(item.size) || item.size <= 0 || item.size > archiveLimit ||
        typeof item.name !== 'string' || typeof item.description !== 'string' ||
        item.capability === 'ssh-node-v1' && (!hash.test(item.nodeSha256) || !semver.test(item.nodeVersion) || parseInt(item.nodeVersion) < 24))
      throw new Error('官方插件清单格式无效。');
    for (const group of ['tools', 'workspaces']) {
      const slots = item.contributes?.[group];
      if (!Array.isArray(slots)) continue;
      for (const slot of slots) {
        const key = group + '.' + slot;
        if (claims.has(key)) throw Error('官方插件清单重复声明入口：' + key);
        claims.add(key);
      }
    }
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
