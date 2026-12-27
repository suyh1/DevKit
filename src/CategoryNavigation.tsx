import { saveDirectoryPosition } from './surface-layout';
import { directoryGroups, directoryMatches, encodingInput, toolPurpose } from './directory-layout';
import { useActiveCatalog } from './active-catalog';
import { MotionPresence, useMotionHeight } from './Motion';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { ArrowLeft, ChevronRight, Clock3, Globe, ListOrdered, Pin, Plus, Search, Star, X } from 'lucide-react';
import { defaultPinnedSharedModules, sharedGroupFor, sharedModuleGroups } from './catalog';
import type { WorkspaceModule, WorkspaceModuleId } from './catalog';
import SegmentedControl from './SegmentedControl';
import type { ToolId } from './tools';
import { categoryIcons, toolIcons, workspaceModuleNav } from './ui';
import type { Task } from './workbench';


export default function CategoryNavigation({
  activeToolId, tasks, narrow, onChoose, favorites = [], onFavorite, page, onChooseWorkspace, dismissKey,
  sharedModules, pinnedShared = defaultPinnedSharedModules, recentShared = [], sharedNavView = 'grouped',
  onSharedNavViewChange, onTogglePinShared, onEditSharedOrder, onBrowse,
}: {
  activeToolId?: ToolId;
  tasks: Task[];
  narrow: boolean;
  onChoose: (id: ToolId, fresh?: boolean) => void;
  favorites?: ToolId[];
  onFavorite?: (id: ToolId) => void;
  page: string;
  onChooseWorkspace: (id: WorkspaceModuleId) => void;
  sharedModules: WorkspaceModule[];
  pinnedShared?: readonly WorkspaceModuleId[];
  recentShared?: readonly WorkspaceModuleId[];
  sharedNavView?: 'grouped' | 'custom';
  onSharedNavViewChange?: (view: 'grouped' | 'custom') => void;
  onTogglePinShared?: (id: WorkspaceModuleId) => void;
  onEditSharedOrder: (trigger: HTMLButtonElement, resume: (id?: string) => void) => void;
  onBrowse: () => void;
  dismissKey?: string;
}) {
  const { tools, categories } = useActiveCatalog();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [includeIndirect, setIncludeIndirect] = useState(false);
  const root = useRef<HTMLDivElement>(null), panel = useRef<HTMLElement>(null), filterInput = useRef<HTMLInputElement>(null);
  const triggers = useRef(new Map<string, HTMLButtonElement>());
  const restoreFocusTo = useRef<string | null>(null);
  const lastSharedRow = useRef<WorkspaceModuleId | null>(null);
  const shared = openKey === 'shared';
  const category = categories.find(item => item.key === openKey);
  const selectedCategory = tools.find(tool => tool.id === activeToolId)?.category;
  const selectedWorkspace = sharedModules.find(item => item.id === page);
  const groupedTools = category ? category.ids.map(id => tools.find(tool => tool.id === id)!) : [];
  const normalizedFilter = filter.trim().toLowerCase();
  const { primary, all } = directoryMatches(category?.key ?? '', groupedTools, normalizedFilter);
  const visibleTools = includeIndirect ? all : primary;
  const visibleShared = normalizedFilter
    ? sharedModules.filter(item => `${item.name} ${item.id} ${sharedGroupFor(item.id).name} ${workspaceModuleNav[item.id].hint}`.toLowerCase().includes(normalizedFilter))
    : sharedModules;
  const pinnedList = pinnedShared
    .map(id => sharedModules.find(item => item.id === id))
    .filter((item): item is WorkspaceModule => !!item);
  const recentList = recentShared
    .filter(id => id !== page && !pinnedShared.includes(id))
    .map(id => sharedModules.find(item => item.id === id))
    .filter((item): item is WorkspaceModule => !!item)
    .slice(0, 4);
  const showToolFilter = !shared && groupedTools.length > 1;
  const groups = directoryGroups(category?.key ?? '', visibleTools);
  const title = shared ? '共享栏目' : category?.name;
  useMotionHeight(panel, openKey);
  useEffect(() => { setOpenKey(null); }, [dismissKey, narrow]);

  useEffect(() => {
    if (lastSharedRow.current !== page) lastSharedRow.current = null;
  }, [page]);

  function close(restoreFocus = false) {
    if (restoreFocus) restoreFocusTo.current = openKey;
    setOpenKey(null);
  }

  function toggle(key: string) {
    if (key === openKey) close(true);
    else { setFilter(''); setIncludeIndirect(false); setOpenKey(key); }
  }

  function openSortDialog() {
    const anchor = triggers.current.get('shared');
    if (!anchor) return;
    const resume = saveDirectoryPosition(panel, () => setOpenKey('shared'));
    close();
    onEditSharedOrder(anchor, resume);
  }

  function chooseShared(id: WorkspaceModuleId, fromDirectory = false) {
    lastSharedRow.current = fromDirectory ? id : null;
    close(true);
    onChooseWorkspace(id);
  }

  useLayoutEffect(() => {
    if (!openKey) {
      if (restoreFocusTo.current) triggers.current.get(restoreFocusTo.current)?.focus({ preventScroll: true });
      restoreFocusTo.current = null;
      return;
    }
    const anchor = triggers.current.get(openKey), surface = panel.current;
    if (!anchor || !surface) return;
    if (!narrow && !surface.matches(':popover-open')) surface.showPopover();
    function place() {
      if (narrow || !anchor || !surface) return;
      const sidebar = root.current?.closest('aside')?.getBoundingClientRect();
      const rect = anchor.getBoundingClientRect();
      const width = Math.min(shared ? 396 : 438, window.innerWidth - 24);
      const horizontal = sidebar && sidebar.width > sidebar.height;
      const anchorX = horizontal ? rect.left : sidebar && sidebar.left > window.innerWidth / 2
        ? sidebar.left - width - 10 : (sidebar?.right ?? rect.right) + 10;
      const left = Math.max(12, Math.min(anchorX, window.innerWidth - width - 12));
      // A switch between categories can animate panel height. Anchor a
      // clamped panel to the bottom so it still fits between observer frames.
      const top = Math.max(12, horizontal ? rect.bottom + 8 : rect.top);
      const bottomAligned = top + surface.offsetHeight > window.innerHeight - 12;
      Object.assign(surface.style, {
        left: `${left}px`, width: `${width}px`,
        top: bottomAligned ? 'auto' : `${top}px`, bottom: bottomAligned ? '12px' : 'auto',
      });
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(surface);
    const sidebar = root.current?.closest('aside');
    if (sidebar) observer.observe(sidebar);
    window.addEventListener('resize', place);
    const list = root.current?.querySelector('.category-list');
    list?.addEventListener('scroll', place);
    const currentSelector = shared && lastSharedRow.current === page
      ? '.category-tool[aria-current="page"]' : 'button[aria-current="page"]';
    const preferred = surface.querySelector<HTMLButtonElement>(currentSelector)
      ?? (shared && !narrow ? filterInput.current : null)
      ?? surface.querySelector<HTMLButtonElement>('.category-tool');
    preferred?.focus({ preventScroll: true });
    const toolList = surface.querySelector<HTMLElement>('.category-tool-list');
    if (preferred && toolList && preferred !== filterInput.current) {
      const item = preferred.getBoundingClientRect(), viewport = toolList.getBoundingClientRect();
      if (item.bottom > viewport.bottom - 5) toolList.scrollTop += item.bottom - viewport.bottom + 5;
      else if (item.top < viewport.top + 5) toolList.scrollTop += item.top - viewport.top - 5;
    }
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      list?.removeEventListener('scroll', place);
    };
  }, [openKey, narrow, shared, page]);

  useEffect(() => {
    if (!openKey) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpenKey(null);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      restoreFocusTo.current = openKey;
      setOpenKey(null);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [openKey]);

  function move(event: KeyboardEvent<HTMLElement>, selector: string, container: HTMLElement) {
    const buttons = [...container.querySelectorAll<HTMLButtonElement>(selector)].filter(button => button.getClientRects().length);
    const active = document.activeElement?.closest('.category-tool-row')?.querySelector('button') ?? document.activeElement;
    const index = buttons.indexOf(active as HTMLButtonElement);
    let next = index;
    const horizontal = container.classList.contains('category-list') && getComputedStyle(container).flexDirection === 'row';
    if (event.key === 'ArrowDown' || horizontal && event.key === 'ArrowRight') next = (index + 1) % buttons.length;
    else if (event.key === 'ArrowUp' || horizontal && event.key === 'ArrowLeft') next = (index - 1 + buttons.length) % buttons.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    else return;
    event.preventDefault();
    buttons[next]?.focus();
  }

  const renderSharedRow = (item: WorkspaceModule) => {
    const { Icon, hint } = workspaceModuleNav[item.id];
    const pinned = pinnedShared.includes(item.id);
    return <div key={item.id} className="category-tool-row">
      <button className={`category-tool ${item.id === page ? 'active' : ''}`} title={item.name} data-workspace={item.id}
        aria-current={item.id === page ? 'page' : undefined} onClick={() => chooseShared(item.id, true)}>
        <span className="tool-icon"><Icon size={17} /></span>
        <span className="category-tool-copy"><strong>{item.name}</strong><small>{hint}</small></span>
      </button>
      {onTogglePinShared && (
        <div className="category-tool-quick">
          <button type="button" className={`icon-button shared-pin-btn ${pinned ? 'is-pinned' : ''}`}
            title={pinned ? '取消置顶' : '置顶到常用区'} aria-label={`${pinned ? '取消置顶' : '置顶'}${item.name}`}
            aria-pressed={pinned} onClick={() => onTogglePinShared(item.id)}>
            <Pin size={14} fill={pinned ? 'currentColor' : 'none'} />
          </button>
        </div>
      )}
    </div>;
  };

  return <div className={`category-navigation ${openKey ? 'has-open-category' : ''}`} ref={root} onBlur={event => {
    if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setOpenKey(null);
  }}>
    <button ref={button => { if (button) triggers.current.set('shared', button); else triggers.current.delete('shared'); }}
      className={`nav-item shared-sidebar-trigger ${shared || selectedWorkspace ? 'active' : ''}`}
      title={selectedWorkspace ? `共享栏目 · ${selectedWorkspace.name}` : '共享栏目'}
      aria-label={selectedWorkspace ? `共享栏目，当前：${selectedWorkspace.name}` : '共享栏目'}
      aria-expanded={shared} aria-controls={shared ? 'shared-sidebar-panel' : undefined} onClick={() => toggle('shared')}>
      <Globe size={17} />
      {selectedWorkspace ? (
        <span className="shared-trigger-copy">
          <span className="shared-trigger-label">共享栏目</span>
          <small className="shared-trigger-current">{selectedWorkspace.name}</small>
        </span>
      ) : (
        <>
          <span className="shared-trigger-label">共享栏目</span>
          <small className="shared-trigger-count">{sharedModules.length}</small>
        </>
      )}
      <ChevronRight className="category-trigger-arrow" size={14} />
    </button>
    <div className="nav-caption"><span>工具分类</span></div>
    <nav className="category-list" aria-label="工具分类" hidden={narrow && !!openKey} onKeyDown={event => move(event, '.category-trigger', event.currentTarget)}>
      {categories.map(item => {
        const Icon = categoryIcons[item.key as keyof typeof categoryIcons];
        const expanded = item.key === openKey, active = item.name === selectedCategory;
        return <button key={item.key} ref={button => { if (button) triggers.current.set(item.key, button); else triggers.current.delete(item.key); }}
          className={`category-trigger ${active ? 'current-category' : ''} ${expanded ? 'is-open' : ''}`}
          data-category={item.key} aria-label={`${item.name}，${item.ids.length} 个工具`} title={item.name}
          aria-expanded={expanded} aria-controls={expanded ? 'category-tool-panel' : undefined}
          onClick={() => toggle(item.key)}>
          <span className={`category-trigger-icon category-${item.key}`}><Icon size={17} /></span>
          <span className="category-trigger-name">{item.name}</span><small>{item.ids.length}</small><ChevronRight className="category-trigger-arrow" size={14} />
        </button>;
      })}
    </nav>
    <MotionPresence kind="popover" present={!!title}>{title && <section id={shared ? 'shared-sidebar-panel' : 'category-tool-panel'} popover={narrow ? undefined : 'manual'} className={`category-panel ${narrow ? 'category-panel-inline' : ''} ${shared ? 'shared-category-panel' : ''}`} ref={panel} aria-labelledby="category-panel-title"
      onKeyDown={event => {
        if (narrow || event.key !== 'Tab' || event.shiftKey) return;
        const tabbable = [...event.currentTarget.querySelectorAll<HTMLElement>('button, input, summary, [tabindex]')]
          .filter(item => item.tabIndex >= 0 && !item.matches(':disabled') && item.getClientRects().length);
        if (document.activeElement !== tabbable.at(-1)) return;
        const next = root.current?.closest('aside')?.querySelector<HTMLButtonElement>('.sidebar-bottom button');
        if (next) {
          event.preventDefault();
          close();
          next.focus();
        }
      }}>
      <header className="category-panel-heading">
        {narrow && <button className="icon-button category-back" aria-label={shared ? '返回侧栏导航' : '返回工具分类'} onClick={() => close(true)}><ArrowLeft size={18} /></button>}
        <div><h2 id="category-panel-title">{title}{category ? <small>{visibleTools.length} 个{normalizedFilter ? '匹配' : '工具'}</small> : <small>{visibleShared.length} 个栏目</small>}</h2></div>
        {category && <button type="button" className="text-button" onClick={() => { close(); onBrowse(); }}>前往工具库</button>}
        {shared && <button className="shared-sort-action" aria-haspopup="dialog" onClick={openSortDialog}><ListOrdered size={15} />排序与置顶</button>}
        {!narrow && <button className="icon-button" aria-label={shared ? '关闭共享栏目面板' : '关闭分类工具面板'} onClick={() => close(true)}><X size={17} /></button>}
      </header>
      {shared ? (
        <div className="shared-panel-toolbar">
          <div className="shared-panel-search">
            <Search size={14} aria-hidden="true" />
            <input ref={filterInput} type="search" value={filter} onChange={event => setFilter(event.target.value)}
              aria-label="筛选共享栏目" placeholder="搜索栏目名称、分组或用途…"
              onKeyDown={event => {
                if (!event.nativeEvent.isComposing && event.key === 'ArrowDown') {
                  event.preventDefault();
                  panel.current?.querySelector<HTMLButtonElement>('.shared-pinned-tile, .category-tool, .shared-chip')?.focus();
                }
              }} />
          </div>
          {!normalizedFilter && onSharedNavViewChange && (
            <SegmentedControl label="共享栏目展示方式" value={sharedNavView}
              options={[{ value: 'grouped', label: '按分组展示' }, { value: 'custom', label: '自定义顺序' }]}
              onChange={v => onSharedNavViewChange(v as 'grouped' | 'custom')} />
          )}
        </div>
      ) : showToolFilter && <div className="category-panel-filter">
        <Search size={14} aria-hidden="true" />
        <input ref={filterInput} type="search" value={filter} onChange={event => { setFilter(event.target.value); setIncludeIndirect(false); }} aria-label={`筛选${title}`} placeholder={`在${title}内快速筛选…`}
          onKeyDown={event => {
            if (!event.nativeEvent.isComposing && event.key === 'ArrowDown') {
              event.preventDefault();
              panel.current?.querySelector<HTMLButtonElement>('.category-tool')?.focus();
            }
          }} />
        {all.length > primary.length && <button type="button" className="text-button category-more-matches"
          aria-pressed={includeIndirect} onClick={() => setIncludeIndirect(value => !value)}>
          {includeIndirect ? '仅看直接匹配' : `另有 ${all.length - primary.length} 项相关`}
        </button>}
      </div>}
      <nav className="category-tool-list" aria-label={shared ? title : `${title}工具`} onKeyDown={event => {
        if (event.key === 'ArrowLeft') { event.preventDefault(); close(true); }
        else move(event, '.shared-pinned-tile, .shared-chip, .category-tool', event.currentTarget);
      }}>
        {shared ? (
          <>
            {!normalizedFilter && (
              <section className="shared-pinned-section" aria-label="常用置顶栏目">
                <div className="shared-section-head">
                  <span className="shared-section-title">
                    <Pin size={13} fill="currentColor" aria-hidden="true" />
                    <span>常用置顶</span>
                    <span className="shared-section-badge">{pinnedList.length} / 10</span>
                  </span>
                  <button type="button" className="shared-section-action" onClick={openSortDialog}>管理</button>
                </div>
                {pinnedList.length ? (
                  <div className="shared-pinned-grid">
                    {pinnedList.map(item => {
                      const { Icon } = workspaceModuleNav[item.id];
                      const group = sharedGroupFor(item.id);
                      return <button key={item.id} className={`shared-pinned-tile ${item.id === page ? 'active' : ''}`}
                        aria-current={item.id === page ? 'page' : undefined} title={`${item.name} · ${group.name}`}
                        onClick={() => chooseShared(item.id)}>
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
            {!normalizedFilter && recentList.length > 0 && (
              <div className="shared-recent-block">
                <div className="shared-section-head">
                  <span className="shared-section-title"><Clock3 size={12} aria-hidden="true" /><span>最近访问</span></span>
                </div>
                <div className="shared-chip-grid">
                  {recentList.map(item => {
                    const { Icon } = workspaceModuleNav[item.id];
                    return <button key={item.id} className="shared-chip" onClick={() => chooseShared(item.id)}>
                      <Icon size={13} /><span>{item.name}</span>
                    </button>;
                  })}
                </div>
              </div>
            )}
            {!visibleShared.length ? <p className="category-filter-empty">没有匹配的共享栏目</p>
              : (sharedNavView === 'grouped' && !normalizedFilter) ? (
                sharedModuleGroups.map(group => {
                  const groupItems = visibleShared.filter(item => (group.ids as readonly string[]).includes(item.id));
                  if (!groupItems.length) return null;
                  return <details key={group.id} data-group={group.id} className="shared-group-details" open>
                    <summary>
                      <span className="shared-group-title"><span className="shared-group-dot" aria-hidden="true" /><span>{group.name}</span></span>
                      <span className="shared-group-meta"><small>{groupItems.length}</small><ChevronRight size={13} className="shared-group-chevron" aria-hidden="true" /></span>
                    </summary>
                    <div className="shared-group-section">{groupItems.map(renderSharedRow)}</div>
                  </details>;
                })
              ) : <div className="shared-group-section">{visibleShared.map(renderSharedRow)}</div>}
          </>
        ) : category && (visibleTools.length ? groups.map(group => <section key={group.title} className="category-tool-group">
          {groups.length > 1 && <h3>{group.title}</h3>}
          {group.entries.map(tool => {
          const Icon = toolIcons[tool.id], count = tasks.filter(task => task.toolId === tool.id).length;
          const favorite = favorites.includes(tool.id);
          const kind = category.key === 'encode' && encodingInput(tool.id);
          return <div key={tool.id} className="category-tool-row">
            <button className={`category-tool ${tool.id === activeToolId ? 'active' : ''}`} data-tool-id={tool.id} title={tool.name}
              aria-current={tool.id === activeToolId ? 'page' : undefined} onClick={event => { close(true); onChoose(tool.id, event.shiftKey); }}>
              <span className={`tool-icon category-${category.key}`}><Icon size={18} /></span>
              <span className="category-tool-copy"><strong>{tool.name}</strong>{kind && <span className="category-tool-kind">{kind}</span>}<small>{toolPurpose(tool)}</small></span>
              {count > 0 && <span className="category-task-count" aria-label={`${count} 个已打开任务`}>{count}</span>}
            </button>
            <div className="category-tool-quick">
              <button type="button" className="icon-button" title="新建独立任务" aria-label={`新建${tool.name}任务`} onClick={() => { close(true); onChoose(tool.id, true); }}><Plus size={14} /></button>
              {onFavorite && <button type="button" className={`icon-button ${favorite ? 'is-favorite' : ''}`} aria-pressed={favorite} title={favorite ? '取消收藏' : '收藏工具'} aria-label={`${favorite ? '取消收藏' : '收藏'}${tool.name}`} onClick={() => onFavorite(tool.id)}><Star size={14} fill={favorite ? 'currentColor' : 'none'} /></button>}
            </div>
          </div>;
          })}
        </section>) : <p className="category-filter-empty">没有匹配的工具<button type="button" className="text-button" onClick={() => { setFilter(''); filterInput.current?.focus(); }}>清除筛选</button></p>)}
      </nav>
      <footer className="category-panel-footer">{category?.key === 'security' ? '最近使用只记录工具，不含输入和结果' : normalizedFilter ? '↑ ↓ 选择 · Enter 打开 · Esc 关闭' : narrow ? `选择${shared ? '栏目' : '工具'}后返回工作区` : '↑ ↓ 选择 · Enter 打开 · Esc 关闭'}</footer>
    </section>}</MotionPresence>
  </div>;
}
