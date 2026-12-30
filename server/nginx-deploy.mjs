import path from 'node:path';
import { homedir } from 'node:os';
import { constants } from 'node:fs';
import { access, lstat, mkdir, open, readFile, realpath, rm, rmdir, statfs, unlink } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { atomicFile } from './atomic-file.mjs';
import { staticTargets } from './nginx-static-targets.mjs';
import { compressVariant, inspectVariants, prepareVariants } from './nginx-dist-variants.mjs';
import {
  captureRules, changeSelection, checkReferences, comparison, comparisonLimit, groupFiles,
  initialSelection, pageOf, replan,
} from './nginx-dist-plan.mjs';
import { distBase, distLimits, distLockDirectory, distPath, validateDistFiles } from '../shared/nginx-dist.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const win = process.platform === 'win32';
const key = (p) => (win || process.platform === 'darwin' ? p.normalize('NFC').toLowerCase() : p);
const inside = (parent, child) => {
  const rel = path.relative(key(parent), key(child));
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
};
const overlaps = (a, b) => inside(a, b) || inside(b, a);
const identity = (info) => [info.dev, info.ino, info.birthtimeMs].join(':');
const forbidden = (text) => Object.assign(Error(text), { status: 403 });
const plain = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const uuid = (value) => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
async function infoOf(file) {
  try {
    return await lstat(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function checkDirectory(directory, create = false, privateArea = false) {
  const root = path.parse(directory).root;
  let current = root,
    info;
  for (const name of directory.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, name);
    info = await infoOf(current);
    if (!info && create) {
      await mkdir(current, { mode: privateArea ? 0o700 : 0o755 });
      info = await lstat(current);
    }
    if (!info?.isDirectory() || info.isSymbolicLink() || key(await realpath(current)) !== key(current))
      throw Error('目录不存在或含链接，不能安全写入：' + current);
    if (
      !win &&
      ((info.mode & 0o022 && !(info.mode & 0o1000 && current !== directory)) ||
        (info.uid !== process.getuid() && info.uid !== 0))
    )
      throw Error('目录允许其他账号更改，请使用独立受控目录：' + current);
  }
  if (!info || (privateArea && !win && (info.uid !== process.getuid() || info.mode & 0o077)))
    throw Error('部署区权限不安全。');
  return identity(info);
}

async function safeSite(value, instance, config, vault, scan) {
  if (
    typeof value !== 'string' ||
    !path.isAbsolute(value) ||
    value.split(/[/\\]/).some((part) => part === '..' || part === '.') ||
    /[\x00-\x1f$]/.test(value) ||
    (win && (!/^[a-z]:[/\\]/i.test(value) || value.slice(2).includes(':'))) ||
    value.length > 2048
  )
    throw Error('请填写目标主机上的绝对站点目录。');
  const site = path.resolve(value);
  const parts = site.slice(path.parse(site).root.length).split(path.sep);
  const protectedRoots = win
    ? [process.env.SystemRoot, process.env.ProgramData, process.env.ProgramFiles, process.env['ProgramFiles(x86)']]
    : [
        '/dev',
        '/proc',
        '/sys',
        '/etc',
        '/bin',
        '/sbin',
        '/boot',
        '/lib',
        '/lib64',
        '/root/.ssh',
        '/usr/bin',
        '/usr/lib',
        '/usr/sbin',
        '/var/lib',
        '/var/log',
        '/run',
        '/System',
        '/Applications',
        '/Library',
      ];
  if (
    parts.length < 2 ||
    (parts.length === 2 && /^(?:home|users)$/i.test(parts[0])) ||
    parts.some(
      (v, i) =>
        !(i === 0 && process.platform === 'darwin' && v === 'private') &&
        /^\.|[. ]$|^(?:conf(?:ig)?s?|logs?|backup[s]?|uploads?|certs?|secrets?|keys?|private|temp|tmpfiles|node_modules|appdata|windows|program files)$/i.test(
          v,
        ),
    ) ||
    protectedRoots.some((item) => item && overlaps(item, site)) ||
    overlaps(config, site) ||
    overlaps(vault, site) ||
    [homedir(), instance.prefix, instance.main, instance.executable, ...instance.files, ...scan.protectedFiles].some(
      (p) => p && inside(site, p),
    ) ||
    scan.others.some((item) => overlaps(item, site)) ||
    scan.roots.some((item) => inside(item, vault)) ||
    scan.targets.some((other) => key(other.directory) !== key(site) && inside(site, other.directory))
  )
    throw Error('拒绝系统目录、安装根、配置目录或与其他站点重叠的部署范围。');
  const identity = await checkDirectory(site);
  await access(site, constants.R_OK | constants.W_OK | (win ? 0 : constants.X_OK));
  return { site, identity };
}

async function fileBytes(filename, expected, limit = distLimits.single) {
  const info = await lstat(filename);
  if (!info.isFile() || info.nlink !== 1 || info.size > limit || key(await realpath(filename)) !== key(filename))
    throw Error('拒绝链接、特殊文件或超限文件：' + path.basename(filename));
  const handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  try {
    const current = await handle.stat();
    if (identity(current) !== identity(info) || current.size !== info.size || !current.isFile())
      throw Error('文件已变化，请重新预览。');
    const bytes = await handle.readFile();
    if (bytes.length !== info.size || (expected !== undefined && (!plain(expected) || digest(bytes) !== expected)))
      throw Error('内容校验失败：' + path.basename(filename));
    return bytes;
  } finally {
    await handle.close();
  }
}

async function siteEntry(site, name) {
  const filename = path.join(site, distPath(name)),
    parent = path.dirname(filename);
  let available = site;
  for (const part of path.relative(site, parent).split(path.sep).filter(Boolean)) {
    const next = path.join(available, part),
      item = await infoOf(next);
    if (!item) break;
    if (item.dev !== (await lstat(site)).dev) throw Error('目标跨越了挂载点。');
    await checkDirectory(next);
    available = next;
  }
  await access(available, constants.W_OK | (win ? 0 : constants.X_OK));
  const info = await infoOf(filename);
  if (!info) return null;
  if (!win && (process.getuid() !== info.uid || info.mode & 0o7022)) throw Error('文件所有者或权限不安全：' + name);
  const hash = digest(await fileBytes(filename));
  return { hash, size: info.size, identity: identity(info), mode: info.mode & 0o777, uid: info.uid, gid: info.gid };
}

// A directory named "assets" is unrelated to a file called "assets.gz".
// Only use this check for a derived neighbour, never for a deployment target.
async function companionEntry(site, name) {
  const info = await infoOf(path.join(site, distPath(name)));
  return !info || info.isDirectory() ? null : siteEntry(site, name);
}

async function checkSpace(directory, required, files) {
  const stats = await statfs(directory, { bigint: true });
  const free = stats.bavail * stats.bsize;
  if (free < BigInt(required) || (stats.files > 0n && stats.ffree < BigInt(files)))
    throw Error('磁盘空间或可用文件数不足。至少需要 ' + Math.ceil(required / 1048576) + ' MiB。');
  return Number(free);
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
}
async function saveJson(file, value) {
  await atomicFile(file, JSON.stringify(value));
}
const backupRecord = async (vault, id) => {
  if (!uuid(id)) throw Error('备份编号无效。');
  const folder = path.join(vault, id);
  await checkDirectory(folder, false, true);
  const meta = await readJson(path.join(folder, 'manifest.json'));
  if (meta?.version !== 1 || meta.id !== id || !Array.isArray(meta.changes)) throw Error('部署记录已损坏。');
  return { folder, meta };
};
const original = (folder, index) => path.join(folder, 'original-' + index);
const staged = (job, index) => path.join(job.folder, 'stage-' + index);
const lockDir = (site) => path.join(site, distLockDirectory);
async function releaseLock(site, id) {
  const dir = lockDir(site);
  await checkDirectory(dir);
  await rmdir(path.join(dir, digest(id)));
  await rmdir(dir);
}
const entryMatches = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function publish(site, item, bytes, expected, validate, inherit) {
  const filename = path.join(site, distPath(item.name)),
    parent = path.dirname(filename);
  await checkDirectory(parent, true);
  const owner = item.before ?? inherit;
  await atomicFile(filename, bytes, owner?.mode ?? 0o644, {
    owner,
    async beforeReplace() {
      await checkDirectory(parent);
      if (!entryMatches(expected, await siteEntry(site, item.name))) throw Error('提交期间文件已变化：' + item.name);
      validate?.();
    },
  });
}

// Restore only the files for which the journal proves both the prior and the new digest.
// Newly added resources stay available to clients that already downloaded the new page.
async function recover(folder, meta) {
  const failures = [];
  const attempted = await readJson(path.join(folder, 'attempt.json'));
  if (!Number.isInteger(attempted) || attempted < -1 || attempted >= meta.changes.length)
    throw Error('恢复范围不明，已保留备份。');
  for (let i = attempted; i >= 0; i--) {
    const item = meta.changes[i];
    if (!item.before && item.paired === undefined) continue;
    try {
      const current = await siteEntry(meta.site, item.name);
      // If a new .gz/.br was already made visible next to a replaced file,
      // restore its old content too, without deleting any newly added file.
      if (!item.before) {
        if (!current) continue;
        const source = meta.changes[item.paired];
        if (!source?.before || source.name !== distBase(item.name) || source.name === item.name)
          throw Error('压缩副本的备份关系不完整');
        const bytes = await compressVariant(item.name, await fileBytes(original(folder, item.paired), source.before.hash));
        if (current.hash === digest(bytes)) continue;
        if (current.hash !== item.hash) throw Error('压缩副本已被外部修改');
        await publish(meta.site, item, bytes, current, undefined, source.before);
        continue;
      }
      if (current?.hash === item.before.hash) continue;
      if (current?.hash !== item.hash) throw Error('文件已被外部修改');
      await publish(meta.site, item, await fileBytes(original(folder, i), item.before.hash), current);
      if ((await siteEntry(meta.site, item.name))?.hash !== item.before.hash) throw Error('恢复校验失败');
    } catch (e) {
      failures.push(item.name + ' · ' + e.message);
    }
  }
  if (failures.length) throw Error('部分文件待人工核对。备份保留在 ' + folder + '。' + failures.slice(0, 5).join('；'));
}

export function createNginxDeploy(config, readDocument, beforePublish, registered = () => []) {
  // Deliberately outside configs. Restoring a configuration cannot grant a site or replace recovery files.
  const vault = path.join(path.dirname(config), '.devkit-frontend-' + digest(path.resolve(config)).slice(0, 16));
  const jobs = new Map(),
    busy = new Set();
  async function scanHost(instance) {
    const scan = await staticTargets(instance, readDocument);
    scan.others = [];
    scan.roots ??= [];
    scan.protectedFiles ??= [];
    const revisions = [scan.revision];
    for (const neighbor of registered()) {
      if (neighbor.id === instance.id || !['any', process.platform].includes(neighbor.platform)) continue;
      const other = await staticTargets(neighbor, readDocument);
      revisions.push(other.revision);
      if (other.incomplete) {
        scan.incomplete = true;
        scan.warnings.unshift('无法确认其他登记实例的站点范围，请先检查 ' + neighbor.name + ' 的配置引用。');
      }
      scan.others.push(...(other.roots || []), ...other.targets.map((t) => t.directory));
      scan.protectedFiles.push(
        neighbor.main,
        neighbor.prefix,
        neighbor.executable,
        ...neighbor.files,
        ...(other.protectedFiles || []),
      );
    }
    scan.revision = digest(JSON.stringify(revisions));
    scan.roots = scan.roots.concat(scan.others);
    return scan;
  }
  const store = (id) => path.join(vault, id + '.json');
  const fresh = () => ({ version: 1, grants: [], history: [], selected: null });
  const load = async (id) => {
    const state = await readJson(store(id), fresh());
    if (state.version !== 1 || !Array.isArray(state.grants) || !Array.isArray(state.history))
      throw Error('前端部署索引无法识别，原文件已保留。');
    return state;
  };
  async function discard(job) {
    clearTimeout(job.expiry);
    jobs.delete(job.token);
    if (!job.committing) await rm(job.folder, { recursive: true, force: true });
  }
  function release(session) {
    for (const job of jobs.values())
      if (job.session === session) {
        job.revoked = true;
        if (!busy.has(job.token)) void discard(job).catch(() => {});
      }
  }
  function touch(job) {
    clearTimeout(job.expiry);
    job.expiry = setTimeout(() => releaseExpired(job), 15 * 60_000);
    job.expiry.unref?.();
  }
  function releaseExpired(job) {
    if (busy.has(job.token)) touch(job);
    else void discard(job).catch(() => {});
  }
  function ownJob(input, instance, options) {
    const job = jobs.get(input.token);
    if (
      !job ||
      job.session !== options.session ||
      job.owner !== options.deployOwner ||
      job.id !== instance.id ||
      job.revoked
    )
      throw Error('部署会话已过期，请重新预览。');
    touch(job);
    return job;
  }
  // Recalculate the complete write set before any bytes are received. An old
  // preview or a slot not in this selection can never authorize an upload.
  async function summarize(job, view) {
    const result = replan(job, view);
    try {
      result.free = await checkSpace(job.site, result.required, result.changed.length + result.generated + 2);
      await checkSpace(vault, result.required, (result.changed.length + result.generated) * 2 + 2);
    } catch (err) {
      if (!job.selection) throw err;
      result.blocked ||= err.message;
      result.free = 0;
    }
    job.blocked = result.blocked;
    if (result.blocked && !job.selection) throw Error(result.blocked);
    return result;
  }
  async function prepare(job, rollback) {
    job.total = rollback ? job.files.reduce((sum, f) => sum + f.size, 0) : validateDistFiles(job.files);
    if (!job.files.length || job.total > distLimits.expanded || job.files.length > distLimits.entries)
      throw Error('没有可恢复的内容或已超限。');
    job.slots = [...job.files];
    for (const file of job.files) {
      assertJob(job);
      const before = await siteEntry(job.site, file.name);
      if (rollback && before?.hash !== file.current) throw Error('线上文件已变化，无法回滚：' + file.name);
      file.before = before;
      file.same = before?.hash === file.hash;
    }
    groupFiles(job);
    job.dependencies = new Map();
    for (const name of job.references) {
      if (job.byName.has(name)) continue;
      const before = await siteEntry(job.site, name);
      if (!before?.size) throw Error('首页引用缺失，部署包和站点中均未找到有效文件：' + name);
      job.dependencies.set(name, before);
    }
    await inspectVariants(job, async name => {
      assertJob(job);
      return companionEntry(job.site, name);
    });
    if (!rollback) {
      if (!job.selection && (job.savedRules || job.files.some(f => f.config || f.base !== f.name)
        || [...job.groups.values()].some(g => g.extra.length)))
        throw Error('需要核对配置或压缩资源，请升级操作端并重新预览。');
      initialSelection(job);
    }
    return summarize(job);
  }

  function updatedRules(job, state, mode) {
    if (mode === undefined || mode === 'unchanged') return state.rules;
    if (!job.owner) throw forbidden('仅站点管理员可修改站点保留规则。');
    if (!job.preserve || !['save', 'clear'].includes(mode)) throw Error('无效的保留规则操作。');
    const rules = { ...state.rules };
    if (mode === 'clear') delete rules[job.siteKey];
    else rules[job.siteKey] = captureRules(job);
    return rules;
  }

  async function readComparison(job, slot) {
    const file = comparison(job, slot);
    if (!entryMatches(file.before, await siteEntry(job.site, file.name))) throw Error('配置已变化，请重新预览。');
    const bytes = await fileBytes(path.join(job.site, file.name), file.before.hash, comparisonLimit);
    assertJob(job);
    if (!bytes.includes(0)) {
      try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }; }
      catch { /* Report invalid text without quoting the file contents. */ }
    }
    throw Error('仅支持对比 UTF-8 文本配置。');
  }
  async function chunk(job, input) {
    await checkDirectory(job.folder, false, true);
    if (!job.plan || job.rollback || !Array.isArray(input.chunks) || !input.chunks.length || input.chunks.length > 100)
      throw Error('部署分块无效。');
    let received = 0;
    for (const part of input.chunks) {
      const file = job.byName.get(part?.name);
      if (
        !file ||
        file.keep ||
        file.same ||
        typeof part.data !== 'string' ||
        part.data.length > 1_398_104 ||
        file.complete ||
        (file.offset || 0) !== part.offset
      )
        throw Error('请核对文件与传输偏移。');
      const bytes = Buffer.from(part.data, 'base64');
      if (
        (received += bytes.length) > distLimits.chunk ||
        part.offset + bytes.length > file.size ||
        (!bytes.length && file.size)
      )
        throw Error('分块长度无效。');
      job.started = true;
      const filePath = staged(job, file.slot);
      const handle = await open(filePath, part.offset ? 'a' : 'wx', 0o600);
      try {
        if ((await handle.stat()).size !== part.offset) throw Error('暂存文件已变化。');
        await handle.writeFile(bytes);
        file.offset = part.offset + bytes.length;
        if (file.offset === file.size) {
          await handle.sync();
          file.complete = true;
        }
      } finally {
        await handle.close();
      }
      if (file.complete) await fileBytes(filePath, file.hash);
    }
    return { received };
  }

  async function invalidateSite(id, site) {
    for (const job of jobs.values()) {
      if (job.id !== id || job.site !== site || job.owner) continue;
      job.revoked = true;
      if (!busy.has(job.token)) await discard(job);
    }
  }
  async function snapshot(state, instance, scan, owner) {
    // A path can point at a different site even when none of the Nginx files changed.
    const current = async (item) => {
      if (!item?.identity || scan.incomplete || item.revision !== scan.revision) return false;
      try {
        return (await checkDirectory(item.site)) === item.identity;
      } catch {
        return false;
      }
    };
    const grants = [];
    for (const grant of state.grants) {
      if (await current(grant)) grants.push(grant);
      else await invalidateSite(instance.id, grant.site);
    }
    const sites = new Set(grants.map((g) => g.site));
    const selected = state.selected;
    const valid = await current(selected);
    return {
      owner,
      revision: scan.revision,
      warnings: scan.warnings,
      incomplete: scan.incomplete,
      targets: scan.targets.filter((t) => owner || sites.has(t.directory)),
      grants: grants.map((g) => g.site),
      revoked: owner ? state.grants.filter((g) => !sites.has(g.site)).map((g) => g.site) : [],
      stale: !!selected && !valid,
      directory: valid && (owner || sites.has(selected.site)) ? selected.site : '',
      pending: owner ? (state.pending || state.preparing)?.site : undefined,
      cleanup: !!state.preparing && !state.pending,
      instance: instance.name,
    };
  }
  function assertAccess(owner, state, job) {
    if (
      !owner &&
      !state.grants.some(
        (item) =>
          item.site === job.site &&
          item.identity === job.identity &&
          item.revision === job.revision &&
          item.grant === job.grant,
      )
    )
      throw forbidden('此站点未授权或授权已失效。请目标机所有者重新核对。');
  }
  function assertJob(job) {
    job.ensureCurrent?.();
    if (job.revoked) throw forbidden('部署会话已撤销。');
  }
  async function claim(site, id) {
    const dir = lockDir(site);
    try {
      await mkdir(dir, { mode: 0o700 });
    } catch (e) {
      if (e.code === 'EEXIST') throw Error('站点正在部署或上次部署中断。请先在目标机核实部署记录。');
      throw e;
    }
    try {
      await mkdir(path.join(dir, digest(id)), { mode: 0o700 });
    } catch (e) {
      await rmdir(dir);
      throw e;
    }
  }
  async function siteLock(job, state, action) {
    if ((await checkDirectory(job.site)) !== job.identity) throw Error('站点目录已变化。');
    // Persist intent before acquiring the site lock. Keep it until the lock is gone,
    // including the crash windows on either side of the published manifest.
    state.preparing = { site: job.site, id: job.token, identity: job.identity };
    await saveJson(store(job.id), state);
    let acquired = false;
    try {
      await claim(job.site, job.token);
      acquired = true;
      return await action();
    } finally {
      const latest = await load(job.id);
      if (!latest.pending) {
        if (acquired) {
          if ((await checkDirectory(job.site)) !== job.identity) throw Error('站点身份已变化，已保留部署锁。');
          await releaseLock(job.site, job.token);
        }
        await saveJson(store(job.id), { ...latest, preparing: null });
      }
    }
  }
  async function assertEditable(id) {
    if (!(await infoOf(vault))) return;
    await checkDirectory(vault, false, true);
    const state = await load(id);
    if (state.preparing || state.pending || [...jobs.values()].some((job) => job.id === id))
      throw Error('实例有未完成的前端部署，请先取消预览或恢复后再编辑或移除实例。');
  }
  async function verifyDependencies(job) {
    for (const [name, before] of job.dependencies) {
      assertJob(job);
      const current = before ? await siteEntry(job.site, name) : await companionEntry(job.site, name);
      if (!entryMatches(before, current)) throw Error('站点依赖已变化：' + name);
    }
    for (const group of job.groups.values()) {
      if (group.keep || !group.absent) continue;
      for (const name of group.absent)
        if (await companionEntry(job.site, name)) throw Error('预览后出现新的压缩副本：' + name);
    }
  }

  async function commit(job, state, instance, remember, rules) {
    const changes = [...job.files.filter(item => !item.same && !item.keep), ...job.generated]
      .sort((a, b) => Number(a.base === 'index.html') - Number(b.base === 'index.html') ||
        Number(a.name === 'index.html') - Number(b.name === 'index.html') || Number(!!a.before) - Number(!!b.before));
    if (!changes.length) throw Error('没有需要写入的文件，无需重新发布。');
    await checkDirectory(job.folder, false, true);
    job.progress = { phase: '核验暂存与备份', done: 0, count: changes.length };
    await checkSpace(
      vault,
      changes.reduce((n, f) => n + (f.before?.size || 0) + (f.limit || 0), 0) + 16 * 1024 ** 2,
      changes.length + job.generated.length + 2,
    );
    await verifyDependencies(job);
    for (const file of [...job.files, ...job.generated]) {
      assertJob(job);
      if (!entryMatches(file.before, await siteEntry(job.site, file.name)))
        throw Error('预览后站点已变化：' + file.name);
    }
    await prepareVariants(job, file => {
      assertJob(job);
      if (!file.complete && !file.same) throw Error('上传未完成，请重新预览。');
      return fileBytes(file.same ? path.join(job.site, file.name) : staged(job, file.slot), file.hash);
    }, (file, bytes) => atomicFile(staged(job, file.slot), bytes));
    for (const [i, item] of changes.entries()) {
      assertJob(job);
      if (!item.complete) throw Error('上传未完成，请重新预览。');
      await fileBytes(staged(job, item.slot), item.hash);
      if (item.before) {
        const backup = original(job.folder, i);
        await atomicFile(backup, await fileBytes(path.join(job.site, item.name), item.before.hash));
        await fileBytes(backup, item.before.hash);
      }
      job.progress.done++;
    }
    // Scan again after the potentially lengthy copy. No command or process query is needed.
    const freshScan = await scanHost(instance);
    if (freshScan.incomplete || freshScan.revision !== job.revision)
      throw Error('备份期间 Nginx 配置发生变化，请重新识别。');
    const replaced = new Map();
    changes.forEach((item, index) => { if (item.before) replaced.set(item.name, index); });
    const meta = {
      version: 1,
      operator: job.owner ? '管理员' : '授权访客',
      id: job.token,
      instanceId: job.id,
      site: job.site,
      identity: job.identity,
      revision: job.revision,
      createdAt: new Date().toISOString(),
      source: job.source,
      rollback: job.rollback,
      changes: changes.map(({ name, base, hash, before }) => ({
        name, hash, before, paired: !before && name !== base ? replaced.get(base) : undefined,
      })),
    };
    await saveJson(path.join(job.folder, 'manifest.json'), meta);
    // A missing journal after interruption must never be treated as a successful recovery.
    await saveJson(path.join(job.folder, 'attempt.json'), -1);
    assertJob(job);
    const pending = { site: job.site, id: job.token };
    await saveJson(store(job.id), { ...state, pending });
    job.committing = true;
    try {
      job.progress = { phase: '发布资源与首页', done: 0, count: changes.length };
      for (const [i, item] of changes.entries()) {
        assertJob(job);
        if ((await checkDirectory(job.site)) !== job.identity) throw Error('站点目录已变化。');
        await beforePublish?.(item.name);
        if (item.before || meta.changes[i].paired !== undefined) await saveJson(path.join(job.folder, 'attempt.json'), i);
        // A newly introduced compressed copy must not grant wider read
        // access than the existing source, including after failure recovery.
        const inherit = item.name === item.base ? undefined :
          job.byName.get(item.base)?.before ?? job.groups.get(item.base)?.original;
        await publish(job.site, item, await fileBytes(staged(job, item.slot), item.hash),
          item.before, () => assertJob(job), inherit);
        job.progress.done++;
      }
      job.progress = { phase: '复核文件摘要', done: 0, count: job.files.length + job.generated.length };
      await verifyDependencies(job);
      for (const file of [...job.files, ...job.generated]) {
        assertJob(job);
        const current = await siteEntry(job.site, file.name);
        if (file.keep ? !entryMatches(file.before, current) : current?.hash !== file.hash)
          throw Error('发布后校验失败：' + file.name);
        job.progress.done++;
      }
      const record = {
        id: job.token,
        site: job.site,
        identity: job.identity,
        source: job.source,
        operator: job.owner ? '管理员' : '授权访客',
        createdAt: meta.createdAt,
        count: changes.length,
        kept: job.files.filter(f => f.keep).length,
        generated: job.generated.length,
        replaced: changes.filter((f) => f.before).length,
        size: changes.reduce((n, f) => n + (f.before?.size || 0), 0),
      };
      assertJob(job);
      for (const item of changes) job.owned.set(item.name, item.hash);
      const managed = { ...state.managed, [job.siteKey]: [...job.owned] };
      await saveJson(store(job.id), {
        ...state,
        managed,
        rules,
        pending: null,
        history: [record, ...state.history],
        selected: remember ? { site: job.site, identity: job.identity, revision: job.revision } : state.selected,
      });
      return record;
    } catch (failure) {
      job.progress = { phase: '正在恢复原文件', done: 0, count: changes.length };
      if ((await checkDirectory(job.site)) !== job.identity)
        throw Error('站点身份已变化，请核对保留的备份：' + job.folder);
      await recover(job.folder, meta);
      await saveJson(store(job.id), {
        ...state,
        pending: null,
        history: [
          {
            id: job.token,
            site: job.site,
            identity: job.identity,
            source: job.source,
            operator: job.owner ? '管理员' : '授权访客',
            createdAt: meta.createdAt,
            size: meta.changes.reduce((n, item) => n + (item.before?.size || 0), 0),
            failed: true,
          },
          ...state.history,
        ],
      });
      throw Error(failure.message + '。原覆盖项已恢复，新增文件保留。');
    } finally {
      // Keep originals and the manifest, never discard the recovery record on an error.
      for (const item of changes) await unlink(staged(job, item.slot)).catch(() => {});
    }
  }
  async function rollbackFiles(state, job, id) {
    const history = state.history.filter(
      (row) => row.site === job.site && row.identity === job.identity && !row.failed,
    );
    const end = history.findIndex((row) => row.id === id);
    if (end < 0 || history.slice(0, end + 1).some((b) => b.deleted)) throw Error('所需的备份链不完整。');
    const wanted = new Map(), current = new Map(), introduced = new Set();
    for (const record of history.slice(0, end + 1)) {
      const { folder, meta } = await backupRecord(vault, record.id);
      if (meta.instanceId !== job.id || meta.identity !== job.identity || meta.site !== job.site)
        throw Error('备份不属于该站点。');
      for (const [index, item] of meta.changes.entries()) {
        const name = distPath(item.name);
        if (!current.has(name)) current.set(name, item.hash);
        if (item.before) {
          wanted.set(name, { from: original(folder, index), hash: item.before.hash, size: item.before.size });
          introduced.delete(name);
        } else if (name !== distBase(name)) introduced.add(name);
      }
    }
    // A newer backup of a sidecar added during this chain represents an
    // intermediate release. Rebuild it from the restored original instead.
    for (const name of introduced) if (wanted.has(distBase(name))) wanted.delete(name);
    if (!wanted.size) throw Error('此版本没有被覆盖的旧文件，不会删除新增文件。');
    let total = 0;
    for (const [name, item] of wanted) {
      const slot = job.files.length;
      if ((total += item.size) > distLimits.expanded || slot >= distLimits.entries) throw Error('备份超限。');
      await atomicFile(staged(job, slot), await fileBytes(item.from, item.hash));
      job.files.push({ name, slot, hash: item.hash, size: item.size, complete: true, current: current.get(name) });
    }
  }

  async function request(instance, action, input, options) {
    options.ensureCurrent?.();
    if (options.allowDeploy !== true) throw forbidden('未获准部署。');
    const owner = options.deployOwner === true;
    if (!owner && !options.session) throw forbidden('共享会话无效。');
    if (!owner && ['dist-grant', 'dist-revoke', 'dist-delete', 'dist-protect', 'dist-recover', 'dist-diff', 'dist-rules'].includes(action))
      throw forbidden('仅站点管理员可进行此操作。');
    if (!['any', process.platform].includes(instance.platform)) throw Error('实例与目标操作系统不匹配。');
    const { id } = instance;
    if (!uuid(id)) throw Error('无效实例。');
    if (action === 'dist-status' && jobs.has(input.token)) {
      const job = ownJob(input, instance, options);
      return job.progress || { phase: '等待提交', done: 0, count: job.files.length };
    }
    if (['dist-chunk', 'dist-cancel', 'dist-list'].includes(action)) {
      const job = ownJob(input, instance, options);
      if (busy.has(job.token)) throw Error('部署正在提交。');
      if (action === 'dist-cancel') {
        await discard(job);
        return true;
      }
      if ((await checkDirectory(job.site)) !== job.identity) {
        await discard(job);
        throw Error('站点目录已变化，请重新识别。');
      }
      assertJob(job);
      if (action === 'dist-list') return pageOf(job, input);
      if (job.blocked) throw Error(job.blocked);
      busy.add(job.token);
      try {
        return await chunk(job, input);
      } finally {
        busy.delete(job.token);
        if (job.revoked) await discard(job);
      }
    }
    const scan = await scanHost(instance);
    if (scan.roots?.some((p) => inside(p, vault))) throw Error('部署备份区不得位于网站根目录下。');
    await checkDirectory(vault, true, true);
    const state = await load(id);
    options.ensureCurrent?.();
    if (action === 'dist-targets') {
      const result = await snapshot(state, instance, scan, owner);
      if (options.remoteAdmin === true) result.remoteAdmin = true;
      return result;
    }
    if (action === 'dist-revoke') {
      if (!state.grants.some((grant) => grant.site === input.directory)) throw Error('未找到该目录的部署授权。');
      state.grants = state.grants.filter((g) => g.site !== input.directory);
      await saveJson(store(id), state);
      await invalidateSite(id, path.resolve(input.directory));
      return snapshot(state, instance, scan, owner);
    }
    if (state.pending || state.preparing) {
      const marker = state.pending || state.preparing;
      if (action !== 'dist-recover' || input.directory !== marker.site)
        throw Error('上次部署未完成，请目标机所有者核对并恢复站点。');
      if (
        !uuid(marker.id) ||
        (state.preparing &&
          (state.preparing.id !== marker.id ||
            state.preparing.site !== marker.site ||
            (await checkDirectory(marker.site)) !== state.preparing.identity))
      )
        throw Error('站点身份已变化，请人工检查部署目录与备份。');
      const lock = await infoOf(lockDir(marker.site));
      if (lock) {
        await checkDirectory(lockDir(marker.site));
        if (!(await infoOf(path.join(lockDir(marker.site), digest(marker.id))))?.isDirectory())
          throw Error('站点被其他任务占用，不能自动清理。');
      }
      if (state.pending) {
        const { folder, meta } = await backupRecord(vault, marker.id);
        if (
          meta.instanceId !== id ||
          meta.site !== input.directory ||
          (await checkDirectory(meta.site)) !== meta.identity
        )
          throw Error('目标已变化，请检查备份：' + folder);
        if (!lock) await claim(meta.site, meta.id);
        await recover(folder, meta);
        state.history.unshift({
          id: meta.id,
          site: meta.site,
          identity: meta.identity,
          source: meta.source,
          createdAt: meta.createdAt,
          operator: meta.operator,
          size: meta.changes.reduce((n, item) => n + (item.before?.size || 0), 0),
          failed: true,
        });
      }
      if (lock || state.pending) await releaseLock(marker.site, marker.id);
      await saveJson(store(id), { ...state, pending: null, preparing: null });
      return true;
    }
    if (scan.incomplete || scan.revision !== input.revision) throw Error('配置扫描不完整或已变化，请重新识别。');
    const grant = state.grants.find((g) => g.site === input.directory && g.revision === scan.revision);
    if (!owner && !grant) throw forbidden('目录尚未授权。请目标机所有者先批准此站点。');
    const site = await safeSite(input.directory, instance, config, vault, scan);
    const scope = { ...site, revision: scan.revision, grant: grant?.grant };
    assertAccess(owner, state, scope);
    if (action === 'dist-grant') {
      state.grants = [...state.grants.filter((g) => g.site !== site.site), { ...scope, grant: randomUUID() }];
      await saveJson(store(id), state);
      await invalidateSite(id, path.resolve(input.directory));
      return snapshot(state, instance, scan, owner);
    }
    const history = state.history.filter((row) => row.site === site.site && row.identity === site.identity);
    if (action === 'dist-history')
      return history.map((item) => ({ ...item, location: owner ? path.join(vault, item.id) : undefined }));
    if (action === 'dist-status') {
      const found = history.find((row) => row.id === input.token);
      if (!found) throw Error('尚无完成记录，请核对部署历史，勿重复提交。');
      return found;
    }
    if (action === 'dist-protect' || action === 'dist-delete') {
      const item = history.find((row) => row.id === input.backup);
      if (!item || item.deleted || !uuid(item.id)) throw Error('备份记录已失效。');
      if (action === 'dist-protect') item.protected = input.protect === true;
      else {
        if (
          item.protected ||
          item === history.find((row) => !row.failed) ||
          item !== history.filter((row) => !row.deleted).at(-1)
        )
          throw Error('只能删除最早的未保护备份，必须保留最新正常版本。');
        const { folder, meta } = await backupRecord(vault, item.id);
        if (meta.instanceId !== id || meta.site !== site.site || meta.identity !== site.identity)
          throw Error('备份目标不一致。');
        item.deleted = true;
        await saveJson(store(id), state);
        await rm(folder, { recursive: true, force: false });
        return true;
      }
      await saveJson(store(id), state);
      return true;
    }
    if (['dist-select', 'dist-diff', 'dist-rules'].includes(action)) {
      const job = ownJob(input, instance, options);
      if (!job.selection || job.plan !== input.plan || job.site !== site.site || job.identity !== site.identity
        || job.revision !== scan.revision || busy.has(job.token)) throw Error('请选择当前部署预览。');
      assertAccess(owner, state, job);
      busy.add(job.token);
      try {
        assertJob(job);
        if (action === 'dist-diff') return await readComparison(job, input.slot);
        if (action === 'dist-rules') {
          if (job.started || (job.blocked && input.rules === 'save') || !['save', 'clear'].includes(input.rules)) throw Error('当前不能更新保留规则。');
          state.rules = updatedRules(job, state, input.rules);
          await saveJson(store(id), state);
          job.savedRules = state.rules[job.siteKey];
          return { saved: !!job.savedRules };
        }
        changeSelection(job, input.change);
        const result = await summarize(job, input);
        assertJob(job);
        return result;
      } finally {
        busy.delete(job.token);
        if (job.revoked) await discard(job);
      }
    }
    if (action === 'dist-commit') {
      const job = ownJob(input, instance, options);
      if (
        job.plan !== input.plan ||
        !job.plan ||
        job.identity !== site.identity ||
        job.site !== site.site ||
        job.revision !== scan.revision ||
        input.confirm !== true
      )
        throw Error('请重新核对部署预览。');
      if (job.blocked) throw Error(job.blocked);
      const rules = updatedRules(job, state, input.rules);
      if (job.takeover.length) {
        const accepted = new Set(Array.isArray(input.takeover) ? input.takeover : []);
        if (job.takeover.some((index) => !accepted.has(index))) throw Error('请逐项确认接管非受管文件。');
      }
      assertAccess(owner, state, job);
      busy.add(job.token);
      try {
        return await siteLock(job, state, () => commit(job, state, instance, input.remember === true, rules));
      } finally {
        busy.delete(job.token);
        await discard(job);
      }
    }
    if (!['dist-plan', 'dist-rollback'].includes(action)) throw Error('未知前端部署操作。');
    if (jobs.size >= 8 || [...jobs.values()].some((job) => overlaps(job.site, site.site)))
      throw Error('目标有未完成的部署，请先完成或取消。');
    const token = randomUUID(),
      folder = path.join(vault, token);
    const rollback = action === 'dist-rollback';
    const siteKey = digest(key(site.site) + site.identity);
    const owned = new Map(state.managed?.[siteKey] || state.managed?.[digest(site.site + site.identity)] || []);
    const job = {
      ...scope,
      owned,
      siteKey,
      selection: !rollback && input.selectionVersion === 1,
      references: rollback ? new Set() : checkReferences(input),
      savedRules: rollback ? undefined : state.rules?.[siteKey],
      id,
      session: options.session,
      ensureCurrent: options.ensureCurrent,
      owner,
      token,
      folder,
      files: [],
      rollback,
      source: rollback ? '回滚 ' + input.backup : String(input.source || 'dist').slice(0, 180),
    };
    await mkdir(folder, { mode: 0o700 });
    jobs.set(token, job);
    busy.add(token);
    try {
      if (rollback) await rollbackFiles(state, job, input.backup);
      else {
        validateDistFiles(input.files);
        job.files = input.files.map(({ name, size, hash }, slot) => {
          if (!plain(hash)) throw Error('文件摘要无效。');
          return { name, size, hash, slot };
        });
      }
      job.byName = new Map(job.files.map((f) => [f.name, f]));
      const summary = await prepare(job, rollback);
      assertJob(job);
      touch(job);
      return summary;
    } catch (e) {
      await discard(job);
      throw e;
    } finally {
      busy.delete(token);
    }
  }

  return { request, assertEditable, release, close: () => Promise.all([...jobs.values()].map(discard)) };
}
