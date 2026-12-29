import { limits, libraryName, objectUrl, verifyHead } from '../shared/plugin-catalog-v3.mjs';
import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import { serviceActions, entryKey, entries as contributions, resolveCapabilities, validateAssets, validateTokens, themePreview, validateLayout } from '../shared/plugin-contract-v2.mjs';
import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
import { isDeepStrictEqual } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, lstatSync, readFileSync, readdirSync, watch } from 'node:fs';
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { atomicFile } from './atomic-file.mjs';
import { acquireProjectLock } from './project-lock.mjs';
import { downloadPluginLibrary } from './plugin-download.mjs';
import { createGroupCommit } from './plugin-group-commit.mjs';
import { planChanges } from './plugin-group-plan.mjs';
import { createOfflineSource } from './offline-plugins.mjs';

import { supportedPlugin, catalogKey, catalogInventory, fetchCatalogInventory, receiptFor, compareVersion, archiveLimit, catalogLimit, catalogUrl, fetchBytes } from './plugin-catalog.mjs';

function appearance(directory,plugin) {
  function read(file) {
    const resource = path.join(directory,file);
    if (lstatSync(resource).size>16384) throw Error('外观资源过大。');
    return JSON.parse(readFileSync(resource,'utf8'));
  }
  return [
    ...(plugin.contributes.themes ?? []).map((v,index)=>{
      const light=validateTokens(read(v.light)),dark=validateTokens(read(v.dark));
      if(plugin.themePreviews && !isDeepStrictEqual(plugin.themePreviews[index],
        {id:v.id,light:themePreview(light),dark:themePreview(dark)})) throw Error('商店主题预览与安装包配色不一致。');
      return {...v,provider:plugin.id,description:plugin.description,light,dark};
    }),
    ...(plugin.contributes.ui ?? []).map(v=>({...v,provider:plugin.id,publisher:plugin.publisher,revision:plugin.sha256,description:plugin.description,layout:validateLayout(v,read(v.layout))})),
  ];
}

function requiredFiles(plugin) {
  if (plugin.kind === 'theme') return plugin.contributes.themes.flatMap(v=>[v.light,v.dark]);
  if (plugin.kind === 'ui') return plugin.contributes.ui.map(v=>v.layout);
  const required = new Set(plugin.assets.files);
  if (plugin.kind === 'workspace') required.add('ui.js');
  if (plugin.kind === 'driver' || plugin.kind === 'protocol') required.add('server/driver.mjs');
  if (plugin.kind === 'tool') required.add('tool.js');
  if (plugin.kind === 'runtime') required.add('runtime.gz');
  return [...required];
}

const digestOf = bytes => createHash('sha256').update(bytes).digest('hex');
// Avoid hashing large models on every registry poll. A replacement, including
// a same-size rewrite, invalidates the digest cache independently of fs.watch.
const fingerprints = new Map();
const fileIdentity = info => [info.dev, info.ino, info.size, info.ctimeNs, info.mtimeNs].join('/');
const sameItems = (a,b) => a.length === b.length && a.every((item,index) => item === b[index]);
// A catalog may also be used by offline discovery. Keep the verified
// declarations immutable when caching their compatibility by identity.
function freezeCatalog(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freezeCatalog(child);
  }
  return value;
}

function digestKey(info, expected) {
  if (!info.isFile() || !expected || Number(info.size) !== expected.size) throw new Error('插件文件长度异常。');
  if (typeof expected.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(expected.sha256)) throw Error('插件文件摘要无效。');
  return fileIdentity(info) + '/' + expected.sha256;
}
function rememberDigest(file, key) {
  if (fingerprints.size >= limits.count * 8 && !fingerprints.has(file))
    fingerprints.delete(fingerprints.keys().next().value);
  fingerprints.set(file, key);
}
function verifyFile(file, expected) {
  const key = digestKey(lstatSync(file, { bigint: true }),expected);
  if (fingerprints.get(file) === key) return;
  if (digestOf(readFileSync(file)) !== expected.sha256) throw new Error('插件文件校验失败。');
  rememberDigest(file, key);
}

async function warmDigest(file, expected) {
  const info = await lstat(file, {bigint:true});
  const key = digestKey(info,expected);
  if (fingerprints.get(file) === key) return;
  const hash = createHash('sha256');
  if (info.size < 256 * 1024) hash.update(await readFile(file));
  else for await (const chunk of createReadStream(file,{highWaterMark:256*1024})) hash.update(chunk);
  if (hash.digest('hex') !== expected.sha256) throw Error('插件文件校验失败。');
  if (key === digestKey(await lstat(file,{bigint:true}),expected)) rememberDigest(file,key);
}

// The signed archive digest pins both the policy and the manifest. Check
// the on-disk inventory first, including on every reuse of a parsed policy.
const policies = new Map();
function policy(directory, plugin, files) {
  const asset = 'server/actions.json', digest = plugin.service.actionsDigest;
  if (digest && (files[asset]?.sha256 !== digest || files[asset].size > 128 * 1024))
    throw Error('后台操作与签名清单不一致。');
  const key = plugin.sha256 + '/' + files['plugin.json'].sha256;
  if (policies.has(key)) return policies.get(key);
  const source = digest && readFileSync(path.join(directory, asset), 'utf8');
  const table = digest ? JSON.parse(source) : {};
  if (digest && JSON.stringify(table) !== source) throw Error('后台操作声明格式无效。');
  const rules = serviceActions(plugin, table);
  if (policies.size >= 1024) policies.delete(policies.keys().next().value);
  policies.set(key, rules);
  return rules;
}

function checkFiles(directory, plugin, files) {
  if (plugin.format !== 2) throw Error('插件包格式无效。');
  if (!lstatSync(directory).isDirectory()) throw new Error('插件目录无效。');
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw new Error('插件文件清单无效。');
  for (const [name, expected] of Object.entries(files)) {
    if (!safeMember(name)) throw new Error('插件文件名无效。');
    verifyFile(path.join(directory, name), expected);
  }
  const passive = ['theme','ui'].includes(plugin.kind);
  if (!passive) {
    if (!plugin.assets) throw Error('请更新插件以提供文件清单。');
    validateAssets(plugin.assets);
    if (Object.keys(files).length !== plugin.assets.files.length + 1) throw Error('插件文件与签名清单不一致。');
  }
  for (const name of ['plugin.json', ...requiredFiles(plugin)]) {
    if (!Object.hasOwn(files, name)) throw new Error('插件文件清单不完整。');
    const file = lstatSync(path.join(directory, name), { throwIfNoEntry: false });
    if (!file?.isFile() || !file.size) throw new Error('插件缺少必要文件。');
  }
  if (plugin.panels && !files?.['ui.js']) throw Error('插件缺少工作区。');
  if (plugin.client && !files?.['client.js']) throw Error('插件缺少前端入口。');
  if (plugin.service) {
    const service = files?.['server/service.mjs'];
    if (!service || service.sha256 !== plugin.service.digest) throw Error('后台模块与签名清单不一致。');
  }
  const manifest = JSON.parse(readFileSync(path.join(directory, 'plugin.json'), 'utf8'));
  const {filename,sha256,size,url,...declared} = plugin;
  const {entry,entryEn,input,inputEn,output,outputEn,...packaged} = manifest;
  if (!isDeepStrictEqual(packaged,declared)) throw Error('插件清单不匹配。包内声明与签名目录不一致。');
  if (plugin.service) policy(directory, plugin, files);
  if (passive) {
    appearance(directory,plugin);
    const assets = new Set(['plugin.json',...requiredFiles(plugin)]);
    if (Object.keys(files).some(f=>!assets.has(f))) throw Error('外观包只能包含已声明的数据。');
  }
}

function complete(directory, plugin, files) {
  try { checkFiles(directory, plugin, files); return true; }
  catch { return false; }
}

