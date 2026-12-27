import { useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, List, Minimize, Search, X } from 'lucide-react';
import { DockButton, DockTools, useDockPanels } from './SessionDock';

type Entry = { id: number; name: string; protocol: string; address: string };
type Props = {
  entries: Entry[]; selected?: number; select: (id: number) => void; close: (id: number) => void;
  back: () => void; exit: () => void; tools: (element: HTMLDivElement | null) => void;
  summary: (element: HTMLDivElement | null) => void;
};

export default function FullscreenSessions({ entries, selected, select, close, back, exit, tools, summary }: Props) {
  const { pane, setPane, id } = useDockPanels();
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null), quick = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const index = Math.max(0, entries.findIndex(entry => entry.id === selected));
  const start = Math.min(index - index % 3, Math.max(0, entries.length - 3));
  const visible = entries.slice(start, start + 3);
  const needle = query.trim().toLowerCase();
  const matches = entries.filter(entry => [entry.name, entry.address, entry.protocol, '#' + entry.id]
    .some(value => value.toLowerCase().includes(needle)));

  useEffect(() => {
    if (pane === 'sessions') {
      search.current?.focus({ preventScroll: true });
      list.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
    }
    else setQuery('');
  }, [pane]);

  function switchTo(entry: Entry) {
    select(entry.id); setPane(null);
    requestAnimationFrame(() => quick.current?.querySelector<HTMLElement>('[aria-selected=true]')?.focus({ preventScroll: true }));
  }
  function suffix(entry: Entry) {
    return entries.some(other => other.id !== entry.id && other.name === entry.name) ? ' #' + entry.id : '';
  }
  return <>
    <div className="lan-dock-bar">
      <div className="lan-quick-switch">
        {entries.length > 3 && <button className="lan-dock-button" aria-label="上一个会话" title="上一个会话"
          onClick={() => switchTo(entries[(index + entries.length - 1) % entries.length])}><ChevronLeft size={15} /></button>}
        <div className="lan-quick-tabs" role="tablist" aria-label="快速切换会话" ref={quick}
          onKeyDown={event => {
            const next = { ArrowLeft: (index + entries.length - 1) % entries.length, ArrowRight: (index + 1) % entries.length,
              Home: 0, End: entries.length - 1 }[event.key];
            if (next !== undefined) { event.preventDefault(); switchTo(entries[next]); }
          }}>
          {visible.map(entry => <button type="button" role="tab" key={entry.id} aria-selected={entry.id === selected}
            aria-controls={'lan-tab-' + entry.id} tabIndex={entry.id === selected ? 0 : -1}
            title={entry.name + suffix(entry) + ' · ' + entry.address} onClick={() => switchTo(entry)}>
            <small>{entry.protocol}{suffix(entry)}</small><span>{entry.name}</span>
          </button>)}
        </div>
        {entries.length > 3 && <button className="lan-dock-button" aria-label="下一个会话" title="下一个会话"
          onClick={() => switchTo(entries[(index + 1) % entries.length])}><ChevronRight size={15} /></button>}
      </div>
      <div className="lan-dock-actions">
        <div className="lan-dock-summary" ref={summary} />
        <DockButton panel="sessions" count={entries.length} /><DockButton panel="tools" />
        <div className="lan-dock-exits">
          <button className="lan-dock-button" title="返回主机列表" aria-label="返回主机列表" onClick={back}><List size={17} /></button>
          <button className="lan-dock-button" title="退出全屏" aria-label="退出全屏" onClick={exit}><Minimize size={17} /></button>
        </div>
      </div>
    </div>
    <section className="lan-session-directory" id={id + 'sessions'} aria-label="全部会话" hidden={pane !== 'sessions'}>
      <label className="lan-dock-search"><Search size={15} />
        <input ref={search} value={query} aria-label="搜索已打开的会话" placeholder="搜索名称、协议或地址"
          onChange={event => setQuery(event.target.value)} onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && matches.length === 1) switchTo(matches[0]);
            if (event.key === 'ArrowDown') { event.preventDefault(); list.current?.querySelector('button')?.focus(); }
          }} />
      </label>
      <ul ref={list}>{matches.map(entry => <li key={entry.id}>
        <button className="lan-session-pick" aria-current={entry.id === selected || undefined} onClick={() => switchTo(entry)}>
          <small>{entry.protocol}</small><span><strong>{entry.name}{suffix(entry)}</strong><code>{entry.address}</code></span>
          {entry.id === selected && <Check size={16} aria-label="当前会话" />}
        </button>
        <button className="lan-dock-button" title="关闭此会话" aria-label={'关闭 ' + entry.name + suffix(entry) + ' 的会话'}
          onClick={() => { close(entry.id); requestAnimationFrame(() => search.current?.focus({ preventScroll: true })); }}><X size={15} /></button>
      </li>)}</ul>
      {!matches.length && <p role="status">没有匹配的会话</p>}
    </section>
    <DockTools target={tools} />
  </>;
}
