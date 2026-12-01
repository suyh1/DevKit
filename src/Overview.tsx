import { TextInput } from './TextControl';
import { animate } from './motion-primitives';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { ArrowUp, ArrowUpRight, ChevronDown, Clock3, LayoutGrid, List, Plus, Search, SearchX, Star } from 'lucide-react';
import { MotionGroup, useMotionList } from './Motion';
import { expandToolCard, useCardLight } from './tool-card-motion';
import SegmentedControl from './SegmentedControl';
import SmartOpen from './SmartOpen';
import { searchTools } from './discovery';
import { tools, type ToolId } from './tools';
import type { WorkspaceModule, WorkspaceModuleId } from './catalog';
import type { Suggestion } from './detection';
import { categoryMeta, categoryOrder, toolIcons } from './ui';
import type { Task } from './workbench';
import { isApplePlatform, modShortcut } from './platform-keys';
import { renderSharedCard } from './wasm/home-card';

export type OverviewMode = 'home' | 'favorites' | 'recent';
export type OverviewScreen = 'launch' | 'library';

type Props = {
  onDetect: (match: Suggestion) => void;
  onChoose: (id: ToolId, fresh?: boolean) => void;
  onCatalogChoose: (id: ToolId, fresh?: boolean) => void;
  active: boolean;
  favorites: ToolId[];
  onFavorite: (id: ToolId) => void;
  mode: OverviewMode;
  homeVisit: { screen: OverviewScreen };
  onBrowse: () => void;
  recent: ToolId[];
  tasks: Task[];
  onResume: (id: string) => void;
  sharedModules?: WorkspaceModule[];
  pinnedShared?: readonly WorkspaceModuleId[];
  onOpenWorkspace?: (id: WorkspaceModuleId) => void;
  onOpenSearch?: () => void;
  library: 'grid' | 'list';
  onLibrary: (view: 'grid' | 'list') => void;
};

function canScroll(element: HTMLElement | null, delta: number) {
  if (!element) return false;
  return delta < 0 ? element.scrollTop > 1 : element.scrollTop + element.clientHeight < element.scrollHeight - 1;
}

function SharedShortcuts({ items, pinned, open, search }: {
  items: WorkspaceModule[]; pinned: boolean; open: (id: WorkspaceModuleId) => void; search?: () => void;
}) {
  const ids = items.map(item => item.id).join(',');
  const apple = isApplePlatform();
  const searchable = !!search;
  const markup = useMemo(() => ({ __html: renderSharedCard(ids.split(','), pinned, apple, searchable) }),
    [ids, pinned, apple, searchable]);
  return <div className="home-bento-card home-bento-shared" dangerouslySetInnerHTML={markup} onClick={event => {
    const button = event.target instanceof Element && event.target.closest('button');
    if (!button) return;
    if (button.classList.contains('home-bento-link')) { search?.(); return; }
    const index = Array.from(event.currentTarget.querySelectorAll('.home-shared-shortcuts button')).indexOf(button);
    if (items[index]) open(items[index].id);
  }} />;
}

