import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';
import { atomicFile } from './atomic-file.mjs';
import { acquireProjectLock } from './project-lock.mjs';
import { catalogLimit, catalogInventory, compareVersion, fetchBytes, receiptFor } from './plugin-catalog.mjs';
import { readSourceFile } from './offline-plugins.mjs';
import { libraryName } from '../shared/plugin-catalog-v3.mjs';

// Catalog labels are display text. Only portable single directory names may become paths.
function categoryFolder(item) {
  const label = item.categoryName;
  if (typeof label === 'string' && /^[\p{L}\p{N} _-]{1,64}$/u.test(label) && label === label.trim() &&
      !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(label)) return label;
  return typeof item.category === 'string' && /^[a-z0-9._-]+$/i.test(item.category) ? '分类-' + item.category : '其他';
}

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

// Preserve proofs for failed downloads. A later retry can still identify a
// replaced package even if the root manifest already lists the new version.
async function saveCatalog(folder, inventory, publicKey) {
  const manifest = path.join(folder, libraryName);
  const existing = await regularFile(manifest);
  // The verified snapshot has already sorted providers before dependants.
  // Retain the signed variant groups intact, without the online page tree.
  const receipts = [...new Set(inventory.plugins.map(item => receiptFor(inventory, item)))];
  const encode = group => Buffer.from(JSON.stringify({ schema: 3, type: 'library', receipts: group }));
  const bytes = encode(receipts);
  if (bytes.length > catalogLimit) throw new Error('离线插件清单过大。');
  if (existing && existing.size <= catalogLimit) {
    const oldBytes = await readSourceFile(manifest, catalogLimit);
    if (oldBytes.equals(bytes)) return;
    const previous = verifiedCatalog(oldBytes, publicKey);
    if (previous) {
      const next = new Map(inventory.plugins.map(item => [item.id, item]));
      const retired = new Set();
      for (const old of previous.plugins) {
        const item = next.get(old.id);
        if (item && compareVersion(item.version, old.version) < 0)
          throw new Error('下载目录中已有更新版本的插件清单，请检查更新后重试。');
        if (item?.filename === old.filename && item.sha256 !== old.sha256)
          throw new Error('离线库含有同版不同内容的插件包，请选择其他下载位置。');
        if (item && (item.publisher !== old.publisher || item.logicalId !== old.logicalId))
          throw new Error('离线库中的插件身份发生变化，请选择其他下载位置。');
        if (old.sha256 !== item?.sha256) retired.add(receiptFor(previous, old));
      }
      // Store only displaced receipts. Keeping a complete snapshot on every
      // small update would make both disk use and offline scans grow needlessly.
      if (retired.size) {
        const history = await subfolder(folder, '.catalogs');
        const retained = encode([...retired]);
        const snapshot = await subfolder(history, digest(retained));
        const saved = path.join(snapshot, libraryName);
        await regularFile(saved);
        await atomicFile(saved, retained, 0o600, { beforeReplace: () => checkFolder(snapshot) });
      }
    }
  }
  await atomicFile(manifest, bytes, 0o600, { beforeReplace: () => checkFolder(folder) });
}

// Only consider canonical download paths from authenticated snapshots. Never
// infer ownership from a filename prefix or from a user-provided archive.
async function previousPackages(folder, plugins, publicKey, errors) {
  const history = path.join(folder, '.catalogs');
  const current = new Map(plugins.map(item => [item.id, item]));
  const older = new Map();
  let entries;
  try {
    await checkFolder(history);
    entries = await readdir(history, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') errors.push({ name: '旧版清单', message: error.message });
    return older;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
    const snapshot = path.join(history, entry.name);
    try {
      await checkFolder(snapshot);
      const bytes = await readSourceFile(path.join(snapshot, libraryName), catalogLimit);
      if (digest(bytes) !== entry.name) continue;
      const source = verifiedCatalog(bytes, publicKey);
      for (const old of source?.plugins ?? []) {
        const next = current.get(old.id);
        if (!next || old.logicalId !== next.logicalId || old.publisher !== next.publisher ||
            compareVersion(old.version, next.version) >= 0 ||
            !Array.isArray(old.platforms) || old.platforms.length !== next.platforms.length ||
            !next.platforms.every(platform => old.platforms.includes(platform))) continue;
        const file = path.join(folder, categoryFolder(old), old.filename);
        if (!older.has(old.id)) older.set(old.id, new Map());
        older.get(old.id).set(file, old);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') errors.push({ name: '旧版清单', message: error.message });
    }
  }
  return older;
}

async function removePrevious(files, item, result) {
  for (const [file, old] of files) {
    try {
      const category = path.dirname(file);
      await checkFolder(category);
      const before = await regularFile(file);
      if (before?.size !== old.size || !valid(await readSourceFile(file, old.size), old)) continue;
      await checkFolder(category);
      const after = await regularFile(file);
      if (!after || before.dev !== after.dev || before.ino !== after.ino ||
          before.ctimeMs !== after.ctimeMs || before.size !== after.size) continue;
      await unlink(file);
      result.removed++;
    } catch (error) {
      if (error.code !== 'ENOENT') result.cleanupErrors.push({ name: item.name, message: error.message });
    }
  }
}

async function syncLibrary(folder, proof, fetchPackage, progress, publicKey) {
  await saveCatalog(folder, proof, publicKey);
  const total = proof.plugins.length;
  const result = { folder, total, downloaded: 0, skipped: 0, removed: 0, errors: [], cleanupErrors: [] };
  const older = await previousPackages(folder, proof.plugins, publicKey, result.cleanupErrors);
  let completed = 0;
  const queue = proof.plugins.values();
  async function worker() {
    for (const item of queue) {
      const { name, filename } = item;
      progress({ completed, total, name });
      try {
        const category = await subfolder(folder, categoryFolder(item));
        const target = path.join(category, filename);
        if ((await regularFile(target))?.size === item.size && valid(await readSourceFile(target, item.size), item)) {
          result.skipped++;
        } else {
          const bytes = await fetchBytes(fetchPackage, item.url, item.size, 180000);
          if (!valid(bytes, item)) throw new Error('下载内容与官方清单不符。');
          await checkFolder(category);
          await atomicFile(target, bytes, 0o600, { beforeReplace: () => checkFolder(category) });
          if (older.has(item.id) && !valid(await readSourceFile(target, item.size), item))
            throw new Error('新版保存后校验失败，已保留旧包。');
          result.downloaded++;
        }
        if (older.has(item.id)) await removePrevious(older.get(item.id), item, result);
      } catch (error) {
        result.errors.push({ name, message: error.message });
      } finally {
        progress({ completed: ++completed, total, name });
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  return result;
}

// Serialize the entire update so one downloader cannot prune another's files.
export async function downloadPluginLibrary(destination, proof, fetchPackage, progress, publicKey) {
  if (proof?.type !== 'snapshot') throw new Error('请先获取完整的官方插件目录。');
  const inventory = catalogInventory(proof, publicKey);
  const folder = await subfolder(await realpath(destination), 'DevKit-Plugins');
  const release = await acquireProjectLock(folder);
  try {
    return await syncLibrary(folder, inventory, fetchPackage, progress, publicKey);
  } finally { await release(); }
}
