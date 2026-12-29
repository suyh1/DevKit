import { openPluginManager } from './official-plugins';
import ResultPager from './ResultPager';
import { PausedTaskRows } from './PausedTaskView';
import type { PausedTask } from './paused-tasks';
import { usePageSlice } from './usePageSlice';
import { overviewWheel } from './overview-wheel';
import { useActiveCatalog } from './active-catalog';
import { TextInput } from './TextControl';
import { animate } from './motion-primitives';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { ArrowUp, ArrowUpRight, ArrowRight, ChevronRight, Clock3, Library, LayoutGrid, List, Plus, Search, SearchX, Star, X } from 'lucide-react';
import { MotionGroup, useMotionList } from './Motion';
import { expandToolCard, useCardLight } from './tool-card-motion';
import SegmentedControl from './SegmentedControl';
import SmartOpen, { type OpenDetection } from './SmartOpen';
import { BentoGrid } from '../build/ui-sources/bento-grid';
import { searchToolResults } from './discovery';
import { useTaskSuggestion } from './useTaskSuggestion';
import type { Options, ToolId } from './tools';
import type { WorkspaceModule, WorkspaceModuleId } from './catalog';
import { categoryIcons, categoryMeta, toolIcons, workspaceModuleNav } from './ui';
import OverviewLinks, { linkedTools } from './OverviewLinks';
import OverviewDraft, { TaskTime } from './OverviewDraft';
import { hasUnsavedTask, type Task } from './workbench';

export type OverviewScreen = 'launch' | 'library';
export const recentPage = { mode: 'recent', label: '最近使用', Icon: Clock3 } as const;
export const overviewPages = [
  { mode: 'home', label: '工作台', Icon: LayoutGrid },
  { mode: 'favorites', label: '我的收藏', Icon: Star },
  recentPage,
] as const;
export type OverviewMode = typeof overviewPages[number]['mode'];
export const isOverviewMode = (page: string): page is OverviewMode => overviewPages.some(item => item.mode === page);

type Props = Record<Exclude<OverviewMode, 'home'>, readonly ToolId[]> & {
  onDetect: OpenDetection;
  onChoose: (id: ToolId, fresh?: boolean, trigger?: HTMLButtonElement, options?: Options) => void;
  unavailableFavorites?: number;
  missingFavorites?: { id: string; name: string; count: number; installed: boolean }[];
  onClearRecent?: () => void;
  onFavorite: (id: ToolId) => void;
  mode: OverviewMode;
  homeVisit: { screen: OverviewScreen };
  onBrowse: () => void;
  tasks: Task[];
  pausedTasks?: PausedTask[];
  onResume: (id: string) => void;
  sharedModules?: WorkspaceModule[];
  pinnedShared?: readonly WorkspaceModuleId[];
  onOpenWorkspace?: (id: WorkspaceModuleId) => void;
  onScreen: (screen: OverviewScreen) => void;
  onMode: (mode: OverviewMode) => void;
  onDirectory: () => void;
  activeId?: string | null;
  activity?: ReadonlyMap<string, number>;
  library: 'grid' | 'list';
  onLibrary: (view: 'grid' | 'list') => void;
};

import { toolPurpose } from './directory-layout';

function canScroll(element: HTMLElement | null, delta: number) {
  if (!element) return false;
  return delta < 0 ? element.scrollTop > 1 : element.scrollTop + element.clientHeight < element.scrollHeight - 1;
}

