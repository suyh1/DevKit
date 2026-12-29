import type { FileShare, PublishedShare } from './planning-share-api';
import type { Sharing } from './project-api';

export const shareStatus = (share: FileShare) => (share.running ? '运行中' : share.enabled ? '启动失败' : '已停止');
type Publication = Pick<Sharing, 'running' | 'services' | 'visitors' | 'allowDefault' | 'hasPassword'>;
export function visitorAvailability(share: FileShare, host?: Publication | null) {
  if (!share.published) return '未发布';
  if (!share.running) return '已设为发布 · 待启动';
  if (!host) return '发布状态待核实';
  if (!host.running) return '工作台共享未开启';
  if (!host.services['file-shares']?.enabled) return '文件共享栏目未开放';
  const assigned = host.visitors?.some(row => row.services['file-shares']?.enabled);
  return assigned || (host.allowDefault !== false && host.hasPassword) ? '获准访客可下载' : '尚未授权访客';
}
export const shareTone = (share: FileShare) => (share.running ? 'done' : share.enabled ? 'late' : 'backlog');
export const scopeLabel = (roots: PublishedShare['roots']) => {
  const folders = roots.filter((root) => root.directory).length;
  return [folders && `${folders} 个文件夹`, roots.length - folders && `${roots.length - folders} 个文件`]
    .filter(Boolean)
    .join(' · ');
};

export const sharesPerPage = 20;
export const emptySearch = { query: '', status: '', scope: '' };
export type ShareSearch = typeof emptySearch;
export function filterShares(shares: FileShare[], { query, status, scope }: ShareSearch) {
  const needle = query.trim().toLowerCase();
  return shares.filter((share) => {
    if (status === 'published' ? !share.published : status && shareTone(share) !== status) return false;
    if ((scope === 'local' && share.lan) || (scope === 'lan' && !share.lan) || (scope === 'private' && share.published))
      return false;
    return (
      !needle ||
      [share.name, String(share.port), ...share.roots.map((root) => root.path)].some((value) =>
        value.toLowerCase().includes(needle),
      )
    );
  });
}

export function localLink(link: string) {
  const host = new URL(link).hostname;
  return host === '127.0.0.1' || host === 'localhost';
}

export function copyAddress(share: FileShare) {
  if (!share.running) return;
  // The first address belongs to the system browser. A LAN recipient needs the interface address.
  return share.lan ? (share.links.find((link) => !localLink(link)) ?? share.links[0]) : share.links[0];
}

export function extendRoots(roots: FileShare['roots'], paths: string[], directory: boolean) {
  const selected = new Set(roots.map((root) => root.path));
  const added = [...new Set(paths)]
    .filter((path) => !selected.has(path))
    .map((path) => ({
      path,
      label: path.split(/[\\/]/).at(-1) || path,
      directory,
    }));
  return { roots: [...roots, ...added].slice(0, 32), omitted: Math.max(roots.length + added.length - 32, 0) };
}
