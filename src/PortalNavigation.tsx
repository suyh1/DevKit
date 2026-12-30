import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Clock3, Pin, Search } from 'lucide-react';
import { sharedGroupFor, sharedModuleGroups, type WorkspaceModuleId as Page } from './catalog';
import { workspaceModuleNav } from './ui';
import { visiblePins } from './portal-order';
import SegmentedControl from './SegmentedControl';

type Entry = { id: Page; name: string };
type View = 'grouped' | 'custom';

export default function PortalNavigation({ modules, page, navigate, pinned, recentPages, view, onViewChange, onTogglePin, onManage, feedback }: {
  modules: Entry[];
  page?: Page;
  navigate: (page: Page) => void;
  pinned: readonly Page[];
  recentPages: readonly Page[];
  view: View;
  onViewChange: (next: View) => void;
  feedback: string;
  onManage: (trigger: HTMLButtonElement) => void;
  onTogglePin: (id: Page) => void;
}) {
  const [filter, setFilter] = useState('');
  const current = modules.find(item => item.id === page);
  const query = modules.length > 1 ? filter.trim().toLowerCase() : '';
  const grouped = modules.length >= 6 && view === 'grouped' && !query;
  const favorites = query ? [] :
    pinned.map(id => modules.find(item => item.id === id)).filter((item): item is Entry => !!item);
  const [expanded, setExpanded] = useState(false);
  const [capacity, setCapacity] = useState(4);
  const scroll = useRef<HTMLDivElement>(null);
  const previous = useRef(0);
  const shown = visiblePins(favorites, current, capacity, expanded);
  const searching = !!query;
  useLayoutEffect(() => {
    const pane = scroll.current!;
    if (!searching) pane.scrollTop = previous.current;
    else pane.scrollTop = 0;
    const measure = () => {
      const columns = pane.clientWidth >= 462 ? 3 : pane.clientWidth >= 246 ? 2 : 1;
      setCapacity(columns * (window.innerHeight < 480 ? 1 : 2));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [searching]);
  const matches = modules.filter(m => query
    ? `${m.name} ${m.id} ${sharedGroupFor(m.id).name} ${workspaceModuleNav[m.id].hint}`.toLowerCase().includes(query)
    : !favorites.includes(m));
  function renderItem(module: Entry) {
    const { Icon } = workspaceModuleNav[module.id];
    const isPinned = pinned.includes(module.id);
    return <div key={module.id} className="portal-nav-row">
      <button type="button" aria-current={page === module.id ? 'page' : undefined} title={module.name} onClick={() => navigate(module.id)}>
        <Icon size={16}/><span>{module.name}</span>
        {module.id !== page && recentPages.includes(module.id) && <Clock3 size={13} aria-label="最近访问" />}
      </button>
      <button type="button" className={`portal-nav-pin ${isPinned ? 'is-pinned' : ''}`} title={isPinned ? '取消置顶' : '置顶到常用区'}
        aria-label={`${isPinned ? '取消置顶' : '置顶'}${module.name}`} aria-pressed={isPinned} onClick={() => onTogglePin(module.id)}>
        <Pin size={14} fill={isPinned ? 'currentColor' : 'none'} />
      </button>
    </div>;
  }

  return <nav className="portal-navigation" aria-label="共享模块">
    <div className="portal-nav-tools">
      {current && <strong className="portal-nav-now">当前栏目 · {current.name}</strong>}
      {modules.length > 1 && <div className="shared-panel-search">
        <Search size={15} aria-hidden/>
        <input type="search" value={filter} onChange={e => {
          if (!query) previous.current = scroll.current?.scrollTop ?? 0;
          setFilter(e.target.value);
        }} placeholder="搜索栏目或分组" aria-label="筛选共享栏目" />
      </div>}
      {modules.length >= 6 && !query && <SegmentedControl label="共享栏目展示方式" value={view}
        options={[{value:'grouped',label:'按分组'},{value:'custom',label:'自定义'}]} onChange={onViewChange}/>}
      {feedback && <span className="portal-pin-feedback" role="status">{feedback}</span>}
    </div>
    <div className="portal-nav-scroll" ref={scroll}>
      {!query && (favorites.length ? <section className="portal-pinned-section">
        <div className="portal-pin-heading">
          <strong>固定栏目 · {favorites.length}</strong>
          {favorites.length > capacity && <button type="button" className="text-button" aria-expanded={expanded}
            aria-controls="portal-pins" onClick={() => { setExpanded(!expanded); scroll.current?.scrollTo({ top: 0 }); }}>
            {expanded ? '收起' : <><span className="portal-pin-expand-prefix">展开</span>其余 {favorites.length - capacity} 项</>}<ChevronDown size={14}/>
          </button>}
          <button type="button" className="text-button" aria-haspopup="dialog" aria-label="管理固定栏目"
            onClick={e => onManage(e.currentTarget)}>管理</button>
        </div>
        <div id="portal-pins" className="portal-pinned-list" role="group" aria-label="常用置顶栏目">
        {shown.map(item => {
          const { Icon } = workspaceModuleNav[item.id];
          return <button type="button" key={item.id} className="portal-pinned-btn" aria-current={page === item.id ? 'page' : undefined}
            title={item.name} onClick={() => navigate(item.id)}><Icon size={15} className="shared-pinned-icon"/><span className="portal-pinned-name">{item.name}</span></button>;
        })}
        </div>
      </section> : <p className="portal-pin-feedback">点击图钉，将常用栏目固定在这里。</p>)}
      {query && !matches.length && <p className="category-filter-empty">没有匹配的共享栏目
        <button type="button" className="text-button" onClick={() => setFilter('')}>清除筛选</button></p>}
      {grouped ? sharedModuleGroups.map(group => {
        const items = matches.filter(m => (group.ids as readonly string[]).includes(m.id));
        if (!items.length) return null;
        return <details key={group.id} className="portal-nav-group" open={matches.length <= 8 || items.some(item=>item.id===page)}>
          <summary>
            <span className="shared-group-title"><span className="shared-group-dot" aria-hidden/><span>{group.name}</span></span>
            <span className="shared-group-meta"><small>{items.length}</small><ChevronRight size={14} className="shared-group-chevron" aria-hidden/></span>
          </summary>
          <div className="portal-nav-group-items">{items.map(renderItem)}</div>
        </details>;
      }) : matches.map(renderItem)}
    </div>
  </nav>;
}
