import { saveDirectoryPosition } from './surface-layout';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LayoutGrid, ChevronDown, ChevronRight, ListOrdered, Pin, Search, Clock3 } from 'lucide-react';
import { defaultPinnedSharedModules, sharedGroupFor, sharedModuleGroups } from './catalog';
import type { WorkspaceModule, WorkspaceModuleId } from './catalog';
import SegmentedControl from './SegmentedControl';
import { workspaceModuleNav } from './ui';
import './shared-navigation.css';

export default function SharedWorkspaceNavigation({
  page, onChoose, modules, pinned = defaultPinnedSharedModules, recent = [], view = 'grouped',
  onViewChange, onTogglePin, onEditOrder,
}: {
  page: string;
  onChoose: (id: WorkspaceModuleId) => void;
  modules: WorkspaceModule[];
  pinned?: readonly WorkspaceModuleId[];
  recent?: readonly WorkspaceModuleId[];
  view?: 'grouped' | 'custom';
  onViewChange?: (next: 'grouped' | 'custom') => void;
  onTogglePin?: (id: WorkspaceModuleId) => void;
  onEditOrder: (trigger: HTMLButtonElement, resume: (id?: string) => void) => void;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null), searchInput = useRef<HTMLInputElement>(null);
  const selected = modules.some(item => item.id === page);
  useEffect(() => { setOpen(false); }, [page]);
  function show() { setFilter(''); setOpen(true); }
  function close(focus = false) { setOpen(false); if (focus) trigger.current?.focus({ preventScroll: true }); }
  function openSort() {
    const anchor = trigger.current;
    if (!anchor) return;
    const resume = saveDirectoryPosition(panel, () => setOpen(true));
    close();
    onEditOrder(anchor, resume);
  }

  const byId = useMemo(() => new Map(modules.map(m => [m.id, m])), [modules]);
  const shortcuts = useMemo(() => {
    const pinnedList = pinned.map(id => byId.get(id)).filter((m): m is WorkspaceModule => !!m).slice(0, 5);
    const base = pinnedList.length ? pinnedList : modules.slice(0, 4);
    const activeMod = byId.get(page as WorkspaceModuleId);
    return activeMod && !base.some(m => m.id === activeMod.id) ? [...base, activeMod] : base;
  }, [modules, pinned, page]);

  useLayoutEffect(() => {
    const surface = panel.current, anchor = trigger.current;
    if (!open || !surface || !anchor) return;
    surface.showPopover();
    const place = () => {
      const rect = anchor.getBoundingClientRect(), width = Math.min(420, innerWidth - 24);
      Object.assign(surface.style, {
        width: `${width}px`,
        left: `${Math.max(12, Math.min(rect.left, innerWidth - width - 12))}px`,
        top: `${Math.max(12, Math.min(rect.bottom + 8, innerHeight - surface.offsetHeight - 12))}px`,
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(surface);
    window.addEventListener('resize', place);
    searchInput.current?.focus({ preventScroll: true });
    return () => { observer.disconnect(); window.removeEventListener('resize', place); };
  }, [open]);

  const q = filter.trim().toLowerCase();
  const visible = q
    ? modules.filter(item => `${item.name} ${item.id} ${sharedGroupFor(item.id).name} ${workspaceModuleNav[item.id].hint}`.toLowerCase().includes(q))
    : modules;
  const pinnedModules = pinned
    .map(id => byId.get(id))
    .filter((m): m is WorkspaceModule => !!m);
  const recentModules = recent
    .filter(id => id !== page && !pinned.includes(id))
    .map(id => byId.get(id))
    .filter((m): m is WorkspaceModule => !!m)
    .slice(0, 4);

  const renderRow = (item: WorkspaceModule) => {
    const { Icon, hint } = workspaceModuleNav[item.id];
    const isPinned = pinned.includes(item.id);
    return <div key={item.id} className="shared-nav-row">
      <button className="shared-nav-item" data-workspace={item.id} role="menuitem" aria-current={page === item.id ? 'page' : undefined}
        onClick={() => { close(true); onChoose(item.id); }}>
        <span className="shared-item-icon"><Icon size={15} /></span>
        <span><strong>{item.name}</strong><small>{hint}</small></span>
      </button>
      {onTogglePin && <button type="button" className={`icon-button shared-pin-btn ${isPinned ? 'is-pinned' : ''}`}
        title={isPinned ? '取消置顶' : '置顶到常用区'} aria-label={`${isPinned ? '取消置顶' : '置顶'}${item.name}`}
        aria-pressed={isPinned} onClick={() => onTogglePin(item.id)}>
        <Pin size={13} fill={isPinned ? 'currentColor' : 'none'} />
      </button>}
    </div>;
  };

  return <div className="shared-navigation">
    <nav className="shared-shortcuts" aria-label="常用共享栏目">
      {shortcuts.map(item => {
        const { Icon } = workspaceModuleNav[item.id];
        return <button key={item.id} aria-label={item.name} title={item.name} aria-current={page === item.id ? 'page' : undefined} onClick={() => onChoose(item.id)}>
          <Icon size={15} />{page === item.id && <span>{item.name}</span>}
        </button>;
      })}
    </nav>
    <button ref={trigger} className="shared-nav-trigger" aria-label="全部共享栏目" aria-haspopup="menu" aria-expanded={open}
      aria-controls={open ? 'shared-workspace-menu' : undefined} aria-current={selected ? 'page' : undefined}
      onClick={() => open ? close(true) : show()} onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); show(); } }}>
      <LayoutGrid size={14} /><span>共享栏目</span><small className="shared-nav-count">{modules.length}</small><ChevronDown className="shared-nav-chevron" size={12} />
    </button>
    {open && createPortal(<div ref={panel} id="shared-workspace-menu" className="shared-nav-panel" popover="auto" role="menu" aria-label="共享栏目"
      onToggle={event => { if ((event.nativeEvent as ToggleEvent).newState === 'closed') close(); }}
      onKeyDown={event => {
        if (event.defaultPrevented || event.nativeEvent.isComposing) return;
        const items = [...panel.current!.querySelectorAll<HTMLButtonElement>('[role=menuitem]')].filter(el => el.getClientRects().length), index = items.indexOf(document.activeElement as HTMLButtonElement);
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
        else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) && document.activeElement !== searchInput.current) {
          event.preventDefault();
          items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length]?.focus();
        }
      }}>
      <header>
        <span>共享栏目 <small>{visible.length} 个{q ? '匹配' : '栏目'}</small></span>
        <button className="shared-sort-action" aria-haspopup="dialog" onClick={openSort}><ListOrdered size={15} />排序与置顶</button>
      </header>
      <div className="shared-panel-toolbar">
        <div className="shared-panel-search">
          <Search size={14} aria-hidden="true" />
          <input ref={searchInput} type="search" value={filter} onChange={e => setFilter(e.target.value)}
            placeholder="搜索栏目名称、分组或用途…" aria-label="搜索共享栏目"
            onKeyDown={e => { if (!e.nativeEvent.isComposing && e.key === 'ArrowDown') { e.preventDefault(); panel.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus(); } }} />
        </div>
        {onViewChange && !q && (
          <SegmentedControl label="共享栏目展示方式" value={view}
            options={[{ value: 'grouped', label: '按分组展示' }, { value: 'custom', label: '自定义顺序' }]}
            onChange={v => onViewChange(v as 'grouped' | 'custom')} />
        )}
      </div>
      <div className="shared-panel-scroll">
        {!q && (
          <section className="shared-pinned-section" aria-label="常用置顶栏目">
            <div className="shared-section-head">
              <span className="shared-section-title">
                <Pin size={13} fill="currentColor" aria-hidden="true" />
                <span>常用置顶</span>
                <span className="shared-section-badge">{pinnedModules.length} / 10</span>
              </span>
              <button type="button" className="shared-section-action" onClick={openSort}>管理</button>
            </div>
            {pinnedModules.length ? (
              <div className="shared-pinned-grid">
                {pinnedModules.map(item => {
                  const { Icon } = workspaceModuleNav[item.id];
                  const group = sharedGroupFor(item.id);
                  return <button key={item.id} role="menuitem" title={`${item.name} · ${group.name}`} className={`shared-pinned-tile ${page === item.id ? 'active' : ''}`}
                    aria-current={page === item.id ? 'page' : undefined} onClick={() => { close(true); onChoose(item.id); }}>
                    <span className="shared-pinned-icon"><Icon size={15} /></span>
                    <span className="shared-pinned-copy"><strong>{item.name}</strong></span><Pin size={14} fill="currentColor" aria-hidden="true" />
                  </button>;
                })}
              </div>
            ) : (
              <p className="shared-pinned-empty">点击下方任意栏目的图钉，即可固定到此处快速直达。</p>
            )}
          </section>
        )}
        {!q && recentModules.length > 0 && (
          <div className="shared-recent-block">
            <div className="shared-section-head">
              <span className="shared-section-title"><Clock3 size={12} aria-hidden="true" /><span>最近访问</span></span>
            </div>
            <div className="shared-chip-grid">
              {recentModules.map(item => {
                const { Icon } = workspaceModuleNav[item.id];
                return <button key={item.id} role="menuitem" className="shared-chip"
                  onClick={() => { close(true); onChoose(item.id); }}>
                  <Icon size={13} /><span>{item.name}</span>
                </button>;
              })}
            </div>
          </div>
        )}
        {!visible.length ? <p className="category-filter-empty">没有匹配的共享栏目</p> : (view === 'grouped' && !q) ? (
          sharedModuleGroups.map(group => {
            const groupItems = visible.filter(m => (group.ids as readonly string[]).includes(m.id));
            if (!groupItems.length) return null;
            return <details key={group.id} data-group={group.id} className="shared-group-details" open>
              <summary>
                <span className="shared-group-title"><span className="shared-group-dot" aria-hidden="true" /><span>{group.name}</span></span>
                <span className="shared-group-meta"><small>{groupItems.length}</small><ChevronRight size={13} className="shared-group-chevron" aria-hidden="true" /></span>
              </summary>
              <div className="shared-group-section">{groupItems.map(renderRow)}</div>
            </details>;
          })
        ) : <div className="shared-group-section">{visible.map(renderRow)}</div>}
      </div>
    </div>, document.body)}
  </div>;
}
