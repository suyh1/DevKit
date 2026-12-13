import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { atomicFile } from './atomic-file.mjs';
import { acquireProjectLock } from './project-lock.mjs';
import { catalogLimit, catalogInventory, fetchBytes, validateCatalog } from './plugin-catalog.mjs';

// Catalog labels are display text. Only portable single directory names may become paths.
function categoryFolder(item) {
  const label = item.categoryName;
  if (label && /^[\p{L}\p{N} _-]{1,64}$/u.test(label) && label === label.trim() &&
      !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(label)) return label;
  return item.category ? '分类-' + item.category : '其他';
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

// Use the complete, freshly verified snapshot, including drivers for other offline machines.
export async function downloadPluginLibrary(destination, proof, fetchPackage, progress, publicKey) {
  validateCatalog(proof, publicKey);
  const folder = await subfolder(await realpath(destination), 'DevKit-Plugins');
  // Before publishing a new manifest, retain the entire old signed snapshot
  // where recursive offline scans can find it. A crash at any point leaves
  // each completed package with its proof. Do not combine signed payloads.
  const release = await acquireProjectLock(folder);
  try {
    const manifest = path.join(folder, 'official-plugins.json');
    const existing = await regularFile(manifest);
    if (existing && existing.size <= catalogLimit) {
      const bytes = await readFile(manifest);
      let previous;
      try {
        const source = JSON.parse(bytes);
        catalogInventory(source, publicKey);
        previous = source;
      } catch { /* A broken manifest cannot validate an old package. */ }
      if (previous && previous.signature !== proof.signature) {
        if (previous.plugins.some(old => proof.plugins.some(item => item.filename === old.filename && item.sha256 !== old.sha256)))
          throw new Error('离线库含有同版不同内容的插件包，请选择其他下载位置。');
        const history = await subfolder(folder, '.catalogs');
        const snapshot = await subfolder(history, createHash('sha256').update(bytes).digest('hex'));
        const saved = path.join(snapshot, 'official-plugins.json');
        await regularFile(saved);
        await atomicFile(saved, bytes, 0o600, { beforeReplace: () => checkFolder(snapshot) });
      }
    }
    await atomicFile(manifest, JSON.stringify(proof) + '\n', 0o600, { beforeReplace: () => checkFolder(folder) });
  } finally { await release(); }
  const total = proof.plugins.length;
  const result = { folder, total, downloaded: 0, skipped: 0, errors: [] };
  let completed = 0;
  const queue = proof.plugins.values();
  async function worker() {
    for (const item of queue) {
      const { name, filename } = item;
      progress({ completed, total, name });
      try {
        const category = await subfolder(folder, categoryFolder(item));
        const target = path.join(category, filename);
        if ((await regularFile(target))?.size === item.size && valid(await readFile(target), item)) {
          result.skipped++;
          continue;
        }
        const bytes = await fetchBytes(fetchPackage, item.url, item.size, 180000);
        if (!valid(bytes, item)) throw new Error('下载内容与官方清单不符。');
        await checkFolder(category);
        await atomicFile(target, bytes, 0o600, { beforeReplace: () => checkFolder(category) });
        result.downloaded++;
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
