// A selection belongs to a specific preview. Paths in saved rules are never
// interpreted as filesystem input: they only match a validated incoming group.
import { randomUUID } from 'node:crypto';
import { distBase, distLimits, distPath, isDistConfig } from '../shared/nginx-dist.mjs';

export const comparisonLimit = 128 * 1024;
const comparable = (job, file) =>
  job.preserve && job.owner && !job.rollback && file.config && file.before && file.name === file.base &&
  /\.(?:[cm]?js|json|txt|xml)$/i.test(file.name) &&
  file.size <= comparisonLimit && file.before.size <= comparisonLimit;
const needsApproval = (job, item) => item.before && !item.same && job.owned.get(item.name) !== item.before.hash;
const recommend = group => group.config && group.exists;
const insensitive = process.platform === 'win32' || process.platform === 'darwin';
const ruleKey = name => insensitive ? name.toLowerCase() : name;

export function groupFiles(job) {
  job.groups = new Map();
  for (const file of job.files) {
    const base = distBase(file.name);
    const group = job.groups.get(base) || { base, config: isDistConfig(base), exists: false, members: [], extra: [] };
    job.groups.set(base, group);
    group.members.push(file);
    group.changed ||= !file.same;
    group.exists ||= !!file.before;
    file.base = base;
    file.config = group.config;
  }
  // Directory pickers and ZIPs can return arbitrary order. Keep each original
  // next to its variants and preserve slot numbers for uploads and selection.
  const groups = [...job.groups.values()].sort((a, b) =>
    Number(b.changed) - Number(a.changed) || Number(b.exists) - Number(a.exists) ||
    Number(b.config) - Number(a.config) || a.base.localeCompare(b.base));
  job.files = groups.flatMap(group => group.members.sort((a, b) =>
    a.name.length - b.name.length || a.name.localeCompare(b.name)));
}

function applySaved(job) {
  const saved = job.savedRules;
  job.directories = new Set(saved?.directories?.map(ruleKey));
  // Saving a partial bundle must not forget other files at the same site.
  job.unlisted = new Map(saved?.files?.map(([name, keep]) => [ruleKey(name), keep]));
  for (const group of job.groups.values()) {
    const key = ruleKey(group.base);
    group.selected = job.unlisted.get(key) ?? (underDirectory(key, job.directories) || recommend(group));
    job.unlisted.delete(key);
  }
}

function underDirectory(base, directories) {
  for (let i = base.indexOf('/'); i !== -1; i = base.indexOf('/', i + 1))
    if (directories.has(base.slice(0, i + 1))) return true;
  return false;
}

export function initialSelection(job) {
  // Rules are opt-in on every new deployment, even for a remembered site.
  job.preserve = false;
}

// Keep exceptions (including "replace this config") and explicit folder
// choices. Do not freeze normal files that have no special handling.
export function captureRules(job) {
  const files = [...job.unlisted];
  for (const group of job.groups.values()) {
    const base = ruleKey(group.base);
    if (underDirectory(base, job.directories) ? !group.keep : group.keep || group.config && group.exists)
      files.push([base, group.keep]);
  }
  if (files.length > distLimits.entries || job.directories.size > distLimits.entries)
    throw Error('本站保留规则过多，请清理旧规则或取消记住选择。');
  return { directories: [...job.directories], files };
}

export function changeSelection(job, change) {
  if (!job.selection || job.started) throw Error('当前预览不能再更改保留选择，请重新预览。');
  if (typeof change?.preserve === 'boolean') {
    job.preserve = change.preserve;
    if (job.preserve && !job.directories) applySaved(job);
    return;
  }
  if (!job.preserve) throw Error('请先勾选「配置文件保留」。');
  if (change?.preset === 'saved' && job.savedRules) return applySaved(job);
  if (change?.preset === 'recommended') {
    job.directories.clear();
    for (const group of job.groups.values()) group.selected = recommend(group);
    return;
  }
  if (change?.preset === 'keep-configs' || change?.preset === 'replace-configs') {
    for (const group of job.groups.values()) if (group.config) group.selected = change.preset === 'keep-configs';
    return;
  }
  if (typeof change?.keep !== 'boolean') throw Error('请明确选择保留或替换。');
  if (Number.isInteger(change.slot)) {
    const file = job.slots[change.slot];
    if (!file) throw Error('文件不属于本次部署包。');
    job.groups.get(file.base).selected = change.keep;
    return;
  }
  const dir = change.directory;
  if (typeof dir !== 'string' || !dir.endsWith('/') || !job.files.some(f => f.name.startsWith(dir)))
    throw Error('请选择部署包内的目录。');
  const prefix = ruleKey(dir);
  for (const group of job.groups.values()) if (ruleKey(group.base).startsWith(prefix)) group.selected = change.keep;
  for (const saved of job.directories) if (saved.startsWith(prefix)) job.directories.delete(saved);
  for (const saved of job.unlisted.keys()) if (saved.startsWith(prefix)) job.unlisted.delete(saved);
  if (change.keep) job.directories.add(prefix);
}