function safeMember(name) {
  return typeof name === 'string' && name.length <= 240 && name.split('/').every(part =>
    /^[a-zA-Z0-9_@-][a-zA-Z0-9_.@-]*$/.test(part) && !part.endsWith('.') &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}

async function unpack(bytes, destination, plugin) {
  const { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
  const names = new Set(), files = Object.create(null);
  let total = 0;
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      const name = entry.filename, key = name.toLowerCase();
      total += entry.uncompressedSize;
      if (!safeMember(name) || entry.directory || entry.encrypted || names.has(key) || names.size >= 150 ||
          total > 160 * 1024 * 1024 || (entry.unixMode & 0o170000) && (entry.unixMode & 0o170000) !== 0o100000)
        throw new Error('插件包含不支持的文件。');
      names.add(key);
      const file = path.join(destination, name);
      await mkdir(path.dirname(file), { recursive: true });
      const content = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true });
      files[name] = { size: content.length, sha256: digestOf(content) };
      await writeFile(file, content, { flag: 'wx', mode: 0o600 });
    }
  } finally { await reader.close(); }
  checkFiles(destination, plugin, files);
  return files;
}

// Antivirus scanners can briefly hold extracted files on Windows.
async function move(from, to) {
  for (let n = 0; ; n++) {
    try { await rename(from, to); return; }
    catch (error) {
      // Windows may hold an extracted directory open briefly. Keep the
      // atomic move and rollback path, and cap the total wait at 6.3 s.
      if (process.platform !== 'win32' || n >= 20 || !['EPERM','EBUSY','EACCES'].includes(error.code)) throw error;
      await delay(Math.min(350, 70 * (n + 1)));
    }
  }
}

