import { useActiveCatalog } from './active-catalog';
import { TextInput } from './TextControl';
import { animate } from './motion-primitives';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type TouchEvent } from 'react';
import { ArrowUp, ArrowUpRight, ArrowRight, Clock3, Library, LayoutGrid, List, Plus, Search, SearchX, Star } from 'lucide-react';
import { MotionGroup, useMotionList } from './Motion';
import { expandToolCard, useCardLight } from './tool-card-motion';
import SegmentedControl from './SegmentedControl';
import SmartOpen, { type OpenDetection } from './SmartOpen';
import { searchToolResults } from './discovery';
import { useTaskSuggestion } from './useTaskSuggestion';
import type { Options, ToolId } from './tools';
import type { WorkspaceModule, WorkspaceModuleId } from './catalog';
import { categoryIcons, categoryMeta, toolIcons, workspaceModuleNav } from './ui';
import type { Task } from './workbench';
import { modShortcut } from './platform-keys';

export type OverviewScreen = 'launch' | 'library';
export const overviewPages = [
  { mode: 'home', label: '工作台', Icon: LayoutGrid },
  { mode: 'favorites', label: '我的收藏', Icon: Star },
  { mode: 'recent', label: '最近使用', Icon: Clock3 },
] as const;
export type OverviewMode = typeof overviewPages[number]['mode'];
export const isOverviewMode = (page: string): page is OverviewMode => overviewPages.some(item => item.mode === page);

