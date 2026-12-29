import { createTwoFilesPatch } from 'diff';
import { nginxRequest, type NginxInstance, type NginxReview, type NginxState } from './nginx-api';
import { remoteAccess } from './workspace-remote';

export const reportScopes = { summary: '影响摘要', diff: '变更差异', full: '完整配置' } as const;
export type ReportScope = keyof typeof reportScopes;
export type Review = {
  instance: NginxInstance;
  apply?: boolean;
  date?: string;
  title: string;
  data: NginxReview;
  files: { path: string; before: string; after: string; conflict: boolean }[];
};

// The existing Nginx read grant covers documents, review and backup-files.
// Editing and operating instances are independent rights.
export function canReadReview() {
  const access = remoteAccess();
  return access ? !access.services || access.services.nginx?.enabled === true : !!window.devkitNginx;
}

export function requireReviewAccess() {
  if (!canReadReview()) throw new Error('已失去查看 Nginx 配置的权限，请重新核对访问范围。');
}

export async function verifyReviewTarget(instance: NginxInstance, signal: AbortSignal) {
  requireReviewAccess();
  if (!instance.hostId && !remoteAccess()) return;
  // Recheck access without requesting any file bodies. An offline host can
  // return a cached inventory and a failed group, which cannot grant access.
  const state = await nginxRequest<NginxState>('get', instance.hostId
    ? { scope: 'inventory-host', hostId: instance.hostId } : { scope: 'inventory-local' }, signal);
  signal.throwIfAborted();
  requireReviewAccess();
  const group = state.groups?.find(group => group.id === (instance.hostId || ''));
  const current = state.instances.find(item => item.id === instance.id);
  if (group?.error || group?.phase === 'failed' || !current || current.main !== instance.main ||
      current.name !== instance.name || JSON.stringify(current.files) !== JSON.stringify(instance.files)) {
    throw new Error('无法确认实例或文件访问范围。请刷新实例后重新审阅。');
  }
}

export function reviewManifest(review: Review) {
  const changed = new Set(review.files.map(item => item.path));
  const disk = review.data.files.map(file => file.path);
  const unchanged = disk.filter(path => !changed.has(path));
  const references = review.data.impacts.flatMap(item => item.references.flatMap(ref => [ref.from, ref.to]));
  const paths = new Set([...disk, ...changed, ...references, ...review.data.impacts.flatMap(item => item.files)]);
  const labels = new Map<string, string>();
  const names = new Map<string, number>();
  // Do not fall back to absolute paths when suffixes collide across drives.
  for (const path of paths) {
    const name = path.split(/[\\/]/).at(-1) || '配置文件';
    const count = (names.get(name) || 0) + 1;
    names.set(name, count);
    labels.set(path, count === 1 ? name : name + '（' + count + '）');
  }
  const label = (path: string) => labels.get(path)!;
  return {
    label,
    changed: [...changed].map(label),
    unchanged: unchanged.map(label),
    complete: disk.length === 1 + review.instance.files.length && [...changed].every(path => disk.includes(path)),
  };
}

function changedLines(name: string, before: string, after: string) {
  const patch = createTwoFilesPatch(name, name, before, after, '', '', { context: 0, timeout: 300, maxEditLength: 10000 });
  if (patch === undefined) throw new Error('变更过大，无法生成完整差异。请缩小变更范围或仅导出影响摘要。');
  return patch;
}

export function reviewReport(review: Review, scope: ReportScope, fullConfirmed: boolean) {
  requireReviewAccess();
  const { label, changed, unchanged, complete } = reviewManifest(review);
  const summary = {
    范围: reportScopes[scope],
    实例: review.instance.name,
    对比: review.date ? '备份 → 当前磁盘' : '当前磁盘 → 草稿',
    变更文件数: changed.length,
    变更文件: changed,
    未修改文件: unchanged,
    审阅状态: review.files.some(item => item.conflict) ? '存在冲突，需核对' : changed.length ? '待核对变更' : '无变更',
    扫描提示数: review.data.warnings.length,
    引用关系: review.data.impacts.map(item => ({
      实例: item.name,
      涉及变更: item.files.some(path => review.files.some(file => file.path === path)),
      文件: item.files.map(label),
      引用: item.references.map(ref => ({ 来源: label(ref.from), 目标: label(ref.to), 行号: ref.line })),
    })),
  };
  if (scope === 'summary') return summary;
  if (scope === 'diff') {
    if (!changed.length) throw new Error('没有变更可导出。');
    if (review.files.some(file => !review.data.files.some(item => item.path === file.path)))
      throw new Error('部分磁盘文件不可读取，请重新审阅后导出差异。');
    return {
      ...summary,
      差异: review.files.map(file => changedLines(label(file.path), file.before, file.after)),
    };
  }
  if (!fullConfirmed || !complete) throw new Error('请核对全部文件并明确确认导出完整配置。');
  return {
    ...summary,
    当前磁盘: review.data.files.map(file => ({ 文件: label(file.path), 正文: file.content })),
    [review.date ? '变更文件备份' : '变更文件草稿']: review.files.map(file => ({
      文件: label(file.path), 正文: review.date ? file.before : file.after,
    })),
  };
}