// All discovery paths require a verified catalog and a compatible host adapter.
export function createOfficialPluginStore({ directory, catalogFile, devPackages, publicKey = catalogKey, fetchPackage = fetch }) {
  directory = path.resolve(directory);
  const groupCommit = createGroupCommit(directory);
  let baseline, watcher, refreshTimer;
  const listeners = new Set();
  const cachePath = path.join(directory, 'catalog-v3.json');
  const indexes = new WeakMap();
  function lookup(inventory,id) {
    if (!inventory) return;
    if (!indexes.has(inventory)) indexes.set(inventory,new Map(inventory.plugins.map(p=>[p.id,p])));
    return indexes.get(inventory).get(id);
  }
  // Short links must never move to another publisher or logical package.
  // Pins survive uninstall. They can only restrict a spelling, never grant access.
  const aliasFile = path.join(directory,'.entry-owners.json');
  function aliases() {
    if (!existsSync(aliasFile)) return {};
    const data=JSON.parse(readFileSync(aliasFile,'utf8'));
    if (!data || typeof data!=='object' || Array.isArray(data)) throw Error('插件入口映射损坏。');
    return data;
  }
  async function pinAliases(...plugins) {
    const pins=aliases();
    let changed=false;
    for (const item of [...enabledRevisions(),...plugins]) for (const {path,key} of contributions(item)) {
      if (Object.hasOwn(pins,path)) continue;
      pins[path]=key;
      changed=true;
    }
    if (changed) await atomicFile(aliasFile,JSON.stringify(pins));
  }
  const marker = id => path.join(directory, id + '.json');
  const entries = () => allEntries().filter(supportedRecord);
  function readBaseline() {
    if (!catalogFile || !existsSync(catalogFile)) return { plugins: [], receipts: [] };
    if (!baseline) {
      if (lstatSync(catalogFile).size > catalogLimit) throw Error('插件目录超出大小限制。');
      const source = JSON.parse(readFileSync(catalogFile, 'utf8'));
      baseline = freezeCatalog(catalogInventory(source, publicKey));
    }
    return baseline;
  }
  function allEntries() { return readBaseline().plugins; }
  function localMarkers() {
    if (!existsSync(directory)) return [];
    return readdirSync(directory, { withFileTypes: true }).flatMap(file => {
      const id = file.isFile() && file.name.match(/^([a-z][a-z0-9-]{0,63})\.json$/)?.[1];
      if (!id || /^(catalog|catalog-v3|con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(id)) return [];
      return typeof catalogFile === 'string' && marker(id) === path.resolve(catalogFile) ? [] : [id];
    });
  }
  function discovered(proof = readCache(), unavailable, ids = localMarkers()) {
    const known = new Map(entries().map(p => [p.id, p]));
    for (const p of proof?.plugins || []) if (supportedRecord(p) && !known.has(p.id)) known.set(p.id, p);
    // Keep offline installs manageable even after the cached catalog is removed or superseded.
    for (const id of ids) {
      if (known.has(id)) continue;
      const data = state({ id });
      if (!data) continue;
      const recorded = [lookup(readBaseline(),id),lookup(proof,id)].find(row=>row && row.sha256===data.sha256)
        ?? recordedEntry({id},data);
      if (data.status !== 'incompatible' && supportedRecord(recorded)) known.set(id, recorded);
      else if (unavailable) {
        // Inventory only. Never expose a URL, executable contribution or
        // package digest for installation from an unsupported marker.
        unavailable.push({
          id, name: recorded?.name || id, description: '本机安装记录需要核对。',
          version: recorded?.version ?? '', filename: '', size: 0, online: false, localOnly: true,
          status: 'incompatible', listing:recorded ? listing(recorded,proof) : 'unknown', recordOnly:!recordedEntry({id},data), recordedVersion: recorded?.version, recordedSha256: data.sha256,
          preference: data.status === 'incompatible' ? undefined : data.status,
        });
      }
    }
    return known;
  }
  function byId(id) {
    if (typeof id!=='string' || !/^[a-z][a-z0-9-]{0,63}$/.test(id) ||
        /^(catalog|catalog-v3|con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(id)) return;
    const base = lookup(readBaseline(),id), online = lookup(readCache(),id);
    return (supportedRecord(base) && base) || (supportedRecord(online) && online)
      || signedEntry({id}, state({id}));
  }
  function baseEntry(id) {
    const item = byId(id);
    if (!item) {
      throw new Error('当前版本未收录此官方插件。');
    }
    return item;
  }
  // The signed head is the commit point. Stage a complete verified snapshot
  // first. A crash on either side of the head switch leaves a matching copy.
  const headPath = path.join(directory,'.catalog-head.json');
  const pendingPath = path.join(directory,'.catalog-next.json');
  const localCatalog = new Map();
  let needsSync = false;
  function localFile(file) {
    const info = lstatSync(file,{bigint:true,throwIfNoEntry:false});
    if (!info) { localCatalog.delete(file); return; }
    const isHead = file===headPath;
    if (!info.isFile() || info.size>BigInt(isHead ? limits.head : catalogLimit))
      throw Error('本机目录版本记录损坏。');
    const key = fileIdentity(info);
    const cached = localCatalog.get(file);
    if (cached?.key===key) return cached.value;
    const source = JSON.parse(readFileSync(file,'utf8'));
    if (!isHead && source?.type!=='snapshot') throw Error('本机目录格式无效。');
    const value = isHead ? verifyHead(source,publicKey) : freezeCatalog(catalogInventory(source,publicKey));
    localCatalog.set(file,{key,value});
    return value;
  }
  function savedSnapshot(file) {
    try { return localFile(file); } catch { return undefined; }
  }
  // Compact negative evidence only. The local ledger cannot authorize an
  // install. Tombstones survive uninstall and a restart between releases.
  const withdrawalPath=path.join(directory,'.catalog-withdrawals.json');
  let withdrawals;
  const emptyHistory={rows:new Map(),groups:new Map()};
  function history() {
    const info=lstatSync(withdrawalPath,{bigint:true,throwIfNoEntry:false});
    if (!info) return emptyHistory;
    if (!info.isFile() || info.size>BigInt(catalogLimit)) throw Error('本机插件下架历史已损坏。');
    const key=fileIdentity(info);
    if (withdrawals?.key===key) return withdrawals;
    const data=JSON.parse(readFileSync(withdrawalPath,'utf8'));
    if (data?.schema!==3 || !Array.isArray(data.withdrawn)) throw Error('本机插件下架历史无效。');
    const rows=new Map(), groups=new Map();
    for (const item of data.withdrawn) {
      if (!item?.id || !item.publisher || !item.logicalId || rows.has(item.id) ||
          !/^\d+\.\d+\.\d+$/.test(item.version) || !Number.isSafeInteger(item.sequence))
        throw Error('本机插件下架记录无效。');
      rows.set(item.id,item);
      const group=item.publisher+'/'+item.logicalId;
      if (!groups.has(group)) groups.set(group,[]);
      groups.get(group).push(item);
    }
    return withdrawals={key,rows,groups};
  }
  function listing(plugin,cache=readCache()) {
    if (!cache) return 'unknown';
    const current=lookup(cache,plugin.id);
    if (current?.sha256===plugin.sha256) return 'listed';
    try {
      const old=history().rows.get(plugin.id);
      if (old?.sequence<=cache.source.head.sequence && old.publisher===plugin.publisher && old.logicalId===plugin.logicalId &&
          (!current || compareVersion(plugin.version,old.version)<=0)) return 'withdrawn';
      if (current && current.publisher===plugin.publisher && current.logicalId===plugin.logicalId) return 'listed';
    } catch { /* A damaged local ledger never establishes a listing. */ }
    return 'unknown';
  }
  async function checkReappearances(current,next,sequence) {
    // A normal upgrade touches only the active inventory. Rebuild the two
    // indexes when the ledger changes, including edits by a second process.
    // A row staged before a failed head switch is not committed yet.
    const {rows,groups}=history(), cutoff=current?.source.head.sequence ?? sequence;
    for (const item of next.values()) {
      const old=rows.get(item.id);
      if (old?.sequence<=cutoff && (old.publisher!==item.publisher || old.logicalId!==item.logicalId ||
          compareVersion(item.version,old.version)<=0)) throw Error('重新上架必须使用原插件身份和更高版本。');
      const variants=groups.get(item.publisher+'/'+item.logicalId);
      if (variants?.some(row=>row.sequence<=cutoff && compareVersion(item.version,row.version)<=0))
        throw Error('重上架版本不得低于或等于下架前版本。');
    }
    let changed;
    for (const old of current?.plugins ?? []) if (!next.has(old.id)) {
      const {id,publisher,logicalId,version}=old;
      changed ??= new Map(rows);
      changed.set(id,{id,publisher,logicalId,version,sequence});
    }
    if (changed) {
      const bytes=Buffer.from(JSON.stringify({schema:3,withdrawn:[...changed.values()]}));
      if (bytes.length>catalogLimit) throw Error('本机插件下架历史过大，已保留原有目录。');
      await atomicFile(withdrawalPath,bytes);
    }
  }
  function readCache() {
    needsSync = false;
    try {
      const head = localFile(headPath);
      if (head) {
        for (const file of [cachePath,pendingPath]) {
          const saved = savedSnapshot(file);
          if (saved?.source.head.signature===head.signature) return saved;
        }
      }
      needsSync = !!head || existsSync(cachePath);
    } catch { needsSync = true; }
    // A signed but displaced snapshot may not authorize even a bare file import.
    return undefined;
  }
  // Marker records and their signed entries stay private. Their identity is
  // reused only after checking the file itself, including in-place rewrites.
  const records = new Map(), signed = new WeakMap(), inventories = new WeakMap();
  // Keep typical installations hot without allowing large or damaged
  // markers to grow the cache without bound. Count rollback data as well.
  let recordBytes = 0;
  function forgetRecord(id) {
    const old = records.get(id);
    if (!old) return;
    recordBytes -= old.size;
    records.delete(id);
  }
  function state(plugin, writing = false, preload) {
    try { return groupCommit.read(plugin.id, info=>readMarker(plugin,info,writing,preload)); }
    catch (error) {
      if (writing) throw error;
      return {status:'incompatible'};
    }
  }
  function readMarker(plugin, info, writing, preload) {
    try {
      const file = marker(plugin.id);
      if (!info) return null;
      if (!info.isFile()) {
        if (writing) throw new Error('插件安装记录不是普通文件。');
        return null;
      }
      const key = fileIdentity(info);
      const prior = records.get(plugin.id);
      if (prior?.key === key) return prior.data;
      if (preload && preload.key !== key) return null;
      let data = JSON.parse(preload?.text ?? readFileSync(file, 'utf8'));
      const status = ['enabled', 'disabled'].includes(data?.status) ? data.status : 'incompatible';
      // Version evidence and the preference may fail independently. A missing
      // preference still prevents discovery or activation through this record.
      if (typeof data?.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(data.sha256)) return { status };
      if (status === 'incompatible') data = { status, sha256: data.sha256, proof: data.proof };
      const size = Number(info.size);
      forgetRecord(plugin.id);
      if (size <= limits.total) {
        while (records.size >= limits.count || recordBytes + size > 2 * limits.total)
          forgetRecord(records.keys().next().value);
        records.set(plugin.id, { key, data, size });
        recordBytes += size;
      }
      return data;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      if (writing && !(error instanceof SyntaxError)) throw error;
      return { status: 'incompatible' };
    }
  }
  const proofs = new Map();
  function verifiedEntry(proof,id,digest,record) {
    // Cache verification by the full signed bytes. The marker preference
    // and every installed file are still checked separately on each use.
    if (proof?.type !== 'receipt') return;
    const key = digestOf(JSON.stringify(proof));
    if (!proofs.has(key)) {
      const {plugins:entries}=catalogInventory(proof,publicKey);
      if (proofs.size>=16) proofs.delete(proofs.keys().next().value);
      proofs.set(key,{proof:freezeCatalog(proof), byId:new Map(entries.map(p=>[p.id,p]))});
    }
    const verified = proofs.get(key);
    // Keep a self-contained receipt for this revision and its platform variants.
    if (record) record.proof = verified.proof;
    const item=verified.byId.get(id);
    if (item?.sha256===digest) return structuredClone(item);
  }
  function recordedEntry(plugin, data) {
    if (!data?.sha256) return;
    if (data.proof) {
      const previous = signed.get(data);
      if (previous?.id === plugin.id) return previous.entry;
      let entry;
      try { entry = verifiedEntry(data.proof,plugin.id,data.sha256,data); }
      catch { /* Invalid signed records cannot authorize a package. */ }
      if (!entry) {
        // A same-size repair may share the rejected file's timestamps. Only
        // evict that exact marker, never a newer record or a rollback parent.
        if (records.get(plugin.id)?.data === data) forgetRecord(plugin.id);
        return;
      }
      signed.set(data, { id:plugin.id, entry });
      return entry;
    }
    // A matching catalog can explain the version of an incomplete marker.
    // Reinstallation must supply its own proof before it becomes executable.
    if (plugin.sha256 === data.sha256) return {id:plugin.id,version:plugin.version,name:plugin.name};
  }
  const compatible = new WeakMap();
  function supportedRecord(entry) {
    if (!entry) return false;
    if (!compatible.has(entry)) compatible.set(entry,supportedPlugin(entry));
    return compatible.get(entry);
  }
  function signedEntry(plugin, data) {
    if (data?.status === 'incompatible') return;
    const recorded = recordedEntry(plugin, data);
    return supportedRecord(recorded) ? recorded : undefined;
  }
  // Yield between markers and stream large model files. This only primes
  // proof and digest caches. Activation always checks the live marker and
  // file identities again, even when another process writes during warmup.
  const warming = new Map();
  function warm(status = 'enabled') {
    if (!warming.has(status)) warming.set(status, prefetch(status).finally(() => warming.delete(status)));
    return warming.get(status);
  }
  async function visitMarkers(visit) {
    const pending = localMarkers();
    async function worker() {
      while (pending.length) {
        const id = pending.pop(), file = marker(id);
        try {
          const info = await lstat(file,{bigint:true});
          if (!info.isFile()) continue;
          const key = fileIdentity(info);
          const text = records.get(id)?.key === key ? undefined : await readFile(file,'utf8');
          await visit(id, state({id},false,{key,text}));
        } catch { /* Ordinary verification will reject unreadable or changing files. */ }
      }
    }
    await Promise.all(Array.from({length:Math.min(3,pending.length)}, worker));
  }
  function prefetch(status) {
    return visitMarkers(async (id, data) => {
      if (data?.status !== status) return;
      const plugin = signedEntry({id}, data);
      if (!plugin || !data.files) return;
      const root = path.join(directory,id,plugin.sha256);
      if (!(await lstat(root)).isDirectory()) return;
      for (const [name, expected] of Object.entries(data.files)) {
        if (!safeMember(name)) break;
        await warmDigest(path.join(root,name), expected);
      }
    });
  }
  function installation(plugin, data = state(plugin), deferDisabled = false) {
    // The last choice belongs to the installation, including when the old API no longer loads.
    const recorded = recordedEntry(plugin, data);
    const marked = data?.status !== 'incompatible' && supportedRecord(recorded) ? recorded : undefined;
    // A signed marker can describe an inactive provider, but must never
    // supply an installed revision or grant execution before file checks.
    if (deferDisabled && data?.status === 'disabled' && marked) return {
      marked, metadata: {status:'disabled', preference:'disabled', verificationPending:true, installedConsent:marked.service?.consent,
        recordedSha256:data.sha256, recordedVersion:marked.version},
    };
    const installed = usable(marked, data?.files);
    const retained = data?.rollback && signedEntry(plugin,data.rollback);
    const rollback = retained && installed && retained.publisher === installed.publisher &&
      retained.logicalId === installed.logicalId && compareVersion(retained.version,installed.version)<0 ? usable(retained,data.rollback.files) : undefined;
    const status = !data ? 'available' : installed ? data.status : 'incompatible';
    const metadata = { status, installedConsent:installed?.service?.consent, ...(rollback && { rollbackVersion:rollback.version, rollbackPermissions:rollback.permissions }),
      ...(installed && data.rollback && !rollback && {rollbackProblem:'上一版文件缺失或已损坏，当前版本仍可用。'}),
      ...(data && !recordedEntry({id:plugin.id},data) && {recordOnly:true}),
      ...(installed && typeof data.skipVersion==='string' && {skipVersion:data.skipVersion}), preference: data?.status === 'incompatible' ? undefined : data?.status,
      recordedSha256: data?.sha256, recordedVersion: recorded?.version,
      installedVersion: installed?.version, installedSha256: installed?.sha256 };
    return { marked, installed, metadata, rollback };
  }
  function assertSelection(expected, plugin, current) {
    if (!expected) return; // Direct programmatic installation, with no preceding selection.
    if (expected.id !== plugin.id || expected.sha256 !== plugin.sha256 || expected.version !== plugin.version)
      throw new Error('插件包或版本已变化，请重新选择。');
    assertInstallation(expected, current);
  }
  function assertInstallation(expected, current) {
    const status = expected.status==='incompatible' && expected.installedSha256 ? expected.preference : expected.status;
    if (status!==current.status || ['recordedSha256', 'preference'].some(field=>expected[field]!==current[field]))
      throw new Error('本机插件版本或启停状态已变化，请重新选择。');
  }
  function usable(entry, files) {
    if (!entry) return;
    const root = path.join(directory, entry.id, entry.sha256);
    const previous = inventories.get(files);
    if (previous?.entry === entry) {
      // Parsed manifests and policies are valid only while every file still
      // matches the verified inventory. Never rely solely on directory dates.
      try {
        if (!lstatSync(root).isDirectory()) return;
        for (const [file, expected] of previous.paths) verifyFile(file,expected);
        return entry;
      } catch { return; }
    }
    if (!complete(root, entry, files)) return;
    inventories.set(files,{entry,paths:Object.entries(files).map(([name,expected])=>[path.join(root,name),expected])});
    return entry;
  }
  function resolve(plugin, proof = readCache(), deferDisabled = false, hasMarker = true) {
    const data = hasMarker ? state(plugin) : null;
    const { marked, installed, metadata, rollback } = installation(plugin, data, deferDisabled);
    const row = lookup(proof,plugin.id);
    const available = supportedRecord(row) ? row : undefined;
    let latest = plugin;
    for (const item of [marked, available]) {
      if (item && (compareVersion(item.version, latest.version) > 0 || (item === available && item.sha256 === latest.sha256 && item.category))) latest = item;
    }
    return { latest, installed, metadata, rollback, proof: latest === available ? receiptFor(proof,latest) : latest.sha256 === marked?.sha256 ? data.proof : undefined };
  }
  function snapshot({deferDisabled = false, summary = false} = {}) {
    const enabled = [], upgrades = [], backups = [];
    const cache = readCache();
    // list() also covers local installations, but the online view must follow
    // the last verified remote catalog, including removals.
    const online = new Map(cache?.plugins.filter(supportedRecord).map(p => [p.id, p.sha256]));
    const unavailable = [];
    const ids = new Set(localMarkers());
    for (const id of records.keys()) if (!ids.has(id)) forgetRecord(id);
    const plugins = [...discovered(cache, unavailable, ids).values()].map(plugin => {
      const { latest, installed, metadata, rollback } = resolve(plugin, cache, deferDisabled, ids.has(plugin.id));
      if (metadata.status === 'enabled') enabled.push(installed);
      // Full service contracts and desktop guides remain in the verified
      // store. The renderer receives live entries separately for enabled tools.
      const { desktop, assets, actions, portalAccess, featureViews, sessionProfiles, ...card } = latest;
      const display = { ...(summary ? card : latest), installedGuide: installed?.configGuide, listing:listing(latest,cache), online: online.get(latest.id) === latest.sha256, ...metadata,
        updateAvailable: !!installed && compareVersion(latest.version, installed.version) > 0 };
      if (display.online && display.updateAvailable) upgrades.push({plugin:latest,display});
      if (rollback) backups.push({plugin:rollback,display});
      return display;
    });
    describeGroups(upgrades,enabled);
    describeGroups(backups,enabled,'linkedRollbacks');
    plugins.push(...unavailable);
    const {blocked} = capabilities(enabled);
    for (const row of plugins) if (blocked.has(row.id)) {
      row.status='incompatible';
      row.dependencyError=blocked.get(row.id);
    }
    const catalogSummary = needsSync ? {count:0,bytes:0,needsSync:true} : cache && {
      count:cache.plugins.length, bytes:cache.plugins.reduce((sum,p)=>sum+p.size,0),
      checkedAt:lstatSync(cachePath,{throwIfNoEntry:false})?.mtimeMs,
    };
    return { plugins:structuredClone(plugins), ...(summary && catalogSummary && {catalogSummary}), ...runtime(enabled) };
  }
  let graph, lastRuntime;
  function capabilities(enabled) {
    if (!graph || !sameItems(enabled,graph.enabled)) graph = { enabled, result:resolveCapabilities(enabled) };
    return graph.result;
  }
  // Runtime callers do not need marketplace details or disabled packages.
  // Recheck live markers and file fingerprints before reusing any projection.
  function runtime(enabled = enabledRevisions()) {
    const {active:activePackages} = capabilities(enabled);
    const pins = aliases(), key = JSON.stringify(pins);
    if (lastRuntime?.key === key && sameItems(activePackages,lastRuntime.active))
      return structuredClone(lastRuntime.value);
    // Bind to the verified version in use, never the newer online listing.
    const revisions = Object.fromEntries(activePackages.map(p => [p.id, p.sha256]));
    const registry = createPluginRegistry(activePackages,pins);
    const styles = activePackages.filter(p => p.assets?.web.includes('ui.css') ||
      ((p.client || p.panels || p.kind === 'workspace') && Object.hasOwn(state(p)?.files ?? {}, 'ui.css'))).map(p => p.id);
    const desktop = [];
    for (const p of activePackages) {
      for (const group of ['tools', 'workspaces']) {
        const slots = p.contributes[group] ?? [];
        for (const id of slots) {
          const key = entryKey(p,group,id);
          const registration = registry.entries?.[key];
          if (registration?.provider !== p.id) continue;
          const entry = p.desktop?.find(e => e.group === group && e.id === id);
          desktop.push({ ...entry, group, id:registration.route, key, provider: p.id, declared: !!entry,
            owner:p.publisher + '/' + p.logicalId,
            name: entry?.name || (slots.length === 1 ? p.name : p.name + ' · ' + id),
            description: entry?.description || p.description });
        }
      }
    }
    const resources = activePackages.filter(p => p.service?.resources)
      .flatMap(p => p.contributes.workspaces.map(id=>registry.entries[entryKey(p,'workspaces',id)].route));
    const collaboration = activePackages.filter(p => p.collaboration).map(p => p.id);
    const extensions = activePackages.filter(p=>['theme','ui'].includes(p.kind))
      .flatMap(p=>{
        const items=appearance(path.join(directory,p.id,p.sha256),p);
        if(p.kind!=='theme')return items.map(e=>({...e,key:entryKey(p,'ui',e.id),packageName:p.name}));
        const record=state(p);
        return items.map(e=>({...e,key:entryKey(p,'themes',e.id),localId:e.id,id:registry.entries[entryKey(p,'themes',e.id)].route,revision:p.sha256,sharedWith:e.surfaces.filter(surface=>
          surface!=='desktop' && record?.sha256===p.sha256 && Array.isArray(record.themeAccess?.[e.id]) && record.themeAccess[e.id].includes(surface))}));
      });
    const value = { revisions, styles, registry, desktop, ...(extensions.length && {extensions}), resources, collaboration, clients: activePackages.filter(p => p.client).map(p => p.id) };
    lastRuntime = {key,active:activePackages,value};
    return structuredClone(value);
  }
  // A second CLI process commits activation by replacing a marker under this
  // directory. The first request can arrive before fs.watch delivers the event.
  function activationStamp() {
    const stat = lstatSync(directory, { bigint: true, throwIfNoEntry: false });
    return stat ? [stat.dev, stat.ino, stat.ctimeNs, stat.mtimeNs].join('/') : '';
  }
  function list() { return snapshot().plugins; }
  // README.txt describes saved configuration, including disabled packages.
  // Use only the signed declaration matching the local marker, never a newer
  // catalog entry. This projection cannot identify a runnable installation.
  async function recordedConfigGuides() {
    const rows = [];
    await visitMarkers((id, data) => {
      if (!data?.proof || !data.files?.['plugin.json']) return;
      const guide = signedEntry({ id }, data)?.configGuide;
      if (guide?.length) rows.push({ id, installedGuide: structuredClone(guide) });
    });
    return rows.sort((a, b) => a.id.localeCompare(b.id));
  }
  function installedRevision(id) {
    const base = byId(id);
    if (!base) return;
    const data = state(base);
    return data?.status === 'enabled' ? usable(signedEntry(base, data), data.files) : undefined;
  }
  function enabledRevisions(dependencyOf) {
    const enabled = [];
    for (const id of localMarkers()) {
      const plugin = { id };
      const data = state(plugin);
      if (data?.status !== 'enabled') continue;
      const candidate = signedEntry(plugin, data);
      if (dependencyOf && dependencyOf !== plugin.id && !candidate?.provides?.length) continue;
      const entry = usable(candidate, data.files);
      if (entry) enabled.push(entry);
    }
    return enabled;
  }
  let dependencies;
  function current(id) {
    const entry = installedRevision(id);
    if (!entry?.requires?.length && !entry?.provides?.length) return entry;
    // Only providers can affect this package's resolution. Still inspect all
    // live markers to catch new offers and conflicts before each operation.
    const enabled = enabledRevisions(id);
    if (!dependencies || !sameItems(enabled,dependencies.enabled))
      dependencies = {enabled, ...resolveCapabilities(enabled)};
    return dependencies.active.find(p=>p.id===id);
  }
  function checkDependencies(id, candidate) {
    if (!candidate?.requires?.length && !candidate?.provides?.length && !installedRevision(id)?.provides?.length) return;
    const live = enabledRevisions();
    const before = resolveCapabilities(live);
    const pending = live.filter(p=>p.id!==id);
    if (candidate) pending.push(candidate);
    const {blocked} = resolveCapabilities(pending);
    for (const [affected,reason] of blocked)
      if (affected===id || !before.blocked.has(affected)) throw Error(reason);
  }
  function has(id) { return !!current(id); }
  function file(id, name) {
    return checkedFile(id, name, current(id));
  }
  function checkedFile(id, name, plugin) {
    if (!plugin) throw new Error('请先安装并启用「' + baseEntry(id).name + '」。');
    if (!safeMember(name)) throw new Error('插件文件名无效。');
    return path.join(directory, id, plugin.sha256, name);
  }
  let pendingRefresh;
  function checkSequence(next,prior) {
    if (prior && (prior.sequence > next.sequence ||
        (prior.sequence === next.sequence && prior.signature !== next.signature)))
      throw Error('发现过期或版本冲突的插件清单。');
  }
  async function refresh() {
    const prior = readCache(), previous = prior?.source;
    const bytes = await fetchBytes(fetchPackage,catalogUrl,limits.head,15000);
    const head = verifyHead(JSON.parse(bytes.toString('utf8')),publicKey);
    checkSequence(head,localFile(headPath));
    checkSequence(head,previous?.head ?? savedSnapshot(cachePath)?.source.head);
    const unchanged = previous?.head.signature === head.signature;
    const inventory = unchanged ? prior : await fetchCatalogInventory(head,publicKey,ref=>{
      const known = previous?.objects[ref.sha256];
      return known ? Buffer.from(JSON.stringify(known)) : fetchBytes(fetchPackage,objectUrl(ref),ref.size,30000);
    });
    const next = inventory.source;
    await locked('catalog',async()=>{
      const current = readCache();
      checkSequence(head,current?.source.head);
      checkSequence(head,localFile(headPath));
      const disk = savedSnapshot(cachePath);
      checkSequence(head,disk?.source.head);
      if (current?.source.head.signature===head.signature) {
        if (disk?.source.head.signature!==head.signature) await move(pendingPath,cachePath);
        return;
      }
      const byId = new Map(inventory.plugins.map(p=>[p.id,p]));
      const before = [...allEntries(), ...(current?.plugins ?? [])];
      for (const id of localMarkers()) {
        const item = signedEntry({id},state({id}));
        if (item) before.push(item);
      }
      for (const old of before) {
        const plugin = byId.get(old.id);
        if (!plugin) continue;
        const order = compareVersion(plugin.version,old.version);
        if (order < 0 || (order===0 && plugin.sha256!==old.sha256) ||
            old.publisher !== plugin.publisher || old.logicalId !== plugin.logicalId)
          throw Error('发现过期或版本冲突的插件清单。');
      }
      const bytes = Buffer.from(JSON.stringify(next));
      await atomicFile(pendingPath,bytes);
      if (!readFileSync(pendingPath).equals(bytes)) throw Error('暂存的插件目录已变化，请重试。');
      await checkReappearances(current,byId,head.sequence);
      await atomicFile(headPath,JSON.stringify(head));
      await move(pendingPath,cachePath);
      localCatalog.delete(pendingPath);
      const info = lstatSync(cachePath,{bigint:true,throwIfNoEntry:false});
      if (info?.isFile() && info.size===BigInt(bytes.length) && readFileSync(cachePath).equals(bytes))
        localCatalog.set(cachePath,{key:fileIdentity(info),value:freezeCatalog(inventory)});
    });
    if (!unchanged) notify();
    return next;
  }
  async function refreshCatalog() {
    try {
      pendingRefresh ??= refresh().finally(()=>{pendingRefresh=undefined;});
      return await pendingRefresh;
    } catch (error) { throw new Error('检查插件更新失败，已保留原有版本。' + error.message); }
  }
  async function check(options) {
    await refreshCatalog();
    return snapshot(options).plugins;
  }
  async function downloadAll(destination, progress = () => {}) {
    if (typeof destination !== 'string' || !path.isAbsolute(destination)) throw new Error('请选择插件库保存位置。');
    return downloadPluginLibrary(destination, await refreshCatalog(), fetchPackage, progress, publicKey, allEntries());
  }
  const notify = () => {
    clearTimeout(refreshTimer);
    for (const listener of listeners) listener();
  };
  function onChange(listener) {
    listeners.add(listener);
    // Command-line management can run alongside the standalone host.
    if (!watcher) void mkdir(directory, { recursive: true }).then(() => {
      if (watcher || !listeners.size) return;
      watcher = watch(directory, { persistent: false, recursive: true }, (_event, name) => {
        const record = name && /^[^\\/]+\.json$/.test(name);
        // A file can also disappear without a CLI change to its marker. Ignore
        // temporary extraction folders, leases and lock files.
        if (!record && name && !/^[a-z0-9-]+(?:[\\/][a-f0-9]{64}(?:[\\/]|$)|$)/.test(name)) return;
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(notify, record ? 20 : 100).unref();
      });
      watcher.on('error', () => { watcher?.close(); watcher = undefined; });
    }).catch(() => {});
    return () => { listeners.delete(listener); if (!listeners.size) { clearTimeout(refreshTimer); watcher?.close(); watcher = undefined; } };
  }
  async function locked(id, fn) {
    const control = path.join(directory, id);
    const existing = lstatSync(control, { throwIfNoEntry: false });
    if (existing && !existing.isDirectory()) throw new Error('插件目录无效。');
    let release;
    for (let n = 0; !release; n++) {
      try { release = await acquireProjectLock(control); }
      catch (error) {
        // Windows can report EPERM during the brief delete-pending window
        // between removing a released lock and the next exclusive create.
        const pendingDelete = process.platform === 'win32' && error.code === 'EPERM' &&
          error.syscall === 'open' && error.path === path.join(control, '.lock');
        if (n >= 100 || !pendingDelete && !/锁|另一实例/.test(error.message)) throw error;
        await delay(30);
      }
    }
    try { return await fn(control); } finally { await release(); }
  }
  async function withPlugin(id, fn, backgroundRevision) {
    // A queued auto-start belongs to one activation. Recheck inside the same
    // lock used for disable, rollback and uninstall before creating a lease.
    if (backgroundRevision !== undefined) {
      if (!backgroundRevision || current(id)?.sha256 !== backgroundRevision) return;
    } else baseEntry(id);
    const lease = await locked(id, async control => {
      const active = current(id);
      if (backgroundRevision !== undefined && active?.sha256 !== backgroundRevision) return;
      if (!active) throw new Error('请先启用「' + baseEntry(id).name + '」。');
      const name = path.join(control, 'use-' + process.pid + '-' + randomUUID());
      await writeFile(name, '', { flag: 'wx' });
      return name;
    });
    if (!lease) return;
    try { return await fn(); } finally { await unlink(lease); }
  }
  async function ensureIdle(control) {
    for (const name of await readdir(control)) {
      const pin = /^use-(\d+)-[a-f0-9-]+$/.exec(name);
      if (!pin) continue;
      try { process.kill(Number(pin[1]), 0); }
      catch (error) {
        if (error.code === 'ESRCH') { await rm(path.join(control, name), { force: true }); continue; }
      }
      // A different process can see the HTTP response just before the
      // request's finally block unlinks its lease. Never remove a live pin.
      const lease = path.join(control,name);
      for (let retry = 0; retry < 6 && existsSync(lease); retry++) await delay(25);
      if (existsSync(lease)) throw new Error('插件正在处理任务，完成后可重试。');
    }
  }
  // Different packages can compete for one desktop slot. Serialize registration
  // across processes while retaining the package lock for in-flight leases.
  function register(plugin, fn) {
    return locked('.registrations', async () => {
      await groupCommit.recover();
      return locked(plugin.id, fn);
    });
  }
  function checkSlots(plugin, replacements=[plugin]) {
    // Include temporarily hidden entries. The trial snapshot also checks
    // exclusive operations and grants before any marker is replaced.
    const ids=new Set(replacements.map(p=>p.id));
    const others=enabledRevisions().filter(p=>!ids.has(p.id));
    const proposed=createPluginRegistry([...others,...replacements]);
    for (const adapter of [adapterTypes.search,adapterTypes.nodeRuntime]) {
      if (proposed.ambiguous?.includes('features/'+adapter)) throw Error('独占能力入口冲突：'+adapter);
    }
  }
  function linkedItem(item, current) {
    const {id,name,version,sha256,permissions}=item;
    return {id,name,version,sha256,permissions,installedVersion:current.version,
      preference:'enabled',recordedSha256:current.sha256,skipVersion:state(current)?.skipVersion};
  }
  function describeGroups(rows, live=enabledRevisions(), field='linkedUpdates') {
    if (rows.length<2) return;
    const groups=planChanges(live,rows.map(r=>r.plugin),field==='linkedRollbacks');
    const current=new Map(live.map(p=>[p.id,p]));
    const links=new Map();
    // A mounted managed snapshot can be newer than the online cache.
    const listings=new Map(rows.map(({plugin,display})=>[plugin.id,display.listing]));
    for (const {plugin,display} of rows) {
      const group=groups.get(plugin.id);
      if (!group) continue;
      if (!links.has(group)) links.set(group,group.map(item=>({...linkedItem(item,current.get(item.id)),listing:listings.get(item.id)})));
      // Structured clone preserves shared references, including over desktop IPC.
      const members=links.get(group);
      display[field]=members.length>64 ? members : members.filter(item=>item.id!==plugin.id);
    }
  }
  function onlineSource() {
    const cache=readCache();
    if (!cache) return;
    return {
      plugins:cache.plugins.filter(supportedRecord),
      async load(plugin) {
        const file=devPackages && path.join(devPackages,plugin.filename);
        const bytes=file && existsSync(file) ? await readLocal(file) :
          await fetchBytes(fetchPackage,plugin.url,plugin.size,180000);
        return {plugin,bytes,proof:receiptFor(cache,plugin)};
      },
      check() {
        if (readCache()?.source.head.signature!==cache.source.head.signature)
          throw Error('在线库已变化，请重新检查更新。');
      },
    };
  }
  const groupChanged='关联插件或权限已变化，请重新选择并确认。';
  // Only a jointly required change may bring in a second package. Never
  // install an absent dependency or turn a disabled provider back on.
  async function switchGroup(primary,expected,source) {
    const reverting=!source, field=reverting ? 'linkedRollbacks' : 'linkedUpdates';
    const live=enabledRevisions();
    const current=new Map(live.map(p=>[p.id,p]));
    const candidates=reverting ? live.map(p=>installation(p).rollback).filter(Boolean) : source.plugins;
    const group=planChanges(live,candidates,reverting).get(primary.id);
    if (!group) {
      if (expected?.[field]?.length) throw Error(groupChanged);
      return;
    }
    const selected=group.find(item=>item.id===primary.id);
    if (reverting ? expected && expected.rollbackVersion!==selected.version : selected.sha256!==primary.sha256)
      throw Error(groupChanged);
    if (expected) {
      const confirmed=new Map(expected[field]?.map(item=>[item.id,item]));
      confirmed.delete(primary.id);
      if (confirmed.size!==group.length-1) throw Error(groupChanged);
      for (const p of group) if (p.id!==primary.id) {
        const item=linkedItem(p,current.get(p.id)), peer=confirmed.get(p.id);
        if (!peer || ['version','sha256','installedVersion','recordedSha256','preference','skipVersion']
          .some(k=>item[k]!==peer[k]) || !isDeepStrictEqual(peer.permissions,item.permissions)) throw Error(groupChanged);
      }
    }
    const next=new Map(), staged=[], retired=[];
    // Download one member at a time outside the registration lock. The old
    // records remain authoritative until all payloads have passed validation.
    const cleanup=file=>rm(file,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
    let committed=false;
    async function publish() {
      const enabled=enabledRevisions(), ids=new Set(group.map(p=>p.id));
      const before=resolveCapabilities(enabled);
      const {blocked}=resolveCapabilities([...enabled.filter(p=>!ids.has(p.id)),...group]);
      for (const [id,reason] of blocked) if (ids.has(id) || !before.blocked.has(id)) throw Error(reason);
      checkSlots(primary,group);
      for (const p of group) {
        const previous=state(p,true);
        const {installed,metadata,rollback}=installation(p,previous);
        if (metadata.status!=='enabled' || installed.sha256!==current.get(p.id).sha256 ||
            (reverting && rollback?.sha256!==p.sha256)) throw Error(groupChanged);
        if (p.id===primary.id && expected) assertInstallation(expected,metadata);
        await ensureIdle(path.join(directory,p.id));
        if (p.service?.consent && !installed.service?.consent)
          throw Error('关联插件需要新的后台服务授权，请先停用并分别更新，再确认启用。');
        if (reverting) {
          next.set(p.id,{...previous.rollback,status:'enabled',skipVersion:installed.version});
          retired.push(path.join(directory,p.id,previous.sha256));
        } else {
          next.get(p.id).rollback={sha256:previous.sha256,proof:previous.proof,files:previous.files};
          if (previous.rollback && signedEntry(p,previous.rollback) &&
              ![p.sha256,previous.sha256].includes(previous.rollback.sha256))
            retired.push(path.join(directory,p.id,previous.rollback.sha256));
        }
      }
      for (const row of staged) {
        if (existsSync(row.dest)) {
          await move(row.dest,row.backup);
          row.saved=true;
        }
        await move(row.temp,row.dest);
        row.moved=true;
      }
      await pinAliases(...group);
      await source?.check();
      for (const p of group) {
        if (!usable(p,next.get(p.id).files) || installedRevision(p.id)?.sha256!==current.get(p.id).sha256)
          throw Error(groupChanged);
      }
      await groupCommit.commit(next);
      committed=true;
    }
    async function lockAt(i) {
      if (i<group.length) return locked(group[i].id,()=>lockAt(i+1));
      try { await publish(); }
      catch (error) {
        for (const row of staged.toReversed()) {
          if (row.moved) await move(row.dest,row.temp);
          if (row.saved) await move(row.backup,row.dest);
        }
        throw error;
      }
      for (const dir of retired) await cleanup(dir);
    }
    try {
      if (!reverting) for (const p of group) {
        const {bytes,plugin,proof}=await source.load(p);
        if (!isDeepStrictEqual(plugin,p)) throw Error(groupChanged);
        const receipt=verifyPackage(bytes,p,proof);
        const control=path.join(directory,p.id);
        if (!lstatSync(control).isDirectory()) throw Error('插件目录无效。');
        const temp=await mkdtemp(path.join(control,'.install-'));
        staged.push({temp,dest:path.join(control,p.sha256),backup:path.join(control,'.previous-'+randomUUID())});
        next.set(p.id,{sha256:p.sha256,proof:receipt,files:await unpack(bytes,temp,p),status:'enabled'});
      }
      await locked('.registrations',async()=>{
        await groupCommit.recover();
        await lockAt(0);
      });
    } finally {
      for (const row of staged) {
        await cleanup(row.temp);
        if (committed && row.saved) await cleanup(row.backup);
      }
    }
    notify();
    return primary.id;
  }
  function verifyPackage(bytes,plugin,proof) {
    proof ??= receiptFor(readBaseline(),plugin);
    if (proof?.receipts) proof = receiptFor(proof,plugin);
    if (proof?.type !== 'receipt' || plugin.format !== 2) throw Error('插件安装凭证无效。');
    const verified = verifiedEntry(proof,plugin.id,plugin.sha256);
    if (!supportedPlugin(verified) || !isDeepStrictEqual(plugin,verified)) throw Error('插件版本与签名清单不匹配。');
    if (bytes.length !== plugin.size || digestOf(bytes) !== plugin.sha256)
      throw new Error('插件校验失败，请重新下载与当前 DevKit 版本匹配的官方插件包。');
    return proof;
  }
  async function activate(bytes, plugin, proof, updating = false, source = 'online', expected, relatedSource, checkSource) {
    proof=verifyPackage(bytes,plugin,proof);
    const current=installedRevision(plugin.id);
    if (current && current.sha256!==plugin.sha256 && [current,plugin].some(p=>p.requires?.length || p.provides?.length)) {
      const provider=relatedSource ? await relatedSource() : source!=='import' && onlineSource();
      if (provider) {
        const result=await switchGroup(plugin,expected,{...provider,
          load:item=>item.id===plugin.id ? {bytes,plugin,proof} : provider.load(item)});
        if (result) return result;
      }
    }
    if (expected?.linkedUpdates?.length) throw Error(groupChanged);
    return register(plugin, async control => {
      checkSlots(plugin);
      const previous = state(plugin, true), dest = path.join(control, plugin.sha256);
      const { marked, installed, metadata } = installation(discovered().get(plugin.id) || plugin, previous);
      assertSelection(expected, plugin, metadata);
      const checkOnline = () => {
        checkSource?.();
        if (source==='import' && listing(plugin)==='withdrawn' && expected?.listing!=='withdrawn')
          throw Error('该插件已下架，请重新查看来源并确认导入。');
        if (source === 'online' && !readCache()?.plugins.some(p => p.id === plugin.id &&
            p.version === plugin.version && p.sha256 === plugin.sha256 && supportedPlugin(p)))
          throw new Error('在线库已变化，请重新检查更新。');
      };
      checkOnline();
      if (updating && !previous) throw new Error('插件已卸载。');
      if ((source === 'folder' || source === 'lan') && installed?.sha256 === plugin.sha256 &&
          previous.files && previous.proof) return plugin.id;
      if (marked && (compareVersion(plugin.version, marked.version) < 0 ||
          plugin.version === marked.version && plugin.sha256 !== marked.sha256)) throw new Error('不能覆盖已安装的同版或更新版本。');
      if (marked && (marked.publisher !== plugin.publisher || marked.logicalId !== plugin.logicalId))
        throw new Error('插件身份已变化，不能继承已安装的配置。');
      await ensureIdle(control);
      // Repair, update and reimport never override an explicit disable. CLI installs
      // without a confirmation keep any dormant schedules paused until 'enable'.
      const newService=!!plugin.service?.consent && !installed?.service?.consent;
      const disabled = previous?.status === 'disabled' ||
        (newService && (expected || previous) && expected?.confirmSchedule !== true);
      if (!disabled) checkDependencies(plugin.id,plugin);
      else if (metadata.status==='enabled') checkDependencies(plugin.id);
      const temp = await mkdtemp(path.join(control, '.install-'));
      const backup = path.join(control, '.previous-' + randomUUID());
      let moved = false, replaced = false;
      try {
        const files = await unpack(bytes, temp, plugin);
        checkOnline();
        if (existsSync(dest)) {
          await move(dest, backup);
          moved = true;
        }
        await move(temp, dest);
        replaced = true;
        const record = { sha256: plugin.sha256, proof, files, status: disabled ? 'disabled' : 'enabled' };
        if (previous?.sha256===plugin.sha256 && typeof previous.skipVersion==='string') record.skipVersion=previous.skipVersion;
        if (installed && previous.sha256 !== plugin.sha256)
          record.rollback = {sha256:previous.sha256,proof:previous.proof,files:previous.files};
        if (previous?.rollback && previous.sha256===plugin.sha256 && signedEntry(plugin,previous.rollback)) record.rollback=previous.rollback;
        await pinAliases(plugin);
        await atomicFile(marker(plugin.id), JSON.stringify(record), 0o600, { beforeReplace: checkOnline });
      } catch (error) {
        if (replaced) await move(dest, temp);
        if (moved) await move(backup, dest);
        throw error;
      } finally {
        await rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
      }
      if (moved) await rm(backup, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
      if (previous?.rollback && previous.sha256!==plugin.sha256 && previous.rollback.sha256!==plugin.sha256 &&
          previous.rollback.sha256!==previous.sha256 && recordedEntry(plugin,previous.rollback))
        await rm(path.join(control,previous.rollback.sha256),{recursive:true,force:true,maxRetries:3}).catch(()=>{});
      if (!installed && recordedEntry({id:plugin.id},previous) && previous.sha256 !== plugin.sha256) await rm(path.join(control, previous.sha256), { recursive: true, force: true }).catch(() => {});
      notify();
      return plugin.id;
    });
  }
  async function readLocal(filename) {
    const info = await stat(filename);
    if (!info.isFile() || info.size > archiveLimit) throw new Error('选择的文件超过插件大小上限或不是普通文件。');
    return readFile(filename);
  }
  async function inspectFile(filename) {
    if (path.extname(filename).toLowerCase() !== '.devkit-plugin') throw new Error('请选择 .devkit-plugin 官方插件包。');
    const bytes = await readLocal(filename);
    const digest = digestOf(bytes);
    // Only report requirements from a verified catalog for these exact bytes.
    let incompatible;
    const match = catalog => {
      const candidate = catalog?.plugins.find(item => item.sha256 === digest);
      if (!candidate || supportedPlugin(candidate)) return candidate;
      incompatible = candidate;
    };
    const base = match(readBaseline());
    if (base) return { bytes, plugin: base, proof: readBaseline() };
    const proof = readCache();
    const cached = match(proof);
    if (cached) return { bytes, plugin: cached, proof };
    const sibling = path.join(path.dirname(filename), libraryName);
    if (existsSync(sibling)) {
      if ((await stat(sibling)).size > catalogLimit) throw new Error('官方插件清单过大。');
      const offline = catalogInventory(JSON.parse(await readFile(sibling, 'utf8')), publicKey);
      const found = match(offline);
      if (found) return { bytes, plugin: found, proof: offline };
    }
    if (incompatible) {
      const { id, apiVersion } = incompatible;
      throw new Error(`插件兼容性校验失败。${id} 需要插件接口 v${apiVersion}。请更新 DevKit 或选择与当前平台和接口兼容的插件包。`);
    }
    if (needsSync) throw new Error('插件校验失败。本机插件目录需要重新同步。请检查更新，或提供匹配的离线签名清单。');
    throw new Error('插件校验失败。离线更新请将匹配的 plugin-catalog-v3.json 和插件包放在同一目录。');
  }
  async function previewImport(filename) {
    const { plugin } = await inspectFile(filename);
    const { metadata } = installation(discovered().get(plugin.id) || plugin);
    return structuredClone({ ...plugin, ...metadata, listing:listing(plugin) });
  }
  async function importFile(filename, expected) {
    const { bytes, plugin, proof } = await inspectFile(filename);
    return activate(bytes, plugin, proof, false, 'import', expected);
  }
  async function install(id, updating = false, onlineOnly = false, expected) {
    const { latest: plugin, proof, metadata, installed } = resolve(baseEntry(id));
    assertSelection(expected, plugin, metadata);
    if (onlineOnly && !readCache()?.plugins.some(p => p.id === id && p.sha256 === plugin.sha256 && supportedPlugin(p)))
      throw new Error('在线库已变化，请重新检查更新。');
    if (updating && metadata.status === 'available') throw new Error('插件尚未安装。');
    if (updating && plugin.sha256 === installed?.sha256) return id;
    if (devPackages) {
      const local = path.join(devPackages, plugin.filename);
      if (existsSync(local)) return activate(await readLocal(local), plugin, proof, updating, onlineOnly ? 'online' : 'direct', expected);
    }
    let bytes;
    try { bytes = await fetchBytes(fetchPackage, plugin.url, plugin.size, 180000); }
    catch (error) { throw new Error('下载「' + plugin.name + '」失败，请重试或离线导入。' + error.message); }
    return activate(bytes, plugin, proof, updating, onlineOnly ? 'online' : 'direct', expected);
  }
  async function shareTheme({id,revision,entry,surfaces}={}) {
    const base=baseEntry(id);
    return register(base,async()=>{
      const record=state(base,true), installed=current(id);
      const theme=installed?.kind==='theme' && installed.contributes.themes.find(e=>e.id===entry);
      if(!theme || !record || record.sha256!==revision || installed.sha256!==revision)
        throw Error('主题已变更，请刷新后重试。');
      if(!Array.isArray(surfaces) || surfaces.length>2 ||
          surfaces.some(s=>!['portal','transfer'].includes(s)||!theme.surfaces.includes(s)))
        throw Error('主题不支持此页面。');
      const themeAccess={...record.themeAccess,[entry]:[...new Set(surfaces)]};
      await atomicFile(marker(id),JSON.stringify({...record,themeAccess}));
      notify();
    });
  }
  async function change(id, action, expected) {
    // Unavailable installations can be removed, but may never serve as
    // candidates for activation or as a source of package paths.
    const plugin = action === 'uninstall' && localMarkers().includes(id) ? { id } : baseEntry(id);
    if (!['enable', 'disable', 'uninstall', 'rollback'].includes(action)) throw new Error('未知插件操作。');
    if (action==='rollback') {
      const result=await switchGroup(plugin,expected);
      if (result) return result;
    }
    return register(plugin, async control => {
      const previous = state(plugin, true);
      if (!previous) throw new Error('插件尚未安装。');
      const base = action === 'uninstall' ? discovered().get(id) || plugin : plugin;
      if (expected) assertInstallation(expected, installation(base, previous).metadata);
      await ensureIdle(control);
      if (action === 'disable' || action === 'uninstall') checkDependencies(id);
      if (action === 'rollback') {
        const target = previous.rollback;
        const candidate = target && usable(signedEntry(plugin,target),target.files);
        const installed = signedEntry(plugin,previous);
        if (!candidate || !installed ||
            candidate.logicalId !== installed.logicalId || candidate.publisher !== installed.publisher ||
            compareVersion(candidate.version, installed.version)>=0 ||
            (expected && expected.rollbackVersion!==candidate.version)) throw Error('没有可验证的回退版本。');
        checkSlots(candidate);
        const status=candidate.service?.consent && !installed.service?.consent ? 'disabled' : previous.status;
        checkDependencies(id,status==='enabled' ? candidate : undefined);
        await atomicFile(marker(id),JSON.stringify({sha256:candidate.sha256,proof:target.proof,files:target.files,status,skipVersion:installed.version}));
        await rm(path.join(control,previous.sha256),{recursive:true,force:true,maxRetries:3}).catch(()=>{});
      } else if (action === 'uninstall') {
        await unlink(marker(id));
        if (recordedEntry({id},previous) && recordedEntry({id},previous.rollback)) await rm(path.join(control,previous.rollback.sha256),{recursive:true,force:true,maxRetries:3});
        if (recordedEntry({id}, previous)) await rm(path.join(control, previous.sha256), { recursive: true, force: true });
      } else {
        const active = usable(signedEntry(plugin, previous), previous.files);
        if (!active) throw new Error('请安装与当前 DevKit 匹配的插件版本。');
        if (action === 'enable') {
          if (active.service?.consent && expected && expected.confirmSchedule!==true)
            throw Error('请先确认本机已安装版本的后台任务影响。');
          checkSlots(active);
          checkDependencies(id,active);
        }
        await atomicFile(marker(id), JSON.stringify({ ...previous, status: action === 'enable' ? 'enabled' : 'disabled' }));
      }
      notify();
      return id;
    });
  }
  function searchProvider() {
    for (const p of discovered().values()) {
      if (p.capability !== adapterTypes.search) continue;
      const plugin = current(p.id);
      if (plugin) return plugin;
    }
  }
  // Only trusted transports construct context. Caller data cannot supply an actor or grants.
  async function invoke(id, actionId, input, context, execute) {
    return withPlugin(id, async () => {
      const item = current(id);
      const action = item?.actions?.find(a=>a.id === actionId);
      const principal = context.session()?.principal;
      const audit = outcome => context.audit({id,actionId,principal,outcome});
      function authorize() {
        const session = context.session();
        if (!principal || !action || session?.principal !== principal || !action.surfaces.includes(context.surface) ||
            current(id)?.sha256 !== item.sha256 || !session.allows(item.publisher,item.logicalId,action.entry,action.permission))
          throw Object.assign(Error('此操作未获授权。'),{status:403});
      }
      try {
        authorize();
        if (Buffer.byteLength(JSON.stringify(input)) > action.maxBytes) throw Object.assign(Error('输入超出大小限制。'),{status:413});
        const result = await execute({principal,action,input,authorize});
        authorize();
        audit('success');
        return result;
      } catch (error) { audit('denied-or-failed'); throw error; }
    });
  }
  function serviceAction(id, revision, entry, action) {
    const pkg = current(id);
    if (!pkg?.service || pkg.sha256 !== revision || typeof action !== 'string') return;
    const [group, local] = entry.split('/');
    if (!['workspaces','protocols'].includes(group) || !pkg.contributes[group]?.includes(local)) return;
    const rules = policy(path.join(directory, id, revision), pkg, state(pkg).files);
    return rules.get(entry + '/' + action);
  }
  function publicFile(id, name) {
    const active = current(id);
    if (name === 'ui.css' && active?.client) return checkedFile(id, name, active);
    if (name === 'client.js' && active?.client) return checkedFile(id, name, active);
    if (name === 'ui.js' || name === 'ui.css') {
      if ((active?.panels || active?.kind === 'workspace') && (name === 'ui.js' || Object.hasOwn(state(active)?.files ?? {}, name)))
        return checkedFile(id, name, active);
    }
    if (name === 'tool.js' && active?.capability === adapterTypes.worker) return checkedFile(id, name, active);
    if (!active?.assets?.web.includes(name)) throw new Error('未知插件资源。');
    return checkedFile(id, name, active);
  }
  const offline = createOfflineSource({ directory, readBaseline, readCache, publicKey, list, activate, describeGroups, listing });
  const entryOwner = (group, local) => aliases()[group + '/' + local];
  return { directory, warm, activationStamp, entryOwner, serviceAction, shareTheme, invoke, searchProvider:()=>structuredClone(searchProvider()), list, recordedConfigGuides, snapshot, runtime:()=>runtime(), current:id=>structuredClone(current(id)), check, downloadAll, has, file, publicFile, withPlugin, install, previewImport, importFile, change, onChange, ...offline };
}

export let officialPlugins;
export function configureOfficialPlugins(directory, options = {}) {
  officialPlugins = createOfficialPluginStore({ directory,
    devPackages: process.env.DEVKIT_DEV_PLUGIN_DIR, ...options });
  return officialPlugins;
}