export function pageOf(job, input) {
  const query = String(input.query || '').trim().toLowerCase().slice(0, 1024);
  const selected = job.files.filter(item => item.name.toLowerCase().includes(query) && (
    !input.filter || input.filter === 'takeover' && item.takeover ||
    input.filter === 'config' && item.config || input.filter === 'keep' && item.keep ||
    !item.keep && (input.filter === 'replace' && item.before && !item.same ||
      input.filter === 'add' && !item.before || input.filter === 'same' && item.same)
  ));
  const start = Math.min(Math.max(0, Math.floor((Number(input.start) || 0) / 50)) * 50,
    Math.floor(Math.max(0, selected.length - 1) / 50) * 50);
  const files = selected.slice(start, start + 50).map(file => {
    const group = job.groups.get(file.base);
    return {
      name: file.name, takeover: file.takeover, slot: file.slot,
      kind: file.keep ? file.before ? '保留' : '跳过' : file.same ? '相同' : file.before ? '覆盖' : '新增',
      size: file.size, same: file.same, keep: file.keep, exists: !!file.before,
      config: file.config, base: file.base, compare: !!comparable(job, file),
      companions: [...group.members, ...group.extra].map(f => f.name).filter(name => name !== file.name),
      regenerate: file.name === file.base && !file.keep ? group.extra.map(f => f.name) : [],
    };
  });
  return { files, count: selected.length, start };
}

export function comparison(job, slot) {
  const file = Number.isInteger(slot) && job.slots[slot];
  if (!job.selection || !file || !comparable(job, file)) throw Error('仅支持对比已存在且不超过 128 KiB 的文本配置。');
  return file;
}

export function checkReferences(input) {
  const checked = (values = []) => {
    if (!Array.isArray(values) || values.length > distLimits.entries) throw Error('首页引用数量超出限制。');
    return values.map(name => {
      if (distPath(name) !== name || !/\.(?:m?js|css)$/i.test(name)) throw Error('首页引用路径无效。');
      return name;
    });
  };
  return new Set([...checked(input.references), ...checked(input.missing)]);
}

export function replan(job, input = {}) {
  let added = 0, replaced = 0, kept = 0, same = 0, configs = 0, skipped = 0, backupSize = 0;
  let bytes = 0, largest = 0, blocked = '';
  const changed = [], takeover = [], generated = [];
  // Keep the chosen settings in this preview while the user switches
  // modes. Only the effective choice may affect staging or publication.
  for (const group of job.groups.values()) group.keep = !!(job.preserve && group.selected);
  const home = job.groups.get('index.html');
  const useIncomingHome = !home?.keep;
  for (const file of job.files) {
    const group = job.groups.get(file.base);
    file.keep = !!group.keep;
    file.takeover = false;
    if (file.config) configs++;
    if (file.keep) {
      kept++;
      if (!file.before) skipped++;
      if (!file.before?.size && (file.name === 'index.html' || useIncomingHome && job.references.has(file.name)))
        blocked ||= '站点缺少有效的首页或首页依赖，请取消保留：' + file.name;
      continue;
    }
    if (!job.rollback && file.name === file.base && !file.before && group.exists &&
        (group.extra.length || group.members.some(item => item.before && !item.same)))
      blocked ||= '线上仅有压缩副本，无法在回滚时还原原文。请勾选「配置文件保留」并保留该组，或先补齐原文：' + file.name;
    if (file.same) { same++; continue; }
    changed.push(file.slot);
    if (file.before) {
      replaced++;
      backupSize += file.before.size;
    } else added++;
    const extra = file.name === file.base ? group.extra : [];
    for (const item of extra) {
      backupSize += item.before.size;
      generated.push(item);
      // Bound generated compression output before any upload is requested.
      bytes += item.limit;
      largest = Math.max(largest, item.limit);
    }
    bytes += file.size;
    largest = Math.max(largest, file.size);
    file.takeover = !job.rollback && !!(needsApproval(job, file) || extra.some(item => needsApproval(job, item)));
    if (file.takeover) takeover.push(file.slot);
  }
  if (backupSize > distLimits.expanded || bytes > distLimits.expanded || changed.length + generated.length > distLimits.entries)
    blocked ||= '部署或备份超限，请缩小范围或选择保留文件。';
  const required = bytes + backupSize + largest + 16 * 1024 ** 2;
  job.plan = randomUUID();
  job.generated = generated;
  job.takeover = takeover;
  const page = pageOf(job, input);
  return {
    token: job.token, plan: job.plan, takeover, directory: job.site, changed, required,
    initial: job.files.some(f => f.name === 'index.html' && !f.before && !f.keep),
    total: job.total, count: job.files.length, files: page.files, matched: page.count, start: page.start,
    added, replaced, kept, same, configs, skipped, generated: generated.length, backupSize, blocked,
    saved: !!job.savedRules, canManage: job.owner, ...(job.selection && { selectionVersion: 1, preserve: job.preserve }),
  };
}
