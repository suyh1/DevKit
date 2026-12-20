import { useEffect, useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { compareRestoredPlugins, type PluginComparison } from '../shared/plugin-recovery.mjs';
import { refreshOfficialPlugins, useOfficialPlugins, type PluginView } from './official-plugins';
import type { ConfigPluginSnapshot } from './project-api';

const issues = {
  review: '原安装需核对', missing: '未安装', unknown: '未收录', incompatible: '不兼容',
  version: '版本不同', state: '启停不同', matched: '一致',
} satisfies Record<PluginComparison['issue'], string>;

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
    const guide = plugin.installedGuide ?? plugin.configGuide;
    const notice = [plugin.service?.consent?.enable, ...(guide ?? []).map(entry => entry.restoreNotice)].filter(Boolean).join(' ');
    if (notice) notices.set(plugin.id, plugin.name + ' · ' + notice);
  }
  return <span className="config-plugin-review" role="group" aria-label={title}>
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
          <span hidden={!expanded} id={listId} role="list" aria-label="插件差异" tabIndex={0} className="config-plugin-list">
            {expanded && differences.map((row, index) => <span role="listitem" key={row.id + '-' + index} data-restore-plugin={row.id} data-issue={row.issue}>
              <span className="config-plugin-heading"><strong>{row.name}</strong><span>{issues[row.issue]}</span></span>
              <span>{row.detail}</span>
              {notices.has(row.id) && <span>{notices.get(row.id)}</span>}
              {onOpen && row.issue !== 'unknown' && <span className="config-plugin-actions">
                <button type="button" className="text-button" data-plugin-source="catalog" aria-label={'查看在线库中的' + row.name} onClick={() => onOpen(row.id, 'catalog')}>查看在线库</button>
                <button type="button" className="text-button" data-plugin-source="offline" aria-label={'查看离线库中的' + row.name} onClick={() => onOpen(row.id, 'offline')}>查看离线库</button>
                <button type="button" className="text-button" data-plugin-source="lan" aria-label={'查看局域网库中的' + row.name} onClick={() => onOpen(row.id, 'lan')}>查看局域网库</button>
              </span>}
            </span>)}
          </span>
        </>}
      </>}
  </span>;
}
