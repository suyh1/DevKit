import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import { serviceActions, entryKey, validateDeclaration, validateVariants } from '../shared/plugin-contract-v2.mjs';
import { desktopOwner } from '../shared/workspace-plugins.mjs';
import { verify } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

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

// Resolve platform-specific implementations from verified, discovered records.
export function pluginContract(items, group, slot, platform = process.platform + '-' + process.arch) {
  const matches = items?.filter(item => item.contributes?.[group]?.some(value => {
    const local = value.id ?? value;
    return local === slot || entryKey(item,group,local) === slot;
  }) && (item.platforms.includes('all') || item.platforms.includes(platform))) ?? [];
  if (matches.length > 1) throw Error('存在同名插件入口，请使用完整入口键：' + slot);
  return matches[0];
}
const groups = new Set(['tools', 'workspaces', 'protocols', 'features']);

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

function validDesktop(item) {
  if (item.desktop === undefined) return true;
  if (!Array.isArray(item.desktop) || item.desktop.length > 128) return false;
  const seen = new Set();
  for (const entry of item.desktop) {
    if (!entry || !['tools', 'workspaces'].includes(entry.group) ||
        !item.contributes[entry.group]?.includes(entry.id) || seen.has(entry.group+'/'+entry.id)) return false;
    seen.add(entry.group+'/'+entry.id);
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
export function supportedPluginFor(item, platform, reference = []) {
  if (item?.format !== 2 || item.publisher !== 'suyh1' || !semver.test(item.version)) return false;
  try { validateDeclaration(item); } catch { return false; }
  if (item.filename && item.filename !== item.id + '-' + item.version + '.devkit-plugin') return false;
  if (['theme','ui'].includes(item.kind)) return isDeepStrictEqual(item.platforms,['all']);
  if (!validContributions(item.contributes) || !validDesktop(item)) return false;
  if (item.client !== undefined && (item.client !== true || !['tool','enhancement','renderer'].includes(item.kind))) return false;
  if (item.panels !== undefined && (item.panels !== true || item.kind !== 'tool')) return false;
  if (item.collaboration !== undefined && (item.collaboration !== true || !item.contributes.workspaces?.length)) return false;
  if (item.service !== undefined && (!item.service || item.service.version !== 1 ||
      !hash.test(item.service.digest) || !(item.contributes.workspaces?.length || item.contributes.protocols?.length) ||
      Object.keys(item.service).some(key => !['version','digest','actionsDigest','background','publicRoute','resources','consent'].includes(key)) ||
      ['publicRoute','resources','background'].some(key => item.service[key] !== undefined && typeof item.service[key] !== 'boolean') ||
      (item.service.publicRoute && item.contributes.workspaces?.some(id => ['api','assets','official-plugins'].includes(id))) ||
      (item.service.consent && (!item.service.background || !['enable','disable'].every(key =>
        typeof item.service.consent[key] === 'string' && item.service.consent[key].length <= 512))))) return false;
  if (item.service) {
    if (!item.assets?.files.includes('server/service.mjs')) return false;
    if (item.service.actionsDigest === undefined) {
      if (item.assets.files.includes('server/actions.json')) return false;
      try { serviceActions(item); } catch { return false; }
    } else if (!hash.test(item.service.actionsDigest) || !item.assets.files.includes('server/actions.json')) return false;
  }
  // Development fixtures may supply a previously verified reference to test
  // ownership changes independently of installation.
  const previous = reference.find(row=>row.id===item.id);
  if (previous && ['kind','apiVersion','capability','platforms'].some(k=>!isDeepStrictEqual(item[k],previous[k]))) return false;
  for (const group of ['tools','workspaces']) for(const id of item.contributes[group] ?? []) {
    if (desktopOwner(group,id) || reference.some(p=>p.id!==item.id && p.contributes[group]?.includes(id)
        && entryKey(p,group,id)===entryKey(item,group,id))) return false;
  }
  if (item.contributes.protocols?.some(id=>['ssh','sftp','share'].includes(id))) return false;
  const {kind, capability, apiVersion, contributes: slots} = item;
  const single = item.platforms?.length===1;
  if (!single) return false;
  const local = item.platforms[0];
  if (kind==='driver' || kind==='runtime') return local!=='all' && (kind==='driver'
    ? apiVersion===4 && local===platform && slots.protocols?.length>0
    : apiVersion===1 && slots.features?.length>0);
  if (local!=='all') return false;
  if (kind==='tool') return capability===adapterTypes.worker && apiVersion===3 &&
    slots.tools?.length>0 && isDeepStrictEqual(item.tools,slots.tools) && !slots.protocols &&
    (!previous || isDeepStrictEqual(slots.workspaces,previous.contributes.workspaces));
  if (kind==='workspace') return capability===adapterTypes.panel && apiVersion===4 && !slots.tools;
  if (kind==='enhancement') return apiVersion===2 && capability===adapterTypes.search && slots.features?.includes(capability);
  if (kind==='protocol') return apiVersion===4 && slots.protocols?.length>0;
  if (kind==='resource') return apiVersion===4 && slots.features?.length>0;
  if (kind==='renderer') return apiVersion===1 && slots.tools?.length>0;
  return false;
}

export const legacyNotice = '旧版插件无法在此版本运行。请更新插件和配套签名清单后重试。';

function authenticate({ schema, plugins, signature }, publicKey) {
  if (![1,2].includes(schema) || !Array.isArray(plugins) || !plugins.length || typeof signature !== 'string' ||
      !verify(null, Buffer.from(JSON.stringify({ schema, plugins })), publicKey, Buffer.from(signature, 'base64')))
    throw new Error('官方插件清单签名无效。');
  if (Buffer.byteLength(JSON.stringify({schema,plugins,signature})) > catalogLimit) throw Error('插件目录超出大小限制。');
}

// Only inventory and file diagnostics need historical labels. Do not return any
// URL, entry point, capability, permission or signed proof for these records.
export function catalogInventory(proof, publicKey = catalogKey) {
  if (proof.schema !== 1) {
    validateCatalog(proof, publicKey);
    return proof;
  }
  authenticate(proof, publicKey);
  const ids = new Set();
  const plugins = proof.plugins.map(({id,version,name,sha256,size,filename}) => {
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(id) || ids.has(id) ||
        /^(catalog|con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(id) ||
        typeof name !== 'string' || typeof version !== 'string' || !semver.test(version) ||
        typeof sha256 !== 'string' || !hash.test(sha256) || !Number.isSafeInteger(size) ||
        size <= 0 || size > archiveLimit || filename !== id + '-' + version + '.devkit-plugin')
      throw Error('官方插件清单格式无效。');
    ids.add(id);
    return {id,version,name,sha256,size,filename,legacy:true};
  });
  return {schema:1,plugins};
}

export function validateCatalog(proof, publicKey = catalogKey) {
  authenticate(proof, publicKey);
  if (proof.schema !== 2) throw Error(legacyNotice);
  const {plugins} = proof;
  validateVariants(plugins);
  if (plugins.some(p => p.publisher !== 'suyh1')) throw Error('签名发布者不匹配。');
  const ids = new Set();
  const claims = new Set();
  for (const item of plugins) {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(item.id) || ids.has(item.id) ||
        /^(catalog|con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(item.id) ||
        !['kind','icon','categoryName','categoryEn','nameEn','capability'].every(key => typeof item[key] === 'string' && item[key].length > 0) ||
        !Array.isArray(item.platforms) || !item.platforms.every(p => ['all','linux-arm64','linux-x64','win32-x64','darwin-arm64'].includes(p)) || !semver.test(item.version) ||
        !Number.isInteger(item.apiVersion) || !hash.test(item.sha256) ||
        item.filename !== item.id + '-' + item.version + '.devkit-plugin' || !officialPackageUrl(item.url, item.filename) ||
        !Number.isSafeInteger(item.size) || item.size <= 0 || item.size > archiveLimit ||
        typeof item.name !== 'string' || typeof item.description !== 'string' ||
        item.capability === adapterTypes.nodeRuntime && (!hash.test(item.nodeSha256) || !semver.test(item.nodeVersion) || parseInt(item.nodeVersion) < 24))
      throw new Error('官方插件清单格式无效。');
    for (const group of ['tools', 'workspaces']) {
      const slots = item.contributes?.[group];
      if (!Array.isArray(slots)) continue;
      for (const slot of slots) {
        const key = entryKey(item,group,slot);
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
