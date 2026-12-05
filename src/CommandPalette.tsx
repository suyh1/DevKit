import { TextInput } from './TextControl';
import { MotionReveal, MotionGroup } from './Motion';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { animate, reducedMotion } from './motion-primitives';
import { Search, ArrowUp, ArrowDown, CornerDownLeft, X, SearchX } from 'lucide-react';
import type { ToolId } from './tools';
import { toolIcons, categoryMeta } from './ui';
import { searchTools } from './discovery';
import { openWorkspaceLink, parseWorkspaceLink, workspaceSearch } from './workspace-links';
import type { WorkspacePage, WorkspaceResult } from './workspace-links';
import { workspaceModuleNav } from './ui';
import { shiftEnterShortcut } from './platform-keys';

export default function CommandPalette({ open, onClose, onChoose, favorites = [], recent = [], pages = [] }: { open: boolean; onClose: () => void; onChoose?: (id: ToolId, fresh?: boolean) => void; favorites?: ToolId[]; recent?: ToolId[]; pages?: WorkspacePage[] }) {
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null), results = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(''), [selection, setSelection] = useState('');
  const [scope, setScope] = useState<'all' | 'tool' | 'shared'>('all');
  const [resources, setResources] = useState<WorkspaceResult[]>([]);
  const [limit, setLimit] = useState(70);
  const [indexState, setIndexState] = useState<'loading' | 'ready' | 'partial'>('loading');
  const composing = useRef(false);
  const pageKey = pages.join(',');
  useEffect(() => {
    setResources([]);
    if (!open) return;
    let live = true;
    setIndexState('loading');
    void workspaceSearch(pages, next => { if (live) setResources(previous => [...previous, ...next]); }).then(states => {
      if (live) setIndexState(states.some(state => state.status === 'rejected') ? 'partial' : 'ready');
    });
    return () => { live = false; };
  }, [open, pageKey]);
  const allMatches = onChoose ? searchTools(query, favorites, recent) : [];
  const terms = query.trim().toLowerCase().split(/\s+/);
  const hashAt = query.indexOf('#');
  const pasted = hashAt >= 0 ? parseWorkspaceLink(query.slice(hashAt).trim()) : undefined;
  const allShared = pasted && pages.includes(pasted.page) ? [{ ...pasted, label: '打开资源链接', detail: pasted.page }] : resources.filter(item => pages.includes(item.page) && (query || !item.id) && terms.every(term => `${item.label} ${item.detail} ${item.page}`.toLowerCase().includes(term)));
  const showScopes = !!onChoose && pages.length > 0;
  const local = !showScopes || scope !== 'shared' ? allMatches : [];
  const remote = !showScopes || scope !== 'tool' ? allShared : [];
  const total = local.length + remote.length;
  const matches = local.slice(0, limit), shared = remote.slice(0, Math.max(0, limit - matches.length));
  const keys = [...matches.map(item => 'tool:' + item.id), ...shared.map(item => JSON.stringify([item.page, item.id, item.host]))];
  const index = Math.max(0, keys.indexOf(selection));
  function resetSelection() { setSelection(''); setLimit(70); }
  function showMore() {
    const next = local[limit] ? 'tool:' + local[limit].id : remote[limit - local.length];
    if (next) setSelection(typeof next === 'string' ? next : JSON.stringify([next.page, next.id, next.host]));
    setLimit(count => count + 70); input.current?.focus();
  }
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!open) { if (element.open) element.close(); return; }
    composing.current = false; setQuery(''); resetSelection(); setScope('all');
    const trigger = document.activeElement;
    const origin = trigger?.matches('[data-search-capsule]') && !reducedMotion() ? trigger.getBoundingClientRect() : null;
    element.toggleAttribute('data-capsule', !!origin);
    if (!element.open) element.showModal();
    input.current?.focus();
    if (!origin) return;
    const panel = element.getBoundingClientRect();
    const dx = origin.left + origin.width / 2 - panel.left - panel.width / 2;
    const dy = origin.top + origin.height / 2 - panel.top - panel.height / 2;
    // Clip the full-size panel so the type inside never stretches.
    const clip = `inset(calc(50% - ${origin.height / 2}px) calc(50% - ${origin.width / 2}px) round ${origin.height / 2}px)`;
    element.style.setProperty('--capsule-clip', clip);
    element.style.setProperty('--capsule-offset', `${dx}px ${dy}px`);
    const motion = animate(element, [
      { clipPath: clip, translate: `${dx}px ${dy}px` },
      { clipPath: `inset(0px round ${getComputedStyle(element).borderRadius})`, translate: '0px 0px' },
    ], { duration: 360, easing: 'cubic-bezier(.22,.82,.23,1)' });
    return () => motion?.cancel();
  }, [open]);
  useEffect(() => { if (dialog.current?.open) results.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [index, query, scope]);
  function choose(position: number, fresh = false) {
    onClose();
    const match = matches[position], resource = shared[position - matches.length];
    if (match) onChoose?.(match.id, fresh);
    else if (resource) openWorkspaceLink(resource.page, resource.id);
  }
  return <dialog ref={dialog} className="command-dialog motion-native" aria-label={onChoose ? '搜索工具与资源' : '搜索共享资源'} onCancel={event => { event.preventDefault(); if (!composing.current) onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="command-search"><Search size={20} /><TextInput embedded ref={input} aria-label={onChoose ? '搜索全部工具' : '搜索共享资源'} role="combobox" aria-expanded="true" aria-controls="command-results" aria-activedescendant={index < total ? `command-${index}` : undefined} autoComplete="off" placeholder={onChoose ? '搜索工具、共享栏目或资源…' : '搜索栏目、实例、接口或监控…'} value={query} onChange={event => { setQuery(event.target.value); resetSelection(); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onKeyDown={event => {
      if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) { event.stopPropagation(); return; }
      if (event.key === 'ArrowDown') { event.preventDefault(); if (index + 1 === keys.length && keys.length < total) showMore(); else setSelection(keys[Math.min(index + 1, keys.length - 1)] || ''); }
      if (event.key === 'ArrowUp') { event.preventDefault(); setSelection(keys[Math.max(0, index - 1)] || ''); }
      if (event.key === 'Enter' && index < total) { event.preventDefault(); choose(index, event.shiftKey); }
    }} /><button className="icon-button" aria-label="关闭搜索" onClick={onClose}><X size={17} /></button></div>
    {showScopes && <div className="command-scopes" role="group" aria-label="搜索范围">
      {([['all', `全部 (${allMatches.length + allShared.length})`], ['tool', `本机 (${allMatches.length})`], ['shared', `共享 (${allShared.length})`]] as const).map(([value, label]) => (
        <button key={value} type="button" className={scope === value ? 'selected' : ''} aria-label={value === 'tool' ? `本机工具 (${allMatches.length})` : value === 'shared' ? `共享与资源 (${allShared.length})` : label} aria-pressed={scope === value}
          onMouseDown={event => event.preventDefault()} onClick={() => { setScope(value); resetSelection(); input.current?.focus(); }}>{label}</button>
      ))}
    </div>}
    <div className="command-section-label" role="status">{keys.length < total ? `已显示 ${keys.length} / ${total}` : query ? `找到 ${total} 项` : '快速打开'}{scope !== 'tool' && (indexState === 'loading' ? ' · 正在读取资源' : indexState === 'partial' ? ' · 部分来源读取失败' : '')}{matches[index] && <span className="command-key-hint"> · {shiftEnterShortcut()} 新建任务</span>}</div>
    <MotionReveal><MotionGroup groupRef={results} className="command-results" id="command-results" role="listbox" aria-label="搜索结果">
      {!total && <div className="command-empty"><SearchX size={30} /><strong>暂时没有匹配结果</strong>{showScopes && scope !== 'all' && <button type="button" onClick={() => { setScope('all'); resetSelection(); input.current?.focus(); }}>搜索全部范围</button>}</div>}
      {matches.map((tool, position) => { const Icon = toolIcons[tool.id]; return <button key={tool.id} id={`command-${position}`} role="option" tabIndex={-1} onMouseDown={event => event.preventDefault()} aria-selected={index === position} className={`command-result ${index === position ? 'selected' : ''}`} onMouseMove={() => setSelection(keys[position])} onClick={() => choose(position)}><span className={`tool-icon category-${categoryMeta[tool.category].key}`}><Icon size={18} /></span><span><strong>{tool.name}</strong><small>{tool.english}</small></span><span className="command-category">{tool.category}</span><CornerDownLeft size={15} /></button>; })}
      {shared.map((resource, offset) => {
        const position = matches.length + offset, { Icon } = workspaceModuleNav[resource.page];
        return <button key={keys[position]} id={`command-${position}`} role="option" tabIndex={-1} onMouseDown={event => event.preventDefault()} aria-selected={index === position} className={`command-result ${index === position ? 'selected' : ''}`} onMouseMove={() => setSelection(keys[position])} onClick={() => choose(position)}><span className="tool-icon"><Icon size={18} /></span><span><strong>{resource.label}</strong><small>{resource.detail}</small></span><CornerDownLeft size={15} /></button>;
      })}
    </MotionGroup></MotionReveal>
    {keys.length < total && <button className="secondary-button command-more" onClick={showMore}>显示更多</button>}
    <div className="command-footer"><span><ArrowUp size={12} /><ArrowDown size={12} />选择</span><span><CornerDownLeft size={12} />打开</span><span><kbd>Esc</kbd>关闭</span></div>
  </dialog>;
}