type Props = Record<Exclude<OverviewMode, 'home'>, readonly ToolId[]> & {
  onDetect: OpenDetection;
  onChoose: (id: ToolId, fresh?: boolean, trigger?: HTMLButtonElement, options?: Options) => void;
  onFavorite: (id: ToolId) => void;
  mode: OverviewMode;
  homeVisit: { screen: OverviewScreen };
  onBrowse: () => void;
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

import { useLayout,extensionKey } from './AppearanceExtensions';
export default function Overview({ onDetect, onChoose, favorites, onFavorite, mode, homeVisit, onBrowse, recent, tasks, onResume, sharedModules = [], pinnedShared = [], onOpenWorkspace, onOpenSearch, library, onLibrary }: Props) {
  const { tools, categories, hasTool } = useActiveCatalog();
  const { widgets }=useLayout();
  const categoryOrder = categories.map(item => item.name);
  const [screen, setScreen] = useState<OverviewScreen>(homeVisit.screen);
  const [category, setCategory] = useState('全部');
  const [query, setQuery] = useState('');
  const home = mode === 'home';
  const catalogOpen = screen === 'library';
  const scopeIds = home ? null : { favorites, recent }[mode];
  const scopedTools = scopeIds ? tools.filter(tool => scopeIds.includes(tool.id)) : tools;
  const { action: suggestion, pending, unavailable, retry } = useTaskSuggestion(home && !catalogOpen ? '' : query);
  const matches = searchToolResults(query, favorites, recent, suggestion ?? null).filter(({ item }) => hasTool(item.id) && (!scopeIds || scopeIds.includes(item.id)));
  const visible = category === '全部' ? matches : matches.filter(({ item }) => item.category === category);
  const sharedAction = home && (category === '全部' || !visible.length) && suggestion?.kind === 'workspace' &&
    sharedModules.some(module => module.id === suggestion.id) ? suggestion : undefined;
  const grid = useRef<HTMLDivElement>(null);
  const libraryVisible = !home || catalogOpen;
  useCardLight(grid, libraryVisible && library === 'grid');
  useMotionList(grid, visible.map(({ item }) => item.id).join('|') + library, !!query, libraryVisible);

  const viewport = useRef<HTMLDivElement>(null);
  const launchPane = useRef<HTMLElement>(null);
  const libraryPane = useRef<HTMLElement>(null);
  const launchLink = useRef<HTMLButtonElement>(null);
  const libraryOrigin = useRef<HTMLButtonElement | null>(null);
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
    setScreen(homeVisit.screen);
    if (homeVisit.screen === 'library') focusAfterSwitch.current = 'heading';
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

  const toolLibrary = <section className="tool-library">
      <div className="library-heading">
        <div className={home ? 'home-library-title' : undefined}>
          {home && <button className="overview-back icon-button" type="button" aria-label="回到总览" title="回到总览" onClick={() => changeScreen('launch')}><ArrowUp size={17} aria-hidden="true" /></button>}
          <h2 id={home ? 'overview-library-title' : undefined} ref={libraryTitle} tabIndex={home ? -1 : undefined}>{home ? '工具库' : '工具'}<span>{visible.length}</span></h2>
        </div>
        <div className="library-controls">
          <div className="library-search">
            <Search size={16} aria-hidden="true" />
            <TextInput embedded ref={search} aria-label="筛选工具库" placeholder="搜工具或用途，如“压缩包对比”" value={query} onChange={event => {
              if (libraryPane.current) libraryPane.current.scrollTop = 0;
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
      <label className="library-compact-filter">
        <span>分类</span>
        <select aria-label="筛选工具分类" value={category} onChange={event => {
          if (libraryPane.current) libraryPane.current.scrollTop = 0;
          setCategory(event.target.value);
        }}>
          {['全部', ...categoryOrder].map(name => <option key={name} value={name}>{name}（{name === '全部' ? matches.length : matches.filter(({ item }) => item.category === name).length}）</option>)}
        </select>
        <span>{tasks.length} 个任务</span>
      </label>
      {home ? <MotionGroup className="library-category-strip" role="group" aria-label="按工具分类筛选">
          {['全部', ...categoryOrder].map(name => <button type="button" key={name} aria-pressed={category === name}
            className={[(category === name ? 'selected' : ''), name === '全部' ? '' : 'category-' + categoryMeta[name].key].join(' ')} onClick={() => {
              if (libraryPane.current) libraryPane.current.scrollTop = 0;
              setCategory(name);
            }}>
            {name}<span>{name === '全部' ? matches.length : matches.filter(({ item }) => item.category === name).length}</span>
          </button>)}
      </MotionGroup> : <MotionGroup className="category-filters" role="group" aria-label="按类别筛选">
          {['全部', ...categoryOrder].map(name => <button type="button" key={name} aria-pressed={category === name}
            className={category === name ? 'selected' : ''} onClick={() => setCategory(name)}>
            {name}<span>{name === '全部' ? matches.length : matches.filter(({ item }) => item.category === name).length}</span>
          </button>)}
      </MotionGroup>}
      {sharedAction && <button type="button" className="smart-suggestion library-shared-action" onClick={() => onDetect(sharedAction)}>
        <span><strong>{sharedAction.reason}</strong><small>共享栏目 · {sharedAction.name}</small></span><ArrowRight size={15} />
      </button>}
      <div ref={grid} className={`tool-grid ${library === 'list' ? 'tool-list' : ''}`}>{visible.map(({ item: tool, action }) => {
        const options = action?.kind === 'tool' ? action.options : undefined;
        const Icon = toolIcons[tool.id];
        const meta = categoryMeta[tool.category];
        const favorite = favorites.includes(tool.id);
        const openCount = tasks.filter(task => task.toolId === tool.id).length;
        return <article className={`tool-card category-${meta.key}`} key={tool.id} data-motion-key={tool.id}>
          <button type="button" className="tool-card-open" onClick={event => {
            const trigger = event.currentTarget;
            expandToolCard(trigger.closest('article')!, () => onChoose(tool.id, false, trigger, options));
          }}>
            <div className="tool-card-top">
              <span className="tool-icon"><Icon size={20} aria-hidden="true" /></span>
              {openCount > 0 ? <span className="card-open-badge" aria-label={`已打开 ${openCount} 个任务`}>已开 {openCount}</span> : <ArrowUpRight className="card-arrow" size={16} aria-hidden="true" />}
            </div>
            <div className="tool-card-copy">
              <div className="tool-card-title"><h3>{tool.name}</h3></div>
              <p>{action ? `${action.reason}。 ${tool.description}` : tool.description}</p>
            </div>
          </button>
          <footer>{category === '全部' && <span>{tool.category}</span>}<div>
            <button type="button" className="card-star" title="新建独立任务" aria-label={`新建${tool.name}任务`} onClick={event => onChoose(tool.id, true, event.currentTarget, options)}><Plus size={15} /></button>
            <button type="button" className={`card-star ${favorite ? 'is-favorite' : ''}`} aria-label={`${favorite ? '取消收藏' : '收藏'}${tool.name}`}
              aria-pressed={favorite} onClick={event => {
                const star = event.currentTarget.querySelector('svg');
                if (star) animate(star, [{transform:'scale(1)'}, {transform:favorite ? 'scale(.8)' : 'scale(1.25) rotate(-12deg)'}, {transform:'scale(1)'}], {duration:220});
                onFavorite(tool.id);
              }}><Star size={15} fill={favorite ? 'currentColor' : 'none'} /></button>
          </div></footer>
        </article>;
      })}</div>
      {!tools.length ? <div className="library-empty">
        <h3 role="status">当前没有可用工具</h3>
        <p>请在设置中检查已启用的工具和插件。</p>
      </div> : !visible.length && !scopedTools.length ? <div className="library-empty">
        {mode === 'favorites' ? <Star size={32} aria-hidden="true" /> : <Clock3 size={32} aria-hidden="true" />}
        <h3>{mode === 'favorites' ? '把常用工具收藏到这里' : '暂无最近使用的工具'}</h3>
        <p>{mode === 'favorites' ? '在工具库点击星标，即可在这里找到收藏的工具。' : '打开工具后，这里会记录本次会话使用过的工具。'}</p>
        <button type="button" onClick={onBrowse}>浏览工具库</button>
      </div> : !visible.length && !sharedAction && <div className="library-empty">
        <SearchX size={32} aria-hidden="true" />
        <h3 role="status">{pending ? '正在本地匹配操作…' : matches.length ? '当前分类没有匹配的工具' : '没有找到匹配的工具'}</h3>
        {unavailable && <button type="button" onClick={retry}>重试本地语义匹配</button>}
        {matches.length > 0
          ? <button type="button" onClick={() => { setCategory('全部'); search.current?.focus(); }}>查看全部分类的 {matches.length} 个结果</button>
          : <><p>试试输入想做的事，例如“截图找不同”或“文本去重”。</p>
            <button type="button" onClick={() => { setCategory('全部'); setQuery(''); search.current?.focus(); }}>清除筛选</button></>}
      </div>}
  </section>;

  if (!home) return <div className="overview" ref={viewport}>
    <header className="overview-heading"><h1>{mode === 'favorites' ? '我的收藏' : '最近使用'}</h1></header>
    {toolLibrary}
    <footer className="overview-footer"><span><span />所有处理在本地完成</span><span><kbd>{modShortcut('K')}</kbd> 快速打开 <i /> <kbd>{modShortcut('↵')}</kbd> 运行</span></footer>
  </div>;

  const runningCount = tasks.filter(task => task.status === 'running').length;
  const stateText = { idle:'待处理', running:'运行中', success:'已完成', error:'失败', stale:'需重新运行', cancelled:'已取消' };
  const shortcuts = tasks.length
    ? tasks.slice(-3).reverse().map(task => {
        const siblings = tasks.filter(item => item.toolId === task.toolId && item.fileName === task.fileName);
        const ordinal = siblings.length > 1 ? '任务 ' + (siblings.findIndex(item => item.id === task.id) + 1) : '';
        return { id:task.id, toolId:task.toolId, open:() => onResume(task.id), detail:[task.fileName || task.originFile, ordinal].filter(Boolean).join(' · '), status:task.status, running:task.status === 'running' };
      })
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
              <div><h1 id="overview-title">开发工作台</h1>
                <p>{categoryOrder.length} 个分类 · {tools.length} 个本机工具 · {sharedModules.length} 个共享栏目</p></div>
              <button ref={launchLink} type="button" className="overview-library-entry" aria-controls="overview-library" onClick={event => { libraryOrigin.current = event.currentTarget; changeScreen('library'); }}>
                <Library size={16} />浏览工具库<ArrowRight size={15} /></button>
            </header>
            <SmartOpen onOpen={onDetect} />
            {widgets.map(widget=>{
              const ids=(widget.read==='history'?recent:favorites).filter(hasTool).slice(0,widget.layout.limit);
              return <section className="recent-extension" key={extensionKey(widget)} data-layout-widget={widget.key} aria-label={widget.name}>
                <strong>{widget.name}</strong>
                {ids.map(id=><button key={id} type="button" className="secondary-button" onClick={()=>onChoose(id)}>{tools.find(t=>t.id===id)?.name}</button>)}
                {!ids.length && <small>{widget.read==='history'?'使用工具后会显示在这里':'收藏工具后会显示在这里'}</small>}
              </section>;
            })}
            <div className={`home-bento ${topShared.length && onOpenWorkspace ? 'has-shared' : ''}`}>
              <div className="home-bento-card home-bento-primary">
                <div className="home-bento-head">
                  <span>{tasks.length ? '继续工作' : '常用工具'}</span>
                  <small>{tasks.length ? `已打开 ${tasks.length} 个${runningCount ? ` · 其中 ${runningCount} 个运行中` : ''}` : '快捷打开'}</small>
                </div>
                <div className="quick-start" role="group" aria-label={tasks.length ? '继续工作' : '常用工具'}>
                  {shortcuts.map(({ id, toolId, open, detail, status, running }) => {
                    const tool = tools.find(item => item.id === toolId)!;
                    const Icon = running ? Clock3 : toolIcons[toolId];
                    return <button key={id} type="button" onClick={open} title={detail || (running ? '正在后台处理' : tool.name)}>
                      {tasks.length > 0 && <i className={`bento-dot dot-${status}`} aria-hidden="true" />}
                      <Icon size={14} aria-hidden="true" />
                      <span className="shortcut-copy"><strong>{tool.name}</strong>{!tasks.length && <small>{tool.description}</small>}</span>
                      {tasks.length > 0 && <small className="bento-detail">{[detail, stateText[status]].filter(Boolean).join(' · ')}</small>}
                    </button>;
                  })}
                </div>
              </div>
              {topShared.length > 0 && onOpenWorkspace && <div className="home-bento-card home-bento-shared">
                <div className="home-bento-head">
                  <span>{pinnedShared.length ? '常用置顶 · 共享栏目' : '常用共享栏目'}</span>
                  {onOpenSearch && <button type="button" className="home-bento-link" onClick={onOpenSearch}>搜索 <kbd>{modShortcut('K')}</kbd></button>}
                </div>
                <div className="home-shared-shortcuts" role="group" aria-label="常用共享栏目快捷入口">
                  {topShared.map(item => {
                    const { Icon } = workspaceModuleNav[item.id];
                    return <button key={item.id} type="button" onClick={() => onOpenWorkspace(item.id)} title={item.name}>
                      <Icon size={14} aria-hidden="true" />
                      <span className="shortcut-copy"><strong>{item.name}</strong><small>{workspaceModuleNav[item.id].hint}</small></span>
                    </button>;
                  })}
                </div>
              </div>}
            </div>
            <section className="home-directory" aria-label="按分类浏览工具库">
              <h2>工具目录</h2>
              <div className="directory-index">{categories.map(item => {
                const Icon = categoryIcons[item.key as keyof typeof categoryIcons];
                return <button type="button" key={item.key} className={'category-' + item.key} aria-controls="overview-library"
                  title={item.description} onClick={event => {
                    libraryOrigin.current = event.currentTarget;
                    setQuery(''); setCategory(item.name);
                    if (libraryPane.current) libraryPane.current.scrollTop = 0;
                    changeScreen('library');
                  }}>
                  <span><Icon size={17} aria-hidden="true" /><small>{item.ids.length}</small></span>
                  <strong>{item.name}</strong>
                </button>;
              })}</div>
            </section>
          </div>
        </div>
      </section>
      <section id="overview-library" className="home-catalog" aria-labelledby="overview-library-title" inert={!catalogOpen} ref={libraryPane}>
        {toolLibrary}
      </section>
    </div>
  </div>;
}