import { useLayout,extensionKey } from './AppearanceExtensions';
export default function Overview({ missingFavorites = [], unavailableFavorites, onClearRecent, onDetect, onChoose, favorites, onFavorite, mode, homeVisit, onBrowse, recent, tasks, pausedTasks = [], onResume, sharedModules = [], pinnedShared = [], onOpenWorkspace, onScreen, onMode, onDirectory, activeId, activity, library, onLibrary }: Props) {
  const { tools, categories, hasTool, providers } = useActiveCatalog();
  const { widgets, card, overview } = useLayout();
  const accentCards = card === 'accent';
  const pageSize = accentCards ? 16 : 24;
  const [lastCard, setLastCard] = useState<ToolId>();
  const cardButton = useRef<HTMLButtonElement | null>(null);
  const toolIndex = useMemo(() => new Map(tools.map(tool => [tool.id, tool])), [tools]);
  const sharedIndex = useMemo(() => new Map(sharedModules.map(module => [module.id, module])), [sharedModules]);
  const categoryOrder = useMemo(() => categories.map(item => item.name), [categories]);
  const [screen, setScreen] = useState<OverviewScreen>(homeVisit.screen);
  const [category, setCategory] = useState('全部');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('frequent');
  const home = mode === 'home';
  useLayoutEffect(() => { if (home) onScreen(screen); }, [home, screen, onScreen]);
  const catalogOpen = screen === 'library';
  const libraryVisible = !home || catalogOpen;
  // Keep the grid mounted after visiting, preserving focus and scroll anchors.
  const [visited, setVisited] = useState(libraryVisible);
  const showLibrary = visited || libraryVisible;
  const scopeIds = home ? null : { favorites, recent }[mode];
  const allowed = useMemo(() => scopeIds ? new Set(scopeIds) : null, [scopeIds]);
  const { action: suggestion, pending, unavailable, retry } = useTaskSuggestion(home && !catalogOpen ? '' : query);
  // Keep the launch order for this visit. Opening a card updates history, but
  // moving that card to page one would destroy the return focus target.
  const [visit, setVisit] = useState({ mode, libraryVisible, recent });
  if (visit.mode !== mode || visit.libraryVisible !== libraryVisible) setVisit({ mode, libraryVisible, recent });
  const rankedRecent = mode === recentPage.mode ? recent : visit.recent;
  const matches = useMemo(() => showLibrary
    ? searchToolResults(query, favorites, rankedRecent, suggestion ?? null).filter(({ item }) => hasTool(item.id) && (!allowed || allowed.has(item.id)))
    : [], [showLibrary, query, favorites, rankedRecent, suggestion, hasTool, allowed]);
  const categoryCounts = useMemo(() => {
    const counts = new Map([['全部', matches.length]]);
    for (const { item } of matches) counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
    return counts;
  }, [matches]);
  const taskCounts = useMemo(() => {
    const counts = new Map<ToolId, number>();
    for (const task of tasks) counts.set(task.toolId, (counts.get(task.toolId) ?? 0) + 1);
    return counts;
  }, [tasks]);
  const visible = useMemo(() => {
    const filtered = category === '全部' ? matches : matches.filter(({ item }) => item.category === category);
    if (sort === 'name') return [...filtered].sort((a, b) => a.item.name.localeCompare(b.item.name, 'zh-CN', { numeric: true }));
    if (mode === recentPage.mode && !query.trim()) return [...filtered].sort((a, b) => recent.indexOf(a.item.id) - recent.indexOf(b.item.id));
    return filtered;
  }, [matches, category, sort, mode, recent, query]);
  const { page, pages, items, start, onPage } = usePageSlice(visible, JSON.stringify([mode, query, category, sort]), pageSize);
  const currentCard = lastCard ?? tasks.find(task => task.id === activeId)?.toolId;
  const previousSize = useRef(pageSize);
  useLayoutEffect(() => {
    if (pageSize === previousSize.current) return;
    previousSize.current = pageSize;
    const index = visible.findIndex(({ item }) => item.id === currentCard);
    if (index >= 0) onPage(Math.floor(index / pageSize));
  }, [pageSize, currentCard, onPage, visible]);
  const sharedAction = home && (category === '全部' || !visible.length) && suggestion?.kind === 'workspace' &&
    sharedModules.some(module => module.id === suggestion.id) ? suggestion : undefined;
  const grid = useRef<HTMLDivElement>(null);
  useCardLight(grid, libraryVisible && library === 'grid');
  useMotionList(grid, items.map(({ item }) => item.id).join('|') + library, !!query, libraryVisible, JSON.stringify([mode, category, page]));

  const viewport = useRef<HTMLDivElement>(null);
  const launchPane = useRef<HTMLElement>(null);
  const libraryPane = useRef<HTMLElement>(null);
  const launchLink = useRef<HTMLButtonElement>(null);
  const libraryOrigin = useRef<HTMLButtonElement | null>(null);
  const libraryTitle = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const beforeSearch = useRef<{ mode: OverviewMode; id?: ToolId; page: number; top: number } | null>(null);
  const restoring = useRef<'focus' | 'page' | null>(null);
  function libraryScroller() {
    return home ? libraryPane.current : viewport.current?.closest<HTMLElement>('.workspace');
  }
  function changeQuery(next: string, returnToCard = false) {
    const scroller = libraryScroller();
    if (!query && next) {
      beforeSearch.current = { mode, id: items.find(row => row.item.id === currentCard)?.item.id,
        page, top: scroller?.scrollTop ?? 0 };
    }
    restoring.current = !next && query ? (returnToCard ? 'focus' : 'page') : null;
    if (scroller && next) scroller.scrollTop = 0;
    setQuery(next);
  }
  useLayoutEffect(() => {
    if (query || !restoring.current) return;
    const origin = beforeSearch.current;
    if (!origin || origin.mode !== mode) {
      restoring.current = null;
      search.current?.focus();
      return;
    }
    const index = visible.findIndex(row => row.item.id === origin.id);
    const targetPage = index < 0 ? Math.min(origin.page, Math.max(0, pages - 1)) : Math.floor(index / pageSize);
    if (page !== targetPage) { onPage(targetPage); return; }
    const scroller = libraryScroller();
    if (scroller) scroller.scrollTop = origin.top;
    if (restoring.current === 'focus') {
      const cards = grid.current?.querySelectorAll<HTMLButtonElement>('.tool-card-open');
      const button = index >= 0 ? cards?.[index % pageSize] : undefined;
      (button ?? search.current)?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: 'nearest' });
    }
    beforeSearch.current = null;
    restoring.current = null;
  }, [query, mode, visible, pages, page, pageSize, onPage]);

  const focusAfterSwitch = useRef<'heading' | 'search' | null>(null);
  const switchTime = useRef(-Infinity);
  const wheel = useMemo(overviewWheel, []);
  const touchStart = useRef<{ x: number; y: number; screen: OverviewScreen } | null>(null);

  const changeScreen = useCallback((next: OverviewScreen, focus: 'heading' | 'search' = 'heading') => {
    if (next === screen) return;
    focusAfterSwitch.current = focus;
    switchTime.current = performance.now();
    if (next === 'library') setVisited(true);
    setScreen(next);
  }, [screen]);

  useLayoutEffect(() => {
    setScreen(homeVisit.screen);
    if (homeVisit.screen === 'library') { setVisited(true); focusAfterSwitch.current = 'heading'; }
  }, [homeVisit]);

  useLayoutEffect(() => {
    const focus = focusAfterSwitch.current;
    focusAfterSwitch.current = null;
    if (!home || !focus) return;
    const target = catalogOpen ? focus === 'search' ? search.current : libraryTitle.current : libraryOrigin.current ?? launchLink.current;
    target?.focus({ preventScroll: true });
  }, [catalogOpen, home]);

  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      if (event.key !== '/' || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
        viewport.current?.closest('[hidden], [inert]') || document.querySelector('dialog[open]')) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches('input, textarea, select'))) return;
      event.preventDefault();
      if (home && !catalogOpen) changeScreen('library', 'search');
      else search.current?.focus();
    }
    window.addEventListener('keydown', focusSearch, true);
    return () => window.removeEventListener('keydown', focusSearch, true);
  }, [catalogOpen, changeScreen, home]);

  useEffect(() => {
    const element = viewport.current;
    if (!home || !element) return;
    function handleWheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      if (event.target instanceof Element && event.target.closest('.disclosure-scroll')) return;
      const units = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 120 : 1;
      if (!wheel(performance.now(), switchTime.current, event.deltaY * units, catalogOpen, () => {
        const pane = catalogOpen ? libraryPane.current : launchPane.current;
        const editor = event.target instanceof Element ? event.target.closest('textarea') : null;
        return canScroll(editor, event.deltaY) || canScroll(pane, event.deltaY);
      })) return;
      event.preventDefault();
      changeScreen(catalogOpen ? 'launch' : 'library');
    }
    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => element.removeEventListener('wheel', handleWheel);
  }, [catalogOpen, changeScreen, home, wheel]);

  function startSwipe(event: TouchEvent) {
    touchStart.current = null;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || (event.target instanceof Element && event.target.closest('textarea, input'))) return;
    if (!canScroll(catalogOpen ? libraryPane.current : launchPane.current, catalogOpen ? -1 : 1)) {
      touchStart.current = { x: touch.clientX, y: touch.clientY, screen };
    }
  }

  function endSwipe(event: TouchEvent) {
    const start = touchStart.current;
    touchStart.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch || start.screen !== screen || performance.now() - switchTime.current < 420) return;
    const distance = (start.y - touch.clientY) * (catalogOpen ? -1 : 1);
    if (distance >= 55 && distance > Math.abs(start.x - touch.clientX)) changeScreen(catalogOpen ? 'launch' : 'library');
  }

  const removedAt = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (removedAt.current === null) return;
    const cards = grid.current?.querySelectorAll<HTMLButtonElement>('.tool-card-open');
    const target = cards?.[Math.min(removedAt.current, cards.length - 1)] ??
      viewport.current?.querySelector<HTMLButtonElement>('.library-empty button') ?? search.current;
    target?.focus();
    removedAt.current = null;
  }, [items]);
  const availableCategories = categoryOrder.filter(name => category === name || categoryCounts.has(name));
  const pager = <ResultPager page={page} pages={pages} label="工具库分页" jumpLabel="跳转到工具页" onPage={number => {
    onPage(number);
    requestAnimationFrame(() => {
      const first = grid.current?.querySelector<HTMLButtonElement>('.tool-card-open');
      first?.focus({ preventScroll: true });
      first?.scrollIntoView({ block: 'nearest' });
    });
  }} />;
  const toolLibrary = showLibrary && <section className="tool-library">
      <div className="library-heading">
        <div className={home ? 'home-library-title' : undefined}>
          {home && <button className="overview-back icon-button" type="button" aria-label="回到总览" title="回到总览" onClick={() => changeScreen('launch')}><ArrowUp size={17} aria-hidden="true" /></button>}
          <h2 id={home ? 'overview-library-title' : undefined} ref={libraryTitle} tabIndex={home ? -1 : undefined}>共 <span>{visible.length}</span> 项</h2>
        </div>
        <div className="library-controls">
          <div className="library-search">
            <Search size={16} aria-hidden="true" />
            <TextInput embedded ref={search} aria-label="筛选工具库" placeholder="搜工具或用途，如“压缩包对比”" value={query}
              onChange={event => changeQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key !== 'Escape' || !query || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                event.preventDefault();
                event.stopPropagation();
                changeQuery('', true);
              }} />
            {query ? <button type="button" className="icon-button" aria-label="清空工具搜索" onClick={() => changeQuery('', true)}>
              <X size={15} aria-hidden="true" />
            </button> : <kbd>/</kbd>}
          </div>
          <select value={sort} aria-label="工具排序" onChange={event => setSort(event.target.value)}>
            <option value="frequent">{mode === recentPage.mode ? '最近优先' : '常用优先'}</option>
            <option value="name">按名称</option>
          </select>
          <SegmentedControl label="工具展示方式"  className="view-toggle" value={library} onChange={view => {
            onLibrary(view);
            const button = cardButton.current;
            if (!button || view === library) return;
            requestAnimationFrame(() => {
              if (!button.isConnected || button.closest('[inert],[hidden]')) return;
              button.focus({ preventScroll: true });
              button.scrollIntoView({ block: 'nearest' });
            });
          }} options={[
            { value: 'grid', label: '卡片视图', content: <LayoutGrid size={15} /> },
            { value: 'list', label: '列表视图', content: <List size={15} /> },
          ]} />
        </div>
      </div>
      <div className="library-refine">
        <MotionGroup className="library-category-strip" role="group" aria-label="工具范围">
          {overviewPages.map(item => <button type="button" key={item.mode} aria-pressed={mode === item.mode}
            className={mode === item.mode ? 'selected' : ''} onClick={() => {
              if (mode === item.mode) return;
              setCategory('全部');
              onMode(item.mode);
            }}>{item.mode === 'home' ? '全部工具' : item.label}</button>)}
        </MotionGroup>
        {(availableCategories.length > 1 || category !== '全部') && <select aria-label="筛选工具分类" value={category} onChange={event => {
          if (libraryPane.current) libraryPane.current.scrollTop = 0;
          setCategory(event.target.value);
        }}>
          {['全部', ...availableCategories].map(name => <option key={name} value={name}>{name === '全部' ? '全部分类' : name}（{categoryCounts.get(name) ?? 0}）</option>)}
        </select>}
        {(category !== '全部' || query) && <button type="button" className="text-button" onClick={() => {
          setCategory('全部'); changeQuery('', true);
        }}>清除筛选</button>}
        <small>按 / 搜索 · ＋ 新建独立任务</small>
      </div>
      {sharedAction && <button type="button" className="smart-suggestion library-shared-action" onClick={() => onDetect(sharedAction)}>
        <span><strong>{sharedAction.reason}</strong><small>共享栏目 · {sharedAction.name}</small></span><ArrowRight size={15} />
      </button>}
      <div ref={grid} className={`tool-grid ${library === 'list' ? 'tool-list' : ''}`}>{items.map(({ item: tool, action }, position) => {
        const options = action?.kind === 'tool' ? action.options : undefined;
        const Icon = toolIcons[tool.id];
        const meta = categoryMeta[tool.category];
        const favorite = favorites.includes(tool.id);
        const openCount = taskCounts.get(tool.id) ?? 0;
        return <article className={`tool-card category-${meta.key}`} key={tool.id} data-motion-key={tool.id}
          data-current={currentCard === tool.id || undefined}
          onFocus={event => {
            if (!(event.target instanceof HTMLButtonElement)) return;
            setLastCard(tool.id);
            cardButton.current = event.target;
          }}>
          <button type="button" className="tool-card-open" title={tool.description} aria-description={tool.description} onClick={event => {
            const trigger = event.currentTarget;
            expandToolCard(trigger.closest('article')!, () => onChoose(tool.id, false, trigger, options));
          }}>
            <div className="tool-card-top">
              <span className="tool-icon"><Icon size={20} aria-hidden="true" /></span>
              {openCount > 0 ? <span className="card-open-badge" aria-label={`已打开 ${openCount} 个任务`}>已开 {openCount}</span>
                : accentCards && library === 'grid' && <ArrowUpRight className="card-open-hint" aria-hidden="true" size={16} />}
            </div>
            <div className="tool-card-copy">
              <div className="tool-card-title"><h3>{tool.name}</h3></div>
              <p>{action?.reason || toolPurpose(tool)}</p>
            </div>
          </button>
          <footer>{accentCards && <span className="tool-card-category">{tool.category}</span>}<div>
            <button type="button" className="card-star" title="新建独立任务" aria-label={`新建${tool.name}任务`} onClick={event => onChoose(tool.id, true, event.currentTarget, options)}><Plus size={15} /></button>
            <button type="button" className={`card-star ${favorite ? 'is-favorite' : ''}`} aria-label={`${favorite ? '取消收藏' : '收藏'}${tool.name}`}
              aria-pressed={favorite} onClick={event => {
                const star = event.currentTarget.querySelector('svg');
                if (star) animate(star, [{transform:'scale(1)'}, {transform:favorite ? 'scale(.8)' : 'scale(1.25) rotate(-12deg)'}, {transform:'scale(1)'}], {duration:220});
                if (mode === 'favorites' && favorite) removedAt.current = position;
                onFavorite(tool.id);
              }}><Star size={15} fill={favorite ? 'currentColor' : 'none'} /></button>
          </div></footer>
        </article>;
      })}</div>
      {(pages > 1 || (accentCards && items.length > 0)) && <div className="library-page-footer">
        <span>第 {start + 1}–{start + items.length} 项，共 {visible.length} 项</span>{pager}
      </div>}
      {!tools.length ? <div className="library-empty">
        <h3 role="status">当前没有可用工具</h3>
        <p>请在设置中检查已启用的工具和插件。</p>
      </div> : !visible.length && !allowed?.size ? <div className="library-empty">
        {mode === 'favorites' ? <Star size={32} aria-hidden="true" /> : <Clock3 size={32} aria-hidden="true" />}
        <h3>{mode === 'favorites' ? unavailableFavorites ? '已收藏的工具暂不可用' : '把常用工具收藏到这里' : '暂无最近使用的工具'}</h3>
        <p>{mode === 'favorites' ? unavailableFavorites ? '收藏已保留，仍可在工具库添加其他工具。' : '在工具库点击星标，即可在这里找到收藏的工具。' : '打开工具后，这里会记录本次会话使用过的工具。'}</p>
        <button type="button" onClick={onBrowse}>浏览工具库</button>
      </div> : !visible.length && !sharedAction && <div className="library-empty">
        <SearchX size={32} aria-hidden="true" />
        <h3 role="status">{pending ? '正在本地匹配操作…' : matches.length ? '当前分类没有匹配的工具' : '没有找到匹配的工具'}</h3>
        {unavailable && <button type="button" onClick={retry}>重试本地语义匹配</button>}
        {matches.length > 0
          ? <button type="button" onClick={() => { setCategory('全部'); search.current?.focus(); }}>查看全部分类的 {matches.length} 个结果</button>
          : <><p>试试输入想做的事，例如“截图找不同”或“文本去重”。</p>
            <button type="button" onClick={() => { setCategory('全部'); changeQuery('', true); }}>清除筛选</button></>}
      </div>}
  </section>;

  const shelf = !home && <>

    {mode === 'favorites' && !!unavailableFavorites && <details className="preview-note">
      <summary>查看 {unavailableFavorites} 个暂不可用的收藏</summary>
      <p>收藏顺序已保留。重新启用工具后会自动显示。</p>
      {window.devkitPlugins && missingFavorites.map(group =>
        <button type="button" className="text-button" key={group.id} onClick={() =>
          openPluginManager(group.id, group.installed ? 'local' : 'catalog')}>{group.name} · {group.count} 项 · 管理插件</button>)}
    </details>}
    {mode === recentPage.mode && !!recent.length && <p className="preview-note">本次会话打开或恢复的工具会列在这里，清除记录会保留已打开的任务。 <button className="text-button" onClick={onClearRecent}>清除工具记录</button></p>}
    {toolLibrary}
  </>;

  const stateText = { idle:'待处理', running:'运行中', success:'已完成', error:'失败', stale:'需重新运行', cancelled:'已取消' };
  const links = widgets.map(widget => linkedTools(widget, favorites, recent, hasTool));
  const linked = new Set(links.flatMap(entry => entry.ids));
  const shortcuts = [...new Set<ToolId>([...favorites, ...recent, 'json', 'timestamp', 'diff'])]
    .filter(id => hasTool(id) && !linked.has(id)).slice(0, 9);
  // Keep the built-in quick start reachable even if the widgets cover every default shortcut.
  if (linked.size && shortcuts.length < 3) {
    for (const { id } of tools) {
      if (providers[id] === 'core' && !linked.has(id) && !shortcuts.includes(id)) shortcuts.push(id);
      if (shortcuts.length >= 3) break;
    }
  }
  const resumable = [...tasks].reverse().sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId) || (activity?.get(b.id) ?? 0) - (activity?.get(a.id) ?? 0));
  const draft = resumable.find(task => task.status !== 'running' && hasUnsavedTask(task));
  const draftName = draft && toolIndex.get(draft.toolId)?.name;
  const topShared = pinnedShared.length
    ? pinnedShared.map(id => sharedIndex.get(id)).filter((m): m is WorkspaceModule => !!m).slice(0, 10)
    : sharedModules.slice(0, 4);
  const [expandedShared, setExpandedShared] = useState(false);
  const sharedLimit = Math.min(5, 2 * Math.ceil(shortcuts.length / 3) + Math.min(pausedTasks.length, 2) * 2);
  const foldShared = overview !== 'stack' && topShared.length > sharedLimit + 1 && sharedLimit > 0;

  return <div className={home ? 'overview home-overview' : 'overview library-shelf'} ref={viewport} data-screen={home ? screen : undefined}
    onTouchStart={startSwipe} onTouchEnd={endSwipe} onTouchCancel={() => { touchStart.current = null; }}>
    {shelf}
    <div className="overview-deck" hidden={!home} inert={!home}>
      <section className="home-launch" inert={catalogOpen} ref={launchPane} aria-label="开发工作台">
        <div className="home-launch-layout">
          <div className="home-launch-content">
            <div className="home-intake">
              <SmartOpen onOpen={onDetect} />
              {draft && <OverviewDraft draft={draft} builtIn={providers[draft.toolId] === 'core'} name={draftName}
                at={activity?.get(draft.id)} onResume={onResume} />}
            </div>
            {links.map(entry => <OverviewLinks {...entry} key={extensionKey(entry.widget)}
              toolIndex={toolIndex} unavailable={unavailableFavorites} onChoose={onChoose} onFavorite={onFavorite}
              onBrowse={() => {
                setQuery('');
                setCategory('全部');
                onMode(entry.widget.read === 'history' ? recentPage.mode : 'favorites');
              }} />)}
            {!!topShared.length && onOpenWorkspace && <button className="skip-workbench" type="button" onClick={() =>
              launchPane.current?.querySelector<HTMLButtonElement>('.home-shared-shortcuts button')?.focus()}>跳至常用共享栏目</button>}
            <BentoGrid className={`home-bento ${topShared.length && onOpenWorkspace ? 'has-shared' : ''}`}>
              <div className="home-bento-card home-bento-primary">
                <div className="home-bento-head">
                  <span>常用工具</span>
                  <button ref={launchLink} type="button" className="home-bento-link overview-library-entry" aria-controls="overview-library" onClick={event => {
                    libraryOrigin.current = event.currentTarget;
                    setQuery(''); setCategory('全部'); changeScreen('library');
                  }}>全部工具<ArrowRight size={15} /></button>
                </div>
                <div className="quick-start" role="group" aria-label="常用工具">
                  {shortcuts.map(toolId => {
                    const tool = toolIndex.get(toolId)!;
                    const Icon = toolIcons[toolId];
                    return <article key={toolId} data-tool-id={toolId} className={'launch-tool category-' + categoryMeta[tool.category].key}>
                      <button type="button" title={tool.description} onClick={event => onChoose(toolId, false, event.currentTarget)}>
                        <Icon size={18} aria-hidden="true" />
                        <span className="shortcut-copy"><strong>{tool.name}</strong><small>{toolPurpose(tool)}</small></span>
                        <ChevronRight className="shortcut-arrow" aria-hidden="true" size={15} />
                      </button>
                      <button type="button" className="launch-new" aria-label={`新建${tool.name}任务`} onClick={event => onChoose(toolId, true, event.currentTarget)}><Plus size={15} /></button>
                    </article>;
                  })}
                </div>
                {!!pausedTasks.length && <PausedTaskRows entries={pausedTasks} onResume={onResume}/>}
              </div>
              {topShared.length > 0 && onOpenWorkspace && <div className="home-bento-card home-bento-shared">
                <div className="home-bento-head">
                  <span>{pinnedShared.length ? '置顶栏目' : '常用共享栏目'}</span>
                  <button type="button" className="home-bento-link" onClick={onDirectory}>全部栏目<ArrowRight size={15} /></button>
                </div>
                {overview === 'stack' && <button className="skip-workbench" type="button"
                  onClick={() => (launchPane.current?.querySelector<HTMLButtonElement>('.launch-tool button') ?? launchLink.current)?.focus()}>返回常用工具</button>}
                <div className="home-shared-shortcuts" role="group" aria-label="常用共享栏目快捷入口">
                  {topShared.slice(0, foldShared && !expandedShared ? sharedLimit : undefined).map(item => {
                    const { Icon } = workspaceModuleNav[item.id];
                    return <button key={item.id} type="button" onClick={() => onOpenWorkspace(item.id)} title={item.name}>
                      <Icon size={14} aria-hidden="true" />
                      <span className="shortcut-copy"><strong>{item.name}</strong><small>{workspaceModuleNav[item.id].hint}</small></span>
                      <ChevronRight className="shortcut-arrow" aria-hidden="true" size={15} />
                    </button>;
                  })}
                  {foldShared && <button type="button" className="shared-fold" aria-expanded={expandedShared}
                    onClick={() => setExpandedShared(previous => !previous)}>
                    {expandedShared ? '收起' : '展开其余 ' + (topShared.length - sharedLimit) + ' 项'}
                  </button>}
                </div>
              </div>}
            </BentoGrid>
            <section className="home-directory" aria-label="按分类浏览工具库">
              <h2>工具库 <small>{tools.length} 个工具</small></h2>
              <div className="directory-index">{categories.map(item => {
                const Icon = categoryIcons[item.key as keyof typeof categoryIcons];
                return <button type="button" key={item.key} className={'category-' + item.key} aria-controls="overview-library"
                  title={item.description} onClick={event => {
                    libraryOrigin.current = event.currentTarget;
                    setQuery(''); setCategory(item.name);
                    if (libraryPane.current) libraryPane.current.scrollTop = 0;
                    changeScreen('library');
                  }}>
                  <Icon size={15} aria-hidden="true" />
                  <strong>{item.name}</strong>
                </button>;
              })}</div>
              <button className="secondary-button" type="button" onClick={() => changeScreen('library')}><Library size={15} />浏览</button>
            </section>
            {!!tasks.length && <section className="home-recents">
              <div className="home-bento-head"><span>最近任务</span>
                <button className="home-bento-link" onClick={() => onMode('recent')}><Clock3 size={14} />最近用过的工具</button></div>
              {tasks.length > 3 && <button type="button" className="home-bento-link" onClick={() => {
                document.querySelector<HTMLButtonElement>('.open-tabs-menu > button')?.click();
              }}>查看全部已打开任务</button>}
              <div className="resume-tasks">{resumable.slice(0, 3).map(task => {
                const tool = toolIndex.get(task.toolId)!;
                const Icon = toolIcons[task.toolId];
                const file = task.fileName || task.originFile;
                const siblings = tasks.filter(entry => entry.toolId === task.toolId && (entry.fileName || entry.originFile) === file);
                const suffix = siblings.length > 1 ? ' · ' + (siblings.indexOf(task) + 1) : '';
                return <button type="button" className={'category-' + categoryMeta[tool.category].key} key={task.id} onClick={() => onResume(task.id)}>
                  <Icon size={18} />
                  <span className="shortcut-copy"><strong>{file || tool.name}{suffix}</strong>
                    <small>{[file && tool.name, stateText[task.status], hasUnsavedTask(task) && '未保存'].filter(Boolean).join(' · ')}</small>
                  </span>
                  <TaskTime at={activity?.get(task.id)} />
                </button>;
              })}</div>
            </section>}
          </div>
        </div>
      </section>
      <section id="overview-library" className="home-catalog" aria-labelledby="overview-library-title" inert={!catalogOpen} ref={libraryPane}>
        {home && toolLibrary}
      </section>
    </div>
  </div>;
}