export default function Overview({ onDetect, onChoose, onCatalogChoose, active, favorites, onFavorite, mode, homeVisit, onBrowse, recent, tasks, onResume, sharedModules = [], pinnedShared = [], onOpenWorkspace, onOpenSearch, library, onLibrary }: Props) {
  const [screen, setScreen] = useState<OverviewScreen>(homeVisit.screen);
  const [category, setCategory] = useState('全部');
  const [query, setQuery] = useState('');
  const [resultHistory, setResultHistory] = useState<ToolId[] | null>(null);
  const home = mode === 'home';
  const catalogOpen = screen === 'library';
  const scopeIds = mode === 'favorites' ? favorites : mode === 'recent' ? recent : null;
  const scopedTools = scopeIds ? tools.filter(tool => scopeIds.includes(tool.id)) : tools;
  const browse = home && !query.trim();
  const grouped = browse && category === '全部';
  const results = browse ? tools : searchTools(query, favorites, resultHistory ?? recent);
  const matches = results.filter(tool =>
    (!scopeIds || scopeIds.includes(tool.id)) && (category === '全部' || tool.category === category));
  const visible = grouped ? categoryOrder.flatMap(name => matches.filter(tool => tool.category === name)) : matches;
  const origin = useRef<HTMLButtonElement | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const libraryVisible = !home || catalogOpen;
  useCardLight(grid, active && libraryVisible && library === 'grid');
  useMotionList(grid, visible.map(tool => tool.id).join('|') + library, !!query, active && libraryVisible && library === 'grid');

  const viewport = useRef<HTMLDivElement>(null);
  const launchPane = useRef<HTMLElement>(null);
  const libraryPane = useRef<HTMLElement>(null);
  const launchLink = useRef<HTMLButtonElement>(null);
  const libraryTitle = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const focusAfterSwitch = useRef<'heading' | 'search' | null>(null);
  const switchTime = useRef(-Infinity);
  const gesture = useRef({ at: -Infinity, direction: 0, distance: 0, scrolled: false, consumed: false });
  const touchStart = useRef<{ x: number; y: number; screen: OverviewScreen } | null>(null);

  const changeScreen = useCallback((next: OverviewScreen, focus: 'heading' | 'search' = 'heading') => {
    if (next === screen) return;
    focusAfterSwitch.current = focus;
    switchTime.current = performance.now();
    setScreen(next);
  }, [screen]);

  useLayoutEffect(() => {
    origin.current = null;
    setResultHistory(null);
    setScreen(homeVisit.screen);
    if (homeVisit.screen === 'library') focusAfterSwitch.current = 'heading';
  }, [homeVisit]);

  useLayoutEffect(() => {
    const focus = focusAfterSwitch.current;
    focusAfterSwitch.current = null;
    if (!home || !focus) return;
    const target = catalogOpen ? focus === 'search' ? search.current : libraryTitle.current : launchLink.current;
    target?.focus({ preventScroll: true });
  }, [catalogOpen, home]);

  useLayoutEffect(() => {
    const button = origin.current;
    if (!active || !button) return;
    if (button.isConnected) {
      button.focus({ preventScroll: true });
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else {
      search.current?.focus({ preventScroll: true });
    }
  }, [active]);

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
      const now = performance.now();
      const direction = Math.sign(event.deltaY);
      let run = gesture.current;
      if (now - run.at > 160 || direction !== run.direction) {
        run = gesture.current = { at: now, direction, distance: 0, scrolled: false, consumed: false };
      }
      run.at = now;
      if (run.consumed || now - switchTime.current < 420) {
        run.consumed = true;
        event.preventDefault();
        return;
      }
      const pane = catalogOpen ? libraryPane.current : launchPane.current;
      const editor = event.target instanceof Element ? event.target.closest('textarea') : null;
      if (canScroll(editor, direction) || canScroll(pane, direction)) {
        run.scrolled = true;
        return;
      }
      // Reaching an edge during a scroll is different from starting a new gesture there.
      if (run.scrolled || direction !== (catalogOpen ? -1 : 1)) return;
      event.preventDefault();
      const units = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 120 : 1;
      run.distance += Math.abs(event.deltaY) * units;
      if (run.distance < 30) return;
      run.consumed = true;
      changeScreen(catalogOpen ? 'launch' : 'library');
    }
    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => element.removeEventListener('wheel', handleWheel);
  }, [catalogOpen, changeScreen, home]);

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

  function rememberOrigin(button: HTMLButtonElement) {
    origin.current = button;
    // Opening a task updates recent tools. Keep the current result order on return.
    setResultHistory(current => current ?? recent);
  }

  const toolLibrary = <section className="tool-library">
      <div className="library-toolbar">
        <div className="library-heading">
          <div className={home ? 'home-library-title' : undefined}>
            {home && <button className="overview-back icon-button" type="button" aria-label="回到总览" title="回到总览" onClick={() => changeScreen('launch')}><ArrowUp size={17} aria-hidden="true" /></button>}
            <h2 id={home ? 'overview-library-title' : undefined} ref={libraryTitle} tabIndex={home ? -1 : undefined}>{home ? '工具库' : '工具'}<span role="status" aria-label={`匹配 ${visible.length} 个工具`}>{visible.length}</span></h2>
          </div>
          <div className="library-controls">
            <div className="library-search">
              <Search size={16} aria-hidden="true" />
              <TextInput embedded ref={search} aria-label="筛选工具库" placeholder="搜索名称、用途或别名…" value={query} onChange={event => {
                if (libraryPane.current) libraryPane.current.scrollTop = 0;
                setResultHistory(null);
                setQuery(event.target.value);
              }} />
              <kbd>/</kbd>
            </div>
            <SegmentedControl label="工具展示方式" className="view-toggle" value={library} onChange={onLibrary} options={[
              { value: 'grid', label: '卡片视图', content: <LayoutGrid size={15} /> },
              { value: 'list', label: '列表视图', content: <List size={15} /> },
            ]} />
          </div>
        </div>
        <MotionGroup className={home ? 'library-category-strip' : 'category-filters'} role="group" aria-label="按工具分类筛选">
          {['全部', ...categoryOrder].map(name => <button type="button" key={name} aria-pressed={category === name}
            className={category === name ? 'selected' : ''} onClick={() => {
              if (libraryPane.current) libraryPane.current.scrollTop = 0;
              setResultHistory(null);
              setCategory(name);
            }}>
            {name}<span>{name === '全部' ? scopedTools.length : scopedTools.filter(tool => tool.category === name).length}</span>
          </button>)}
        </MotionGroup>
      </div>
      <div ref={grid} className={`tool-grid ${library === 'list' ? 'tool-list' : ''}`}>{visible.map((tool, index) => {
        const Icon = toolIcons[tool.id];
        const meta = categoryMeta[tool.category];
        const favorite = favorites.includes(tool.id);
        const openCount = tasks.filter(task => task.toolId === tool.id).length;
        const ToolHeading = grouped ? 'h4' : 'h3';
        return <Fragment key={tool.id}>
          {grouped && visible[index - 1]?.category !== tool.category &&
            <h3 className="catalog-category-title">{tool.category}</h3>}
          <article className={`tool-card category-${meta.key}`} data-motion-key={tool.id}>
            <button type="button" className="tool-card-open" aria-label={openCount ? `${tool.name}，已打开 ${openCount} 个任务` : tool.name} aria-describedby={`tool-description-${tool.id}`}
              onClick={event => {
                rememberOrigin(event.currentTarget);
                expandToolCard(event.currentTarget.closest('article')!, () => onCatalogChoose(tool.id));
              }}>
              <div className="tool-card-top">
                <span className="tool-icon"><Icon size={20} aria-hidden="true" /></span>
                {library === 'grid' && (openCount > 0 ? <span className="card-open-badge" aria-label={`已打开 ${openCount} 个任务`}>已开 {openCount}</span> : <ArrowUpRight className="card-arrow" size={16} aria-hidden="true" />)}
              </div>
              <div className="tool-card-copy">
                <div className="tool-card-title"><ToolHeading className="catalog-tool-name">{tool.name}</ToolHeading>{library === 'list' && openCount > 0 && <span className="card-open-badge">已开 {openCount}</span>}<span className="card-english">{tool.english}</span></div>
                <p title={tool.description} id={`tool-description-${tool.id}`}>{tool.description}</p>
              </div>
            </button>
            <footer>{!grouped && category === '全部' && <span>{tool.category}</span>}<div>
              <button type="button" className="card-star" title="新建独立任务" aria-label={`新建${tool.name}任务`} onClick={event => {
                rememberOrigin(event.currentTarget);
                onCatalogChoose(tool.id, true);
              }}><Plus size={15} /></button>
              <button type="button" className={`card-star ${favorite ? 'is-favorite' : ''}`} aria-label={`${favorite ? '取消收藏' : '收藏'}${tool.name}`}
                aria-pressed={favorite} onClick={event => {
                  const star = event.currentTarget.querySelector('svg');
                  if (star) animate(star, [{transform:'scale(1)'}, {transform:favorite ? 'scale(.8)' : 'scale(1.25) rotate(-12deg)'}, {transform:'scale(1)'}], {duration:220});
                  onFavorite(tool.id);
                }}><Star size={15} fill={favorite ? 'currentColor' : 'none'} /></button>
            </div></footer>
          </article>
        </Fragment>;
      })}</div>
      {!visible.length && !scopedTools.length ? <div className="library-empty">
        {mode === 'favorites' ? <Star size={32} aria-hidden="true" /> : <Clock3 size={32} aria-hidden="true" />}
        <h3>{mode === 'favorites' ? '把常用工具收藏到这里' : '暂无最近使用的工具'}</h3>
        <p>{mode === 'favorites' ? '在工具库点击星标，即可在这里找到收藏的工具。' : '打开工具后，这里会记录本次会话使用过的工具。'}</p>
        <button type="button" onClick={onBrowse}>浏览工具库</button>
      </div> : !visible.length && <div className="library-empty">
        <SearchX size={32} aria-hidden="true" />
        <h3>没有匹配的工具</h3>
        <p>{home ? '试试“令牌”“表格”或“驼峰”等关键词，或切换回全部分类。' : '试试其他关键词，或调整分类。'}</p>
        <button type="button" onClick={() => { setResultHistory(null); setCategory('全部'); setQuery(''); }}>清除筛选</button>
      </div>}
  </section>;

  if (!home) return <div className="overview" ref={viewport}>
    <header className="overview-heading"><h1>{mode === 'favorites' ? '我的收藏' : '最近使用'}</h1></header>
    {toolLibrary}
    <footer className="overview-footer"><span><span />所有处理在本地完成</span><span><kbd>{modShortcut('K')}</kbd> 快速打开 <i /> <kbd>{modShortcut('↵')}</kbd> 运行</span></footer>
  </div>;

  const shortcuts = tasks.length
    ? tasks.slice(-3).reverse().map(task => ({ id: task.id, toolId: task.toolId, open: () => onResume(task.id), detail: task.fileName, status: task.status, running: task.status === 'running' }))
    : [...new Set<ToolId>([...favorites, 'json', 'diff', 'timestamp'])].slice(0, 3).map(toolId => ({ id: toolId, toolId, open: () => onChoose(toolId), detail: undefined, status: 'idle' as const, running: false }));
  const topShared = pinnedShared.length
    ? pinnedShared.map(id => sharedModules.find(m => m.id === id)).filter((m): m is WorkspaceModule => !!m).slice(0, 6)
    : sharedModules.slice(0, 4);

  return <div className="overview home-overview" ref={viewport} data-screen={screen}
    onTouchStart={startSwipe} onTouchEnd={endSwipe} onTouchCancel={() => { touchStart.current = null; }}>
    <div className="overview-deck">
      <section className="home-launch" inert={catalogOpen} ref={launchPane} aria-labelledby="overview-title">
        <div className="home-launch-layout">
          <div className="home-launch-content">
            <header className="overview-heading home-heading">
              <h1 id="overview-title">开发工作台</h1>
              <p>粘贴内容，本机即时匹配工具与共享栏目</p>
            </header>
            <SmartOpen onOpen={onDetect} />
            <div className={`home-bento ${topShared.length && onOpenWorkspace ? 'has-shared' : ''}`}>
              <div className="home-bento-card home-bento-primary">
                <div className="home-bento-head">
                  <span>{tasks.length ? '继续工作' : '常用工具'}</span>
                  {tasks.length > 0 && <small>{tasks.length} 个任务</small>}
                </div>
                <div className="quick-start" role="group" aria-label={tasks.length ? '继续工作' : '常用工具'}>
                  {shortcuts.map(({ id, toolId, open, detail, status, running }) => {
                    const tool = tools.find(item => item.id === toolId)!;
                    const Icon = running ? Clock3 : toolIcons[toolId];
                    return <button key={id} type="button" onClick={open} title={detail || (running ? '正在后台处理' : tool.name)}>
                      {tasks.length > 0 && <i className={`bento-dot dot-${status}`} aria-hidden="true" />}
                      <Icon size={14} aria-hidden="true" />
                      <span>{tool.name}</span>
                      {detail && <small className="bento-detail">{detail}</small>}
                    </button>;
                  })}
                </div>
              </div>
              {topShared.length > 0 && onOpenWorkspace && <SharedShortcuts items={topShared} pinned={pinnedShared.length > 0} open={onOpenWorkspace} search={onOpenSearch} />}
            </div>
          </div>
          <button type="button" ref={launchLink} className="overview-library-entry" aria-controls="overview-library"
            title="向下滚动或点击浏览工具库" onClick={() => changeScreen('library')}>浏览工具库<ChevronDown size={17} aria-hidden="true" /></button>
        </div>
      </section>
      <section id="overview-library" className="home-catalog" aria-labelledby="overview-library-title" inert={!catalogOpen} ref={libraryPane}>
        {toolLibrary}
      </section>
    </div>
  </div>;
}
