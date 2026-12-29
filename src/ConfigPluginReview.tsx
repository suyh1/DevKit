import { useEffect, useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { compareRestoredPlugins, type PluginComparison } from '../shared/plugin-recovery.mjs';
import { refreshOfficialPlugins, useOfficialPlugins, type PluginView } from './official-plugins';
import type { ConfigPluginSnapshot } from './project-api';

const issues = {
  review: '原安装需核对', missing: '未安装', unknown: '未收录', incompatible: '不兼容',
  version: '版本不同', state: '启停不同', matched: '一致',
} satisfies Record<PluginComparison['issue'], string>;

function ReviewRows<T>({ rows, label, render, id }: {
  rows: T[]; label: string; render: (row: T, index: number) => ReactNode; id?: string;
}) {
  const [page, setPage] = useState(0);
  const size = 40, pages = Math.ceil(rows.length / size), current = Math.min(page, pages - 1);
  return <>
    {pages > 1 && <span className="config-plugin-actions" role="group" aria-label={label + '分页'}>
      <button type="button" className="text-button" disabled={!current} onClick={() => setPage(0)}>首页</button>
      <button type="button" className="text-button" disabled={!current} onClick={() => setPage(current - 1)}>上一页</button>
      <span aria-live="polite">{current + 1} / {pages}</span>
      <button type="button" className="text-button" disabled={current + 1 === pages} onClick={() => setPage(current + 1)}>下一页</button>
      <button type="button" className="text-button" disabled={current + 1 === pages} onClick={() => setPage(pages - 1)}>末页</button>
    </span>}
    <span key={current} id={id} role="list" aria-label={label} tabIndex={0} className="config-plugin-list">
      {rows.slice(current * size, (current + 1) * size).map(render)}
    </span>
  </>;
}

function MediaPaths({ rows, title }: { rows: string[]; title: string }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  if (!rows.length) return null;
  if (rows.length === 1) return <span className="confirm-path">{title} <code>{rows[0]}</code></span>;
  return <>
    <button type="button" className="text-button config-plugin-toggle" aria-expanded={expanded} aria-controls={id}
      onClick={() => setExpanded(!expanded)}><ChevronDown size={15} aria-hidden="true" />{title}（{rows.length}）</button>
    {expanded && <ReviewRows rows={rows} label={title} id={id} render={name=>
      <span key={name} role="listitem"><code>{name}</code></span>} />}
  </>;
}

// The confirmation places its detail inside a paragraph, so this review uses
// phrasing content in both the preview and the storage dialog.
export default function ConfigPluginReview({ snapshot, onOpen }: {
  snapshot: ConfigPluginSnapshot;
  onOpen?: (id: string, source: PluginView) => void;
}) {
  const { pluginInventory, pluginWarning } = snapshot;
  const { ready: activeReady, plugins, error } = useOfficialPlugins();
  const pending = plugins.some(p=>p.verificationPending);
  const ready = activeReady && !pending;
  useEffect(() => {
    if (pending && pluginInventory?.length && !error) void refreshOfficialPlugins();
  }, [pending, pluginInventory, error]);
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const rows = ready && !error && pluginInventory ? compareRestoredPlugins(pluginInventory, plugins) : [];
  const differences = rows.filter(row => row.issue !== 'matched');
  const title = onOpen ? '最近恢复的插件清单' : '备份中的插件';
  const actionable = onOpen && differences.some(row => row.issue !== 'unknown');
  const affected = new Set(differences.filter(row => row.issue !== 'unknown').map(row => row.id));
  const notices = new Map<string, string>();
  for (const plugin of plugins) {
    if (!affected.has(plugin.id)) continue;
    const guide = plugin.installedVersion ? plugin.installedGuide : plugin.configGuide;
    const consent = plugin.installedVersion ? plugin.installedConsent : plugin.service?.consent;
    const notice = [consent?.enable, ...(guide ?? []).map(entry => entry.restoreNotice)].filter(Boolean).join(' ');
    if (notice) notices.set(plugin.id, plugin.name + ' · ' + notice);
  }
  return <span className="config-plugin-review" role="group" aria-label={title}>
    <MediaPaths rows={snapshot.offlineLibraries ?? []} title="原位保留的本机离线库" />
    <MediaPaths rows={snapshot.offlineConflicts ?? []} title="跳过的离线插件或冲突路径" />
    {!!snapshot.offlineConflicts?.length && <span>跳过的文件保留在原始备份中。需要其中的插件时，请另行核对并导入。</span>}
    <strong>{title}</strong>
    {pluginWarning && <span role="status">{pluginWarning}</span>}
    {!pluginInventory ? !pluginWarning && <span>此备份没有插件清单。旧版备份可能未记录插件，请在官方插件页核对所需插件。</span>
      : !pluginInventory.length ? <span>备份中未记录已安装的插件。</span>
      : error ? <span role="alert">无法核对本机插件。{error} <button type="button" className="text-button" onClick={() => void refreshOfficialPlugins()}>重试核对</button></span>
      : !ready ? <span>正在核对本机插件…</span>
      : <>
        <span className="config-plugin-counts">共 {rows.length} 项
          {Object.entries(issues).map(([issue, label]) => {
            const count = rows.filter(row => row.issue === issue).length;
            return count ? <span key={issue}>{label} {count}</span> : null;
          })}
        </span>
        {actionable && <span>打开插件页后可自行选择是否安装。新安装的普通插件会立即启用。需要单独确认的后台服务请先核对配置。{[...notices].slice(0, 2).map(([id, text]) => <span className="config-restore-notice" key={id}>{text}</span>)}{notices.size > 2 && '其余运行影响可展开差异查看。'}</span>}
        {!!differences.length && <>
          <button type="button" className="text-button config-plugin-toggle" aria-expanded={expanded} aria-controls={listId}
            onClick={() => setExpanded(!expanded)}>
            <ChevronDown size={15} aria-hidden="true" />{expanded ? '收起差异' : '查看差异'}（{differences.length}）
          </button>
          {expanded && <ReviewRows id={listId} label="插件差异" rows={differences}
            render={(row, index) => <span role="listitem" key={row.id + '-' + index} data-restore-plugin={row.id} data-issue={row.issue}>
              <span className="config-plugin-heading"><strong>{row.name}</strong><span>{issues[row.issue]}</span></span>
              <span>{row.detail}</span>
              {notices.has(row.id) && <span>{notices.get(row.id)}</span>}
              {onOpen && row.issue !== 'unknown' && <span className="config-plugin-actions">
                <button type="button" className="text-button" data-plugin-source="catalog" aria-label={'查看在线库中的' + row.name} onClick={() => onOpen(row.id, 'catalog')}>查看在线库</button>
                <button type="button" className="text-button" data-plugin-source="offline" aria-label={'查看离线库中的' + row.name} onClick={() => onOpen(row.id, 'offline')}>查看离线库</button>
                <button type="button" className="text-button" data-plugin-source="lan" aria-label={'查看局域网库中的' + row.name} onClick={() => onOpen(row.id, 'lan')}>查看局域网库</button>
              </span>}
            </span>} />}
        </>}
      </>}
  </span>;
}
