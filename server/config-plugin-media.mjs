import path from 'node:path';
import { lstat, readdir, realpath, rename } from 'node:fs/promises';
import { libraryName } from '../shared/plugin-catalog-v3.mjs';
import { managedLibraryMarker, stagingName } from './offline-plugins.mjs';

const key = name => process.platform === 'linux' ? name.normalize('NFC') : name.normalize('NFC').toLowerCase();
const parent = name => name.slice(0, Math.max(0, name.lastIndexOf('/')));
const archive = name => /\.devkit-plugin$/i.test(name);
const legacyName = 'official-plugins.json';

function contains(roots, name) {
  for (;;) {
    if (roots.has(key(name))) return true;
    if (!name) return false;
    name = parent(name);
  }
}

export async function selectedMediaRoot(root, plugins) {
  const selected = await plugins?.offlineFolder?.();
  if (!selected) return;
  const folder = await realpath(selected).catch(() => path.resolve(selected));
  const relative = path.relative(root, folder);
  const outside = value => value === '..' || value.startsWith('..' + path.sep) || path.isAbsolute(value);
  if (!outside(relative)) return relative.split(path.sep).join('/');
  if (!outside(path.relative(folder, root))) return '';
}

// These names identify data to preserve, never installation authority. A lone
// historical JSON filename is ordinary data outside a known plugin library.
export function mediaIndex(files, selected) {
  const roots = new Map(), packages = new Set();
  const add = folder => roots.set(key(folder), folder);
  if (selected !== undefined) add(selected);
  for (const name of files) {
    if (archive(name)) {
      let dir = parent(name);
      while (!packages.has(dir)) {
        packages.add(dir);
        if (!dir) break;
        dir = parent(dir);
      }
    }
    const leaf = path.posix.basename(name).toLowerCase();
    if (leaf === managedLibraryMarker || leaf === libraryName) {
      const dir = parent(name);
      add(dir.replace(/(^|\/)\.catalogs\/[^/]+$/i, ''));
    }
  }
  for (const name of files) {
    const dir = parent(name);
    if (path.posix.basename(name).toLowerCase() === legacyName && packages.has(dir)) add(dir);
  }
  function media(name) {
    if (archive(name)) return true;
    const leaf = path.posix.basename(name).toLowerCase();
    if (leaf === libraryName || leaf === managedLibraryMarker) return true;
    if (!contains(roots, parent(name))) return false;
    return leaf === legacyName || /^\.devkit-reader-[a-f0-9-]{36}$/i.test(leaf) ||
      parent(name).split('/').includes(stagingName) && /^[a-f0-9]{64}\.part$/i.test(leaf);
  }
  return { roots: [...roots.values()], media };
}

// Keep a nested library in place as one unit, including unknown user files.
// When configs itself is a library, only its media files are protected.
export async function localMedia(target, plugins, restoreArea) {
  const root = await realpath(target), selected = await selectedMediaRoot(root, plugins);
  const folders = [''], files = [], directories = new Set(['']);
  while (folders.length) {
    const relative = folders.pop();
    const current = path.join(root,relative);
    if (await realpath(current) !== current) throw Error('离线库路径已变化，请重新预览配置恢复。');
    for (const entry of await readdir(current,{withFileTypes:true})) {
      if (!relative && [restoreArea,'.lock'].includes(entry.name.toLowerCase())) continue;
      const name = path.posix.join(relative,entry.name);
      if (entry.isDirectory()) {
        directories.add(name);
        folders.push(name);
      } else if (entry.isFile()) files.push(name);
    }
  }
  const { roots, media } = mediaIndex(files, directories.has(selected) ? selected : undefined);
  const keep = new Set(), paths = [];
  for (const folder of roots.sort((a,b)=>a.length-b.length)) {
    if (folder && !contains(keep,folder)) { keep.add(key(folder)); paths.push(folder); }
  }
  for (const name of files) if (media(name) && !contains(keep,name)) paths.push(name);
  return { paths: paths.sort(), libraries: roots.sort() };
}

export function protectedMedia(paths) {
  const kept = new Set(paths.map(key)), parents = new Set();
  for (const name of kept) {
    for (let dir = parent(name); dir && !parents.has(dir); dir = parent(dir)) parents.add(dir);
  }
  return (name,directory) => contains(kept,name) || !directory && parents.has(key(name));
}

// A restart between renames can leave a prefix of this list at either end.
// Never overwrite the other copy, or follow a link into a different directory.
export async function moveMedia(from, to, paths) {
  if (!paths.length) return;
  const source = await realpath(from), destination = await realpath(to);
  const info = name => lstat(name).catch(error => { if (error.code !== 'ENOENT') throw error; });
  for (const name of paths) {
    const old = path.join(source,name), next = path.join(destination,name);
    for (const file of [old,next]) if (await realpath(path.dirname(file)) !== path.dirname(file))
      throw Error('离线库路径已变化，已停止恢复。');
    const before = await info(old), after = await info(next);
    if (before && !after) await rename(old,next);
    else if (before || !after) throw Error('离线库文件发生冲突或缺失：' + name);
  }
}
