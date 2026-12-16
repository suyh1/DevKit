import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, cp, mkdtemp, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { acquireProjectLock } from './project-lock.mjs';

const folder = 'official-plugins';
const migration = '.devkit-migration';
const info = file => lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error; });

// An interrupted session may have left a lease or lock. Keep stale files
// byte-for-byte and let the store perform its normal lock recovery.
async function inUse(directory, name) {
  const lease = /^use-(\d+)-[0-9a-f-]{36}$/.exec(name);
  if (!lease && name !== '.lock') return false;
  let pid = Number(lease?.[1]);
  if (!lease) {
    const file = path.join(directory, name);
    if (!(await lstat(file)).isFile()) return true;
    try {
      const owner = JSON.parse(await readFile(file, 'utf8'));
      pid = typeof owner === 'number' ? owner : owner.pid;
    } catch { return true; }
  }
  if (!Number.isSafeInteger(pid) || pid <= 0) return true;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
}

async function fingerprint(file, skipWork = false) {
  const stat = await lstat(file);
  const hash = createHash('sha256');
  if (stat.isFile()) {
    for await (const bytes of createReadStream(file)) hash.update(bytes);
    return 'file-' + hash.digest('hex');
  }
  if (!stat.isDirectory()) throw Error('插件迁移不支持链接或特殊文件。' + file);
  for (const name of (await readdir(file)).sort()) {
    if (skipWork && name === migration) continue;
    if (name === migration || await inUse(file, name)) throw Error('插件目录正在使用或有未完成的迁移。' + file);
    hash.update(JSON.stringify([name, await fingerprint(path.join(file, name))]));
  }
  return 'dir-' + hash.digest('hex');
}

// Linux packages create an empty user-owned folder under /opt. Its parent
// need not be writable. Stage inside that folder, including across volumes.
async function migrate(previous, target, pending) {
  const work = path.join(target, migration);
  if (pending && !(await lstat(work)).isDirectory()) throw Error('插件迁移目录无效。');
  const release = await acquireProjectLock(work);
  let original;
  try {
    // Resume a stopped copy without trusting any left-over staging directories.
    for (const name of await readdir(work)) {
      if (/^copy-[a-zA-Z0-9]{6}$/.test(name)) await rm(path.join(work, name), {recursive:true, force:true});
    }
    const names = await readdir(previous);
    const existing = (await readdir(target)).filter(name => name !== migration);
    if (existing.some(name => !names.includes(name))) throw Error('两处插件目录内容不同，已保留原文件。');
    original = await fingerprint(previous);
    const stage = await mkdtemp(path.join(work, 'copy-'));
    try {
      for (const name of names) {
        const file = path.join(target, name);
        if (existing.includes(name)) {
          // A previous invocation may have stopped between two renames.
          if (await fingerprint(file) !== await fingerprint(path.join(previous, name)))
            throw Error('插件文件冲突，已保留原文件。' + file);
          continue;
        }
        await cp(path.join(previous, name), path.join(stage, name), {
          recursive: true, force: false, errorOnExist: true,
        });
      }
      for (const name of await readdir(stage)) await rename(path.join(stage, name), path.join(target, name));
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
    if (await fingerprint(target, true) !== original)
      throw Error('插件迁移校验失败，原目录已保留。');
  } finally {
    await release();
  }
  await rmdir(work);
  // Retire only this verified tree. A concurrent writer recreating the
  // old profile path must never have its new files removed by cleanup.
  const retired = await mkdtemp(path.join(path.dirname(previous), '.devkit-retired-'));
  const moved = path.join(retired, folder);
  await rename(previous, moved);
  try {
    if (await fingerprint(moved) !== original) throw Error('迁移期间原目录发生变化。');
  } catch (error) {
    if (await info(previous)) throw Error('旧版仍在写入，保留了迁移前的插件。' + moved, { cause: error });
    await rename(moved, previous);
    await rmdir(retired);
    throw error;
  }
  await rm(retired, { recursive: true, maxRetries: 3 });
}

export async function desktopPluginDirectory({ root, profile, platform = process.platform, packaged = true }) {
  const previous = path.resolve(profile, folder);
  // Never write into a signed macOS app or take over a test profile.
  if (!root || (packaged && platform === 'darwin')) return previous;
  const target = path.resolve(root, folder);
  if (!path.relative(previous, target)) return target;
  try {
    await mkdir(target, { recursive: true, mode: 0o700 });
    if (!(await lstat(target)).isDirectory()) throw Error('插件目录必须是普通文件夹。');
    const entries = await readdir(target);
    const pending = entries.includes(migration);
    if (entries.length && !pending) return target;
    const old = await info(previous);
    if (!old && !pending) return target;
    if (!old?.isDirectory()) throw Error('旧插件目录无效，未自动迁移。');
    const from = await realpath(previous), to = await realpath(target);
    if (!path.relative(from, to)) return target;
    if ([path.relative(from, to), path.relative(to, from)].some(rel => !path.isAbsolute(rel) && rel.split(path.sep)[0] !== '..'))
      throw Error('插件目录不能相互嵌套。');
    await migrate(previous, target, pending);
    return target;
  } catch (error) {
    throw Error('无法准备插件目录 ' + target + '，请检查写入权限和可用空间。' + error.message, { cause: error });
  }
}
