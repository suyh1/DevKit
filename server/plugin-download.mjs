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
  const state = { digest: bytes ? digest(bytes) : null, snapshot: target.source };
  // Older V3 media and hand-made folders have no evidence of ownership.
  // Carry their members across the initial marker write even on interruption.
  if (active) state.inherited = active.plugins.map((_,i)=>i);
  return { state, active };
}

function inheritedPackages(previous) {
  const { inherited = [] } = previous.state, rows = previous.active?.plugins ?? [];
  // Positions refer only to this marker's verified active library. A damaged
  // ownership hint cannot make an unrecognized file eligible for removal.
  if (!Array.isArray(inherited) || inherited.length > rows.length ||
      inherited.some(i=>!Number.isInteger(i) || !rows[i]))
    return new Set(rows.map(p=>p.sha256));
  return new Set(inherited.map(i=>rows[i].sha256));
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

async function saveHistory(folder, retired, preserve = false) {
  if (!retired.size) return;
  const history = await subfolder(folder, '.catalogs');
  const bytes = encode([...retired]);
  const hash = digest(bytes);
  // Keep imported receipts outside the hash-only namespace accepted by
  // cleanup jobs, including those understood by earlier V3 downloaders.
  const snapshot = await subfolder(history, preserve ? 'retained-'+hash : hash);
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

async function commit(folder, previous, target, chosen, publicKey, cleanup, inherited) {
  // Keep the same category order as the host even when a retry retains
  // successful groups from a partial download. Dependencies still come first.
  const items = [...chosen.keys()].sort((a,b)=>target.rank.get(a.id)-target.rank.get(b.id));
  orderCatalog(items);
  const bytes = items.length ? encode([...new Set(items.map(item => chosen.get(item)))]) : null;
  if (bytes && bytes.length > catalogLimit) throw new Error('离线插件清单过大。');
  const active = bytes && catalogInventory(JSON.parse(bytes), publicKey, { complete: true });
  const current = previous.state;
  const next = { digest: bytes && digest(bytes), snapshot: target.source, cleanup };
  const protectedRows = [];
  active?.plugins.forEach((p,i)=>{ if (inherited.has(p.sha256)) protectedRows.push(i); });
  if (protectedRows.length) next.inherited = protectedRows;
  const changed = next.digest !== current.digest;
  if (changed) {
    const retained = new Set(items.map(item=>item.sha256));
    const external = new Set(), retired = new Set();
    for (const receipt of previous.active?.receipts ?? []) {
      if (receipt.plugins.every(p=>retained.has(p.sha256))) continue;
      // Preserve an entire signed group if even one member predates us.
      (receipt.plugins.some(p=>inherited.has(p.sha256)) ? external : retired).add(receipt);
    }
    await saveHistory(folder,external,true);
    const hash = await saveHistory(folder,retired);
    if (hash) {
      cleanup.previous = hash;
      cleanup.jobs.push({hash});
      // Even a lease held across thousands of upgrades cannot grow the
      // marker indefinitely. Losing a hint leaves the files untouched.
      if (cleanup.jobs.length > limits.objects) cleanup.jobs.shift();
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
// A single archived library may contain 10,000 packages. Limit expensive
// payload reads separately from the number of signed receipts visited.
const packageBudget = 128, byteBudget = 256 * 1024 * 1024;
function boundedJobs(rows) {
  const jobs = [], seen = new Set();
  // Together with the staged hashes and 4,096 jobs this keeps each side of
  // the marker below the existing 2 MiB allowance for local bookkeeping.
  let keys = limits.count;
  if (Array.isArray(rows)) for (const row of rows.slice(0,limits.objects)) {
    if (!isDigest(row?.hash) || seen.has(row.hash)) continue;
    seen.add(row.hash);
    const job = { hash:row.hash };
    if (row.wait !== undefined) {
      if (!Array.isArray(row.wait) || !row.wait.length || row.wait.length > keys ||
          !row.wait.every(id=>typeof id === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(id))) continue;
      job.wait = row.wait;
      keys -= row.wait.length;
    }
    if (row.cursor !== undefined) {
      if (!Number.isSafeInteger(row.cursor) || row.cursor < 0 || row.cursor >= limits.count) continue;
      job.cursor = row.cursor;
    }
    if (row.done === true) job.done = true;
    jobs.push(job);
  }
  return jobs;
}
function cleanupHints(state) {
  const data = state?.cleanup;
  const previous = isDigest(data?.previous) ? data.previous : null;
  const staged = new Set(Array.isArray(data?.staged) ? data.staged.slice(0,limits.count).filter(isDigest) : []);
  return { previous, staged, jobs:boundedJobs(data?.jobs) };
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

async function processHistory(folder, job, current, publicKey, result, keep, budget) {
  const directory = path.join(folder,'.catalogs',job.hash);
  await checkFolder(directory);
  const file = path.join(directory,libraryName);
  const info = await regularFile(file);
  if (info?.nlink !== 1 || info.size > catalogLimit) return;
  if (info.size > budget.metadata) {
    budget.jobs = 0;
    return job;
  }
  budget.metadata -= info.size;
  const bytes = await readSourceFile(file,catalogLimit);
  if (digest(bytes) !== job.hash) return;
  const old = verifiedCatalog(bytes,publicKey);
  if (old?.source.type !== 'library' || !encode(old.receipts).equals(bytes)) return;
  // Hints schedule work, never authorize deletion. Reconstruct membership
  // from this exact signed archive after every restart, lease or relisting.
  const start = job.cursor ?? 0;
  if (start >= old.plugins.length) return;
  const eligible = job.wait && new Set(job.wait);
  if (eligible) {
    const ids = new Set(old.plugins.map(p=>p.id));
    if (job.wait.some(id=>!ids.has(id))) return;
  }
  const wait = [];
  let disposable = true, retry = false;
  for (let i=0; i<old.plugins.length; i++) {
    const item = old.plugins[i];
    const source = packageFile(folder,item);
    try {
      if (!current.has(item.id)) {
        if (!eligible || eligible.has(item.id)) wait.push(item.id);
        else disposable = false;
        continue;
      }
      if (!replacement(item,current.get(item.id))) { disposable = false; continue; }
      await checkFolder(path.dirname(source));
      // A preceding pass may have stopped between unlink and marker commit.
      // Missing files need no further work. Never infer absence from a cursor.
      if (!await regularFile(source)) continue;
      if (job.done || i < start || eligible && !eligible.has(item.id)) { disposable = false; continue; }
      if (!budget.files || item.size > budget.bytes) {
        budget.files = 0;
        return { ...job, cursor:i };
      }
      budget.files--;
      budget.bytes -= item.size;
      if (await removeVerified(source,item.size,item.sha256)) result.removed++;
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
  // Ordinary withdrawal retains the old package. A failed group has no
  // active replacement either. Wake only when such a package really returns.
  if (wait.length) return job.done ? {hash:job.hash,wait,done:true} : {hash:job.hash,wait};
  if (!disposable) return;
  if (keep) return { hash:job.hash, done:true };
  const entries = await readdir(directory);
  if (entries.length !== 1 || entries[0] !== libraryName) return;
  if (await removeVerified(file,bytes.length,job.hash)) await rmdir(directory);
}

async function reclaimHistory(folder, cleanup, current, publicKey, result) {
  const pending = [], retry = [];
  const budget = { jobs:historyBudget, metadata:catalogLimit, files:packageBudget, bytes:byteBudget };
  for (const job of cleanup.jobs) {
    const keep = job.hash === cleanup.previous;
    if (keep && job.done || job.wait && !job.wait.some(id=>current.has(id)) ||
        !budget.jobs || !budget.files) { pending.push(job); continue; }
    budget.jobs--;
    try {
      const remaining = await processHistory(folder,job,current,publicKey,result,keep,budget);
      if (remaining) retry.push(remaining);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      result.cleanupErrors.push({ name:'旧版清单',message:error.message });
      retry.push(job);
    }
  }
  cleanup.jobs = boundedJobs(pending.concat(retry));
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
async function prepare(folder, staging, item, fetchPackage, owned) {
  const target = packageFile(folder, item);
  const category = await subfolder(folder, path.dirname(libraryPath(item)));
  if (await matches(target, item)) return { target, category, inherited:!owned };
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
  return { target, category, file, created, owned };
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
      if (await regularFile(info.target) && !info.owned)
        throw new Error('目标位置有同名文件，已保留原文件。请移走该文件或选择其他下载位置。');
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
  const inherited = inheritedPackages(previous);
  const owned = new Set(before.filter(item=>!inherited.has(item.sha256)).map(libraryPath));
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
      try { prepared.set(item, await prepare(folder, staging, item, fetchPackage, owned.has(libraryPath(item)))); }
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
    if (info.inherited) inherited.add(item.sha256);
    if (info.file && !info.promoted && (info.created || hints.staged.has(item.sha256)))
      cleanup.staged.push(item.sha256);
  }
  const { changed, next:state } = await commit(folder, previous, target, chosen, publicKey, cleanup, inherited);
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
      JSON.stringify(previous.state.cleanup) !== JSON.stringify(cleanup) ||
      JSON.stringify(previous.state.inherited) !== JSON.stringify(state.inherited)) await writeMarker(folder,state);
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
