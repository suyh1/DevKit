import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, rename, rmdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { atomicFile } from './atomic-file.mjs';
import { acquireProjectLock } from './project-lock.mjs';
import { catalogLimit, catalogInventory, compareVersion, fetchBytes, orderCatalog, receiptFor } from './plugin-catalog.mjs';
import { libraryGroups, libraryInUse, libraryPath, managedLibraryMarker, readManagedLibrary, readSourceFile, stagingName } from './offline-plugins.mjs';
import { libraryName, limits } from '../shared/plugin-catalog-v3.mjs';

async function checkFolder(folder) {
  if (!(await lstat(folder)).isDirectory() || await realpath(folder) !== folder)
    throw new Error('下载目录已移动或包含链接，请重新选择文件夹。');
}

async function subfolder(parent, name) {
  await checkFolder(parent);
  const folder = path.join(parent, name);
  try { await mkdir(folder); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  await checkFolder(folder);
  return folder;
}

async function regularFile(file) {
  try {
    const info = await lstat(file);
    if (!info.isFile()) throw new Error('目标位置有同名文件夹或链接，请更换下载位置。');
    return info;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

const valid = (bytes, item) => bytes.length === item.size &&
  createHash('sha256').update(bytes).digest('hex') === item.sha256;

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function verifiedCatalog(bytes, publicKey) {
  try {
    const source = JSON.parse(bytes);
    return catalogInventory(source, publicKey);
  } catch { return null; }
}

const encode = receipts => Buffer.from(JSON.stringify({ schema: 3, type: 'library', receipts }));
const packageFile = (folder, item) => path.join(folder, libraryPath(item));
async function matches(file, item) {
  return (await regularFile(file))?.size === item.size && valid(await readSourceFile(file, item.size), item);
}

async function currentLibrary(folder, target, publicKey) {
  const managed = await readManagedLibrary(folder, publicKey);
  if (managed) {
    const previous = managed.state.snapshot.head, next = target.source.head;
    if (previous.sequence > next.sequence || previous.sequence === next.sequence && previous.signature !== next.signature)
      throw new Error('下载目录已有更新或冲突的签名目录，请检查更新后重试。');
    return managed;
  }
  const manifest = path.join(folder, libraryName);
  const bytes = await regularFile(manifest) && await readSourceFile(manifest, catalogLimit);
  const active = bytes && catalogInventory(JSON.parse(bytes), publicKey, { complete: true });
  if (active && active.source.type !== 'library') throw new Error('目标位置已有其他插件清单，请更换下载位置。');
  return { state: { digest: bytes ? digest(bytes) : null, snapshot: target.source }, active };
}

function checkVersions(before, next) {
  for (const old of before) {
    const item = next.get(old.id);
    if (item && compareVersion(item.version, old.version) < 0)
      throw new Error('下载目录中已有更新版本的插件清单，请检查更新后重试。');
    if (item?.filename === old.filename && item.sha256 !== old.sha256)
      throw new Error('离线库含有同版不同内容的插件包，请选择其他下载位置。');
    if (item && (item.publisher !== old.publisher || item.logicalId !== old.logicalId))
      throw new Error('离线库中的插件身份发生变化，请选择其他下载位置。');
  }
}

async function saveHistory(folder, previous, inventory) {
  if (!previous) return;
  const active = new Set(inventory.map(item => item.sha256));
  const retired = new Set(previous.plugins.filter(item => !active.has(item.sha256)).map(item => receiptFor(previous, item)));
  if (!retired.size) return;
  const history = await subfolder(folder, '.catalogs');
  const bytes = encode([...retired]);
  const hash = digest(bytes);
  const snapshot = await subfolder(history, hash);
  const saved = path.join(snapshot, libraryName);
  if (await regularFile(saved)) {
    if (!(await readSourceFile(saved,catalogLimit)).equals(bytes))
      throw new Error('旧版插件清单已被修改，已保留原文件。请选择其他下载位置。');
    return; // A matching pre-existing copy need not belong to this run.
  }
  await atomicFile(saved, bytes, 0o600, { beforeReplace: () => checkFolder(snapshot) });
  return hash;
}

async function writeMarker(folder, current, pending) {
  const marker = path.join(folder, managedLibraryMarker);
  await regularFile(marker);
  const data = JSON.stringify({ schema: 3, type: 'managed-library', current, pending });
  await atomicFile(marker, data, 0o600, { beforeReplace: () => checkFolder(folder) });
}

async function commit(folder, previous, target, chosen, publicKey, cleanup) {
  // Keep the same category order as the host even when a retry retains
  // successful groups from a partial download. Dependencies still come first.
  const items = [...chosen.keys()].sort((a,b)=>target.rank.get(a.id)-target.rank.get(b.id));
  orderCatalog(items);
  const bytes = items.length ? encode([...new Set(items.map(item => chosen.get(item)))]) : null;
  if (bytes && bytes.length > catalogLimit) throw new Error('离线插件清单过大。');
  if (bytes) catalogInventory(JSON.parse(bytes), publicKey, { complete: true });
  const current = previous.state;
  const next = { digest: bytes && digest(bytes), snapshot: target.source, cleanup };
  const changed = next.digest !== current.digest;
  if (changed) {
    const hash = await saveHistory(folder, previous.active, items);
    if (hash) {
      cleanup.previous = hash;
      cleanup.jobs.unshift({hash});
      // Even a lease held across thousands of upgrades cannot grow the
      // marker indefinitely. Losing a hint leaves the files untouched.
      cleanup.jobs.length = Math.min(cleanup.jobs.length, limits.objects);
    }
    await writeMarker(folder, current, next);
    const manifest = path.join(folder, libraryName);
    const saved = await regularFile(manifest) && await readSourceFile(manifest, catalogLimit);
    if ((saved ? digest(saved) : null) !== current.digest) throw new Error('离线插件库已变化，请重新同步。');
    if (bytes) await atomicFile(manifest, bytes, 0o600, { beforeReplace: () => checkFolder(folder) });
    else if (saved) await unlink(manifest);
  }
  // After the rename, the pending branch already represents the complete
  // current state. Compact it with the cleanup results in one final write.
  return { changed, next };
}

// Cleanup hints are local bookkeeping, never a signature or a grant to delete
// arbitrary paths. A library from before the hints were introduced simply
// starts tracking newly displaced receipts. Unknown history is left alone.
const isDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const historyBudget = 8;
function cleanupHints(state) {
  const data = state?.cleanup;
  const previous = isDigest(data?.previous) ? data.previous : null;
  const staged = new Set(Array.isArray(data?.staged) ? data.staged.slice(0,limits.count).filter(isDigest) : []);
  const jobs = [];
  if (Array.isArray(data?.jobs)) for (const row of data.jobs.slice(0,limits.objects)) {
    if (isDigest(row?.hash)) jobs.push(row.done === true ? {hash:row.hash,done:true} : {hash:row.hash});
  }
  return { previous, staged, jobs };
}

function replacement(old, next) {
  return next && next.logicalId === old.logicalId && next.publisher === old.publisher &&
    compareVersion(old.version,next.version) < 0 && old.platforms.length === next.platforms.length &&
    next.platforms.every(platform => old.platforms.includes(platform));
}

async function removeVerified(file, size, hash) {
  const directory = path.dirname(file);
  await checkFolder(directory);
  const before = await regularFile(file);
  if (before?.size !== size || before.nlink !== 1 || digest(await readSourceFile(file,size)) !== hash) return false;
  await checkFolder(directory);
  const after = await regularFile(file);
  if (!after || before.dev !== after.dev || before.ino !== after.ino ||
      before.ctimeMs !== after.ctimeMs || before.size !== after.size || after.nlink !== 1) return false;
  await unlink(file);
  return true;
}

async function processHistory(folder, job, current, publicKey, result, keep) {
  const directory = path.join(folder,'.catalogs',job.hash);
  await checkFolder(directory);
  const file = path.join(directory,libraryName);
  const bytes = await readSourceFile(file,catalogLimit);
  if (digest(bytes) !== job.hash) return;
  const old = verifiedCatalog(bytes,publicKey);
  if (old?.source.type !== 'library' || !encode(old.receipts).equals(bytes)) return;
  let disposable = true, retry = false;
  for (const item of old.plugins) {
    const source = packageFile(folder,item);
    try {
      if (!replacement(item,current.get(item.id))) { disposable = false; continue; }
      if (job.done) {
        await checkFolder(path.dirname(source));
        if (await regularFile(source)) disposable = false;
      } else if (await removeVerified(source,item.size,item.sha256)) result.removed++;
      else disposable = false;
    } catch (error) {
      disposable = false;
      if (error.code !== 'ENOENT') {
        retry = true;
        result.cleanupErrors.push({ name:item.name, message:error.message });
      }
    }
  }
  if (retry) return job;
  // Archives with withdrawn, moved, damaged or otherwise unaccounted-for
  // members stay in place and do not have to be revisited on every update.
  if (!disposable) return;
  if (keep) return { hash:job.hash, done:true };
  const entries = await readdir(directory);
  if (entries.length !== 1 || entries[0] !== libraryName) return;
  if (await removeVerified(file,bytes.length,job.hash)) await rmdir(directory);
}

async function reclaimHistory(folder, cleanup, current, publicKey, result) {
  const pending = [], retry = [];
  let budget = historyBudget;
  for (const job of cleanup.jobs) {
    const keep = job.hash === cleanup.previous;
    if (keep && job.done || budget <= 0) { pending.push(job); continue; }
    budget--;
    try {
      const remaining = await processHistory(folder,job,current,publicKey,result,keep);
      if (remaining) retry.push(remaining);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      result.cleanupErrors.push({ name:'旧版清单',message:error.message });
      retry.push(job);
    }
  }
  cleanup.jobs = pending.concat(retry);
}

async function reclaimStaging(staging, previous, staged, protectedHashes, result) {
  if (!previous.target || !staged.size) return;
  // Every hint must also be covered by the preceding signed online snapshot.
  for (const item of previous.target.plugins) {
    if (!staged.has(item.sha256) || protectedHashes.has(item.sha256)) continue;
    const file = path.join(staging,item.sha256+'.part');
    try { await removeVerified(file,item.size,item.sha256); }
    catch (error) {
      if (error.code !== 'ENOENT') result.cleanupErrors.push({name:item.name,message:error.message});
    }
  }
}

// Prepared payloads never have an installable extension. A failed group
// keeps its verified downloads here so a retry only requests missing bytes.
async function prepare(folder, staging, item, fetchPackage) {
  const target = packageFile(folder, item);
  const category = await subfolder(folder, path.dirname(libraryPath(item)));
  if (await matches(target, item)) return { target, category };
  const file = path.join(staging, item.sha256 + '.part');
  const created = !await matches(file, item);
  if (created) {
    if (await regularFile(file)) throw new Error('暂存位置有无法核验的文件，已保留原文件。请移走该文件后重试。');
    const bytes = await fetchBytes(fetchPackage, item.url, item.size, 180000);
    if (!valid(bytes, item)) throw new Error('下载内容与官方清单不符。');
    await checkFolder(staging);
    await atomicFile(file, bytes, 0o600, { beforeReplace: () => checkFolder(staging) });
    if (!await matches(file, item)) throw new Error('暂存插件包校验失败，请重试。');
  }
  return { target, category, file, created };
}

async function selectGroup(folder, group, prepared, previous, target, next, chosen, result) {
  const { before, after, id } = group;
  if (!after.length) return;
  let failed = after.find(item => prepared.get(item).error);
  if (!failed) for (const item of after) {
    const info = prepared.get(item);
    if (!info.file) continue;
    try {
      await checkFolder(info.category);
      await checkFolder(path.dirname(info.file));
      await regularFile(info.target);
      await rename(info.file, info.target);
      info.promoted = true;
      if (!await matches(info.target, item)) throw new Error('新版保存后校验失败，已保留旧包。');
    } catch (error) {
      info.error = error;
      failed = item;
      break;
    }
  }
  if (!failed) {
    const existing = new Set(before.map(item => item.sha256));
    if (after.some(item => prepared.get(item).file || !existing.has(item.sha256))) result.groups.updated++;
    for (const item of after) {
      chosen.set(item, receiptFor(target, item));
      if (prepared.get(item).file) result.downloaded++;
      else result.skipped++;
    }
    return;
  }
  result.groups.failed++;
  let retained = before.length > 0;
  for (const old of before) {
    if (!next.has(old.id) || !await matches(packageFile(folder, old), old).catch(() => false)) {
      retained = false;
      break;
    }
  }
  if (retained) {
    result.groups.retained++;
    result.retained = (result.retained ?? 0) + before.length;
    for (const old of before) chosen.set(old, receiptFor(previous, old));
  }
  for (const item of after) result.errors.push({ name: item.name, group: id,
    message: prepared.get(item).error?.message ?? '同组插件“' + failed.name + '”未能更新，已暂缓切换。' });
}

async function syncLibrary(folder, target, fetchPackage, progress, publicKey) {
  const previous = await currentLibrary(folder, target, publicKey);
  const before = previous.active?.plugins ?? [];
  const next = new Map(target.plugins.map(item => [item.id, item]));
  checkVersions(before, next);
  if (previous.target) checkVersions(previous.target.plugins, next);
  const groups = libraryGroups(before, target.plugins);
  const total = target.plugins.length;
  const result = { folder, total, downloaded: 0, skipped: 0, removed: 0, errors: [], cleanupErrors: [],
    groups: { updated: 0, retained: 0, failed: 0 } };
  if (!previous.key) await writeMarker(folder, previous.state);
  const staging = await subfolder(folder, stagingName);
  const prepared = new Map(), chosen = new Map();
  let completed = 0;
  const queue = target.plugins.values();
  async function worker() {
    for (const item of queue) {
      progress({ completed, total, name: item.name });
      try { prepared.set(item, await prepare(folder, staging, item, fetchPackage)); }
      catch (error) { prepared.set(item, { error }); }
      progress({ completed: ++completed, total, name: item.name });
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  for (const group of groups) await selectGroup(folder, group, prepared, previous.active, target, next, chosen, result);
  const hints = cleanupHints(previous.state);
  const cleanup = { previous:hints.previous, jobs:hints.jobs, staged:[] };
  for (const item of target.plugins) {
    const info = prepared.get(item);
    if (info.file && !info.promoted && (info.created || hints.staged.has(item.sha256)))
      cleanup.staged.push(item.sha256);
  }
  const { changed, next:state } = await commit(folder, previous, target, chosen, publicKey, cleanup);
  // An existing listener must not revive a withdrawn file if the plugin
  // returns at a higher version before that listener's next request.
  const retired = before.filter(item => !next.has(item.id)).map(item => item.id);
  const inUse = await libraryInUse(folder, changed, retired);
  const current = new Map([...chosen.keys()].map(item => [item.id,item]));
  if (inUse) {
    const deferred = before.filter(item => replacement(item,current.get(item.id))).length;
    if (deferred) result.deferred = deferred;
  } else await reclaimHistory(folder,cleanup,current,publicKey,result);
  if (changed || previous.pending || !previous.key || previous.state.snapshot.head.signature !== state.snapshot.head.signature ||
      JSON.stringify(previous.state.cleanup) !== JSON.stringify(cleanup)) await writeMarker(folder,state);
  const protectedHashes = new Set([...target.plugins,...chosen.keys(),...before].map(item => item.sha256));
  await reclaimStaging(staging,previous,hints.staged,protectedHashes,result);
  return result;
}

// Serialize the entire update so one downloader cannot prune another's files.
export async function downloadPluginLibrary(destination, proof, fetchPackage, progress, publicKey, baseline=[]) {
  if (proof?.type !== 'snapshot') throw new Error('请先获取完整的官方插件目录。');
  const verified = catalogInventory(proof, publicKey);
  const rank = new Map();
  for (const item of [...baseline,...verified.plugins]) if (!rank.has(item.id)) rank.set(item.id,rank.size);
  const inventory = {...verified,rank};
  const folder = await subfolder(await realpath(destination), 'DevKit-Plugins');
  const release = await acquireProjectLock(folder);
  try {
    return await syncLibrary(folder, inventory, fetchPackage, progress, publicKey);
  } finally { await release(); }
}
