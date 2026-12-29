import { useEffect, useRef, useState, type ReactNode } from 'react';
import { focusVisible, tabRange, useContentWidth } from './surface-layout';
import './surface-navigation.css';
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
  id: string; name: string; icon: ReactNode; select: () => void; close?: () => void; beforeClose?: () => Promise<boolean>;
  unsaved?: boolean; closeLabel?: string; status?: string; indicator?: ReactNode; panel: string;
};

export function sharedTab(entry: SharedTab, select: () => void, close?: () => void): WorkspaceTab {
  const { Icon } = workspaceModuleNav[entry.id];
  return { id: entry.id, name: workspaceModules.find(item => item.id === entry.id)!.name,
    panel: 'panel-' + entry.id, icon: <Icon size={14} />, select, close };
}

export default function WorkspaceTabs({ showCount, countInStatus, items, active, label, onEmpty, fallbackFocus }: {
  showCount?: boolean; countInStatus?: boolean; items: WorkspaceTab[]; active?: string | null; label: string; onEmpty?: () => void; fallbackFocus: () => HTMLElement | null;
}) {
  const list = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const width = useContentWidth(strip);
  const { start, end, overflow } = tabRange(width, items.length, items.findIndex(item => item.id === active));
  const filter = query.normalize('NFKC').trim().toLowerCase();
  const matches = filter ? items.filter(item => item.name.normalize('NFKC').toLowerCase().includes(filter)) : items;
  function focusTab(id: string) {
    requestAnimationFrame(() => focusVisible(document.getElementById('tab-' + id)));
  }
  const signature = items.map(item => item.id).join('|');
  useMotionList(list, signature);
  useEffect(() => { if (!overflow && !showCount) setQuery(''); }, [overflow, showCount]);
  useEffect(() => {
    const tab = list.current?.querySelector<HTMLElement>('[aria-selected=true]');
    tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);

  async function close(index: number) {
    const item = items[index];
    if (!item.close) return;
    const hasFocus = document.getElementById('tab-' + item.id)?.parentElement?.contains(document.activeElement);
    const adjacent = items[index + 1] ?? items[index - 1];
    if (item.beforeClose && !await item.beforeClose()) return;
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
      return <div key={item.id} hidden={index < start || index >= end} data-motion-key={item.id} data-status={item.status} className={'task-tab' + (selected ? ' selected' : '')}
        onAuxClick={event => { if (event.button === 1) { event.preventDefault(); close(index); } }}>
        <button type="button" role="tab" id={'tab-' + item.id} title={item.name} aria-controls={item.panel} aria-selected={selected}
          tabIndex={selected || (!active && index === 0) ? 0 : -1} onClick={() => { if (!selected || item.status === 'ready') item.select(); }}
          onKeyDown={event => {
            if (event.key === 'Delete') { event.preventDefault(); close(index); return; }
            let next;
            if (event.key === 'Home') next = items[0];
            else if (event.key === 'End') next = items[items.length - 1];
            else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next = items[(index + (event.key === 'ArrowLeft' ? -1 : 1) + items.length) % items.length];
            else return;
            event.preventDefault();
            if (next.id !== active) next.select();
            focusTab(next.id);
          }}>{item.icon}<span title={item.name}>{item.name}</span>{item.indicator}</button>
        {item.close && <button type="button" className="tab-close" tabIndex={selected ? 0 : -1}
          aria-label={item.closeLabel ?? '关闭' + item.name + '标签'} onClick={() => close(index)}><X size={12} /></button>}
      </div>;
    })}
  </MotionGroup>
    {(overflow || showCount) && <ActionPopover className="open-tabs-menu" onDismiss={() => setQuery('')} label="所有已打开的标签" triggerClassName="icon-button" trigger={<><List size={16} /><span>{countInStatus ? '全部标签' : overflow ? '+' + (items.length - (end - start)) : `已打开 ${items.length} 项`}</span></>}>
      <label className="tab-filter">
        <input type="search" aria-label="筛选已打开的标签" placeholder="输入标签名称" value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !['ArrowDown', 'Enter'].includes(event.key)) return;
            event.preventDefault();
            const first = event.currentTarget.closest('.action-popover')?.querySelector<HTMLButtonElement>('button');
            if (event.key === 'Enter') first?.click();
            else first?.focus();
          }} />
        <small role="status">{matches.length} / {items.length}</small>
      </label>
      {!matches.length && <span role="status">没有匹配的标签</span>}
      {matches.map(item => <button key={item.id} aria-current={item.id === active ? 'page' : undefined} onClick={() => {
        if (item.id !== active || item.status === 'ready') item.select();
        setQuery('');
        focusTab(item.id);
      }} title={item.name}>{item.icon}<span>{item.name}</span>{item.unsaved && <small>未保存</small>}{item.indicator}</button>)}
    </ActionPopover>}
  </div>;
}
