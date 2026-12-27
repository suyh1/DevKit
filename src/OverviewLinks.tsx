import { useLayoutEffect, useRef } from 'react';
import { ChevronRight, Star } from 'lucide-react';
import type { Layout } from './AppearanceExtensions';
import type { ToolId, tools } from './tools';
import { categoryMeta, toolIcons } from './ui';

type Tool = (typeof tools)[number];

export function linkedTools(widget: Layout, favorites: readonly ToolId[], historyTools: readonly ToolId[],
  hasTool: (id: ToolId) => boolean) {
  // Only a consented, active entry can select names. No task data is needed.
  const source = widget.read === 'history' ? historyTools : widget.read === 'favorites' ? favorites : [];
  const available = [...new Set(source)].filter(hasTool);
  return { widget, count: available.length, ids: available.slice(0, widget.layout.limit) };
}

export default function OverviewLinks({ widget, count, ids, toolIndex, unavailable, onChoose, onFavorite, onBrowse }:
  ReturnType<typeof linkedTools> & {
    toolIndex: ReadonlyMap<ToolId, Tool>;
    unavailable?: number;
    onChoose: (id: ToolId, fresh: boolean, trigger: HTMLButtonElement) => void;
    onFavorite: (id: ToolId) => void;
    onBrowse: () => void;
  }) {
  const history = widget.read === 'history';
  const region = useRef<HTMLElement>(null);
  const browse = useRef<HTMLButtonElement>(null);
  const removed = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (removed.current === null) return;
    const buttons = region.current?.querySelectorAll<HTMLButtonElement>('.shortcut-open');
    const next = buttons?.[Math.min(removed.current, buttons.length - 1)] ?? browse.current;
    removed.current = null;
    next?.focus();
  }, [ids]);
  return <section className="recent-extension" data-layout-widget={widget.key} data-source={widget.read}
    aria-label={widget.name} ref={region}>
    <div className="home-bento-head">
      <h2>{widget.name} <small aria-label={history ? '显示 ' + ids.length + ' 项' : count + ' 个可用收藏'}>
        {history ? ids.length : count}
      </small></h2>
      <button className="home-bento-link" ref={browse} type="button" onClick={onBrowse}>
        {history ? '全部记录' : '全部收藏'}<ChevronRight size={15} aria-hidden="true" />
      </button>
    </div>
    {!!ids.length && <div className="shortcut-links">
      {ids.map((id, index) => {
        const tool = toolIndex.get(id);
        if (!tool) return null;
        const Icon = toolIcons[id];
        return <div className={'shortcut-item category-' + categoryMeta[tool.category].key} key={id}>
          <button type="button" className="shortcut-open" data-tool-id={id} aria-label={widget.name + ' · ' + tool.name}
            onClick={event => onChoose(id, false, event.currentTarget)}>
            <Icon aria-hidden="true" size={16} /><strong>{tool.name}</strong>
            {history && <ChevronRight aria-hidden="true" size={16} />}
          </button>
          {!history && <button type="button" className="widget-star" aria-pressed="true"
            aria-label={'取消收藏' + tool.name} onClick={() => { removed.current = index; onFavorite(id); }}>
            <Star size={16} fill="currentColor" aria-hidden="true" />
          </button>}
        </div>;
      })}
    </div>}
    {!ids.length && (history || !unavailable) && <p>{history
      ? '打开或恢复工具后，这里会显示最近使用的工具名称。'
      : '还没有收藏。在工具库点按星标即可添加。'}</p>}
    {!history && !!unavailable && <p>{unavailable} 个收藏暂不可用。重新启用相应工具或插件后会再次显示。</p>}
  </section>;
}
