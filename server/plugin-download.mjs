import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { atomicFile } from './atomic-file.mjs';
import { fetchBytes } from './plugin-catalog.mjs';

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
export async function downloadPluginLibrary(destination, proof, fetchPackage, progress) {
  const folder = await subfolder(await realpath(destination), 'DevKit-Plugins');
  const manifest = path.join(folder, 'official-plugins.json');
  await regularFile(manifest);
  await atomicFile(manifest, JSON.stringify(proof, null, 2) + '\n', 0o600, { beforeReplace: () => checkFolder(folder) });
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
