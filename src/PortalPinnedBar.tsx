import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import ActionPopover from './ActionPopover';
import type { WorkspaceModule, WorkspaceModuleId } from './catalog';
import { workspaceModuleNav } from './ui';

function pinLabel(item: WorkspaceModule) {
  const { Icon } = workspaceModuleNav[item.id];
  return <><Icon size={14} aria-hidden="true" /><span>{item.name}</span></>;
}

const moreLabel = <>更多<ChevronDown size={13} aria-hidden="true" /></>;

export default function PortalPinnedBar({ items, page, navigate }: {
  items: WorkspaceModule[]; page: WorkspaceModuleId; navigate: (page: WorkspaceModuleId) => void;
}) {
  const measure = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState<WorkspaceModuleId[] | null>(null);
  useLayoutEffect(() => {
    const row = measure.current;
    if (!row) return;
    function fit() {
      if (!row) return;
      if (!row.clientWidth) {
        setVisible(null);
        return;
      }
      const children = [...row.children];
      const more = children.pop()!;
      const style = getComputedStyle(row);
      const gap = parseFloat(style.columnGap);
      const room = row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const widths = children.map(child => child.getBoundingClientRect().width);
      let remaining = room;
      if (widths.reduce((sum, width) => sum + width, gap * (items.length - 1)) > room) {
        remaining -= more.getBoundingClientRect().width + gap;
      }
      const next = items.filter((_, index) => {
        if (widths[index] > remaining) return false;
        remaining -= widths[index] + gap;
        return true;
      }).map(item => item.id);
      setVisible(previous => previous?.length === next.length && previous.every((id, i) => id === next[i]) ? previous : next);
    }
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    for (const child of row.children) observer.observe(child);
    return () => observer.disconnect();
  }, [items]);

  const overflow = visible ? items.filter(item => !visible.includes(item.id)) : [];
  function button(item: WorkspaceModule, inBar: boolean) {
    return <button type="button" key={item.id} className={inBar ? 'portal-pin-chip' : undefined}
      aria-current={page === item.id ? 'page' : undefined} title={item.name} onClick={() => navigate(item.id)}>
      {pinLabel(item)}
    </button>;
  }
  return <nav className="portal-pinned-bar" aria-label="常用置顶快捷切换">
    <div ref={measure} className="portal-pin-row portal-pin-measure" aria-hidden="true" inert>
      {items.map(item => <span className="portal-pin-chip" key={item.id}>{pinLabel(item)}</span>)}
      <span className="portal-pin-chip">{moreLabel}</span>
    </div>
    {visible && <div className="portal-pin-row">
      {items.filter(item => visible.includes(item.id)).map(item => button(item, true))}
      {overflow.length > 0 && <ActionPopover className="portal-pin-more" triggerClassName="portal-pin-chip"
        label={`更多置顶栏目（${overflow.length}）`} trigger={moreLabel}>
        {overflow.map(item => button(item, false))}
      </ActionPopover>}
    </div>}
  </nav>;
}
