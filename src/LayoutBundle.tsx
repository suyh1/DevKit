import { useState } from 'react';
import type { Layout } from './AppearanceExtensions';
import { titles } from './layout-selection';

export function LayoutBundle({ entries, active, disabled, onPreview }: {
  entries: Layout[];
  active: (slot: string) => Layout[];
  disabled: boolean;
  onPreview: (chosen: Layout[]) => void;
}) {
  const [selected, setSelected] = useState(() => {
    const initial = new Set<string>();
    const occupied = new Set(entries.filter(entry => active(entry.slot).includes(entry)).map(entry => entry.slot));
    for (const entry of entries) {
      if (entry.read || active(entry.slot).includes(entry)) continue;
      if (entry.mode === 'replace' && occupied.has(entry.slot)) continue;
      initial.add(entry.key);
      occupied.add(entry.slot);
    }
    return initial;
  });
  const chosen = entries.filter(e => selected.has(e.key) && !active(e.slot).includes(e));
  function toggle(entry: Layout) {
    const next = new Set(selected);
    if (!next.delete(entry.key)) {
      if (entry.mode === 'replace') {
        for (const other of entries) if (other.slot === entry.slot) next.delete(other.key);
      }
      next.add(entry.key);
    }
    setSelected(next);
  }
  return <details className="layout-bundle">
    <summary>组合试用 · {entries[0].packageName}</summary>
    <p>只更改勾选的区域。试用期间可随时取消。</p>
    <div className="layout-proposals">
      {entries.map(entry => {
        const current = active(entry.slot);
        const enabled = current.includes(entry);
        return <label key={entry.key}>
          <input type="checkbox" data-proposal={entry.id} checked={!enabled && selected.has(entry.key)}
            disabled={enabled || disabled} onChange={() => toggle(entry)} />
          <span><strong>{titles[entry.slot]}</strong>
            <small>当前 · {current.map(item => item.name).join('、') || '基础' + titles[entry.slot]}</small>
            <span>{enabled ? '已启用' : entry.mode === 'replace' ? '替换为' : '添加'} · {entry.name}</span>
            {entry.read && <small>需授权读取{entry.read === 'history' ? '最近使用' : '收藏'}的工具名称</small>}
          </span>
        </label>;
      })}
    </div>
    <button type="button" className="secondary-button" disabled={disabled || !chosen.length}
      onClick={() => onPreview(chosen)}>试用所选布局（{chosen.length} 项）</button>
  </details>;
}
