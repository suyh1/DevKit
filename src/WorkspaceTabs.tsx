import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import ActionPopover from './ActionPopover';
import { List, X } from 'lucide-react';
import { MotionGroup, useMotionList } from './Motion';
import { workspaceModules, type WorkspaceModuleId } from './catalog';
import { workspaceModuleNav } from './ui';
import { entryRoute, workspaceAddress } from './entry-routes';

type SharedTab = { id: WorkspaceModuleId; hash: string };
export function useSharedTabs() {
  const [entries, setEntries] = useState<SharedTab[]>([]);
  function open(id: WorkspaceModuleId, hash = '#' + id) {
    const key = workspaceAddress(id);
    if (key !== id && (hash === '#' + id || hash.startsWith('#' + id + '/')))
      hash = '#' + key + hash.slice(id.length+1);
    id = key;
    setEntries(previous => {
      const existing = previous.find(entry => entry.id === id);
      if (!existing) return [...previous, { id, hash }];
      return existing.hash === hash ? previous : previous.map(entry => entry === existing ? { id, hash } : entry);
    });
  }
  return {
    entries: entries.map(entry => ({...entry,id:entryRoute(entry.id)})), open,
    close: (id: WorkspaceModuleId) => setEntries(previous => previous.filter(entry => entry.id !== workspaceAddress(id))),
    reset: () => setEntries([]),
  };
}

export type WorkspaceTab = {
  id: string; name: string; icon: ReactNode; select: () => void; close?: () => void;
  closeLabel?: string; status?: string; indicator?: ReactNode; panel: string;
};

export function sharedTab(entry: SharedTab, select: () => void, close?: () => void): WorkspaceTab {
  const { Icon } = workspaceModuleNav[entry.id];
  return { id: entry.id, name: workspaceModules.find(item => item.id === entry.id)!.name,
    panel: 'panel-' + entry.id, icon: <Icon size={14} />, select, close };
}

export default function WorkspaceTabs({ items, active, label, onEmpty, fallbackFocus }: {
  items: WorkspaceTab[]; active?: string | null; label: string; onEmpty?: () => void; fallbackFocus: () => HTMLElement | null;
}) {
  const list = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const signature = items.map(item => item.id).join('|');
  useMotionList(list, signature);
  useLayoutEffect(() => {
    const container = strip.current, row = list.current;
    if (!container || !row) return;
    const tabs = [...row.querySelectorAll<HTMLElement>(':scope > .task-tab')];
    const measure = () => {
      const gap = parseFloat(getComputedStyle(row).columnGap);
      const width = tabs.reduce((total, tab) => total + tab.offsetWidth, gap * Math.max(0, tabs.length - 1));
      setOverflow(width > container.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    tabs.forEach(tab => observer.observe(tab));
    return () => observer.disconnect();
  }, [signature]);
  useEffect(() => {
    const tab = list.current?.querySelector<HTMLElement>('[aria-selected=true]');
    tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);

  function close(index: number) {
    const item = items[index];
    if (!item.close) return;
    const hasFocus = document.getElementById('tab-' + item.id)?.parentElement?.contains(document.activeElement);
    const adjacent = items[index + 1] ?? items[index - 1];
    item.close();
    if (item.id === active) {
      if (adjacent) adjacent.select();
      else onEmpty?.();
    }
    if (hasFocus) requestAnimationFrame(() => {
      (document.getElementById('tab-' + (item.id === active ? adjacent?.id : active)) ?? fallbackFocus())?.focus({ preventScroll: true });
    });
  }
  return <div className="workspace-tabs-group" ref={strip}><MotionGroup className="task-tabs" role="tablist" aria-label={label} groupRef={list}>
    {items.map((item, index) => {
      const selected = item.id === active;
      return <div key={item.id} data-motion-key={item.id} data-status={item.status} className={'task-tab' + (selected ? ' selected' : '')}
        onAuxClick={event => { if (event.button === 1) { event.preventDefault(); close(index); } }}>
        <button type="button" role="tab" id={'tab-' + item.id} title={item.name} aria-controls={item.panel} aria-selected={selected}
          tabIndex={selected || (!active && index === 0) ? 0 : -1} onClick={() => { if (!selected) item.select(); }}
          onKeyDown={event => {
            if (event.key === 'Delete') { event.preventDefault(); close(index); return; }
            let next;
            if (event.key === 'Home') next = items[0];
            else if (event.key === 'End') next = items[items.length - 1];
            else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next = items[(index + (event.key === 'ArrowLeft' ? -1 : 1) + items.length) % items.length];
            else return;
            event.preventDefault();
            if (next.id !== active) next.select();
            document.getElementById('tab-' + next.id)?.focus();
          }}>{item.icon}<span title={item.name}>{item.name}</span>{item.indicator}</button>
        {item.close && <button type="button" className="tab-close" tabIndex={selected ? 0 : -1}
          aria-label={item.closeLabel ?? '关闭' + item.name + '标签'} onClick={() => close(index)}><X size={12} /></button>}
      </div>;
    })}
  </MotionGroup>
    {overflow && <ActionPopover className="open-tabs-menu" label="所有已打开的标签" triggerClassName="icon-button" trigger={<List size={16} />}>
      {items.map(item => <button key={item.id} aria-current={item.id === active ? 'page' : undefined} onClick={() => {
        if (item.id !== active) item.select();
        document.getElementById('tab-' + item.id)?.focus();
      }}>{item.icon}<span>{item.name}</span></button>)}
    </ActionPopover>}
  </div>;
}
