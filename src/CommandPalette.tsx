import { useOfficialPlugins } from './official-plugins';
import { useActiveCatalog } from './active-catalog';
import { TextInput } from './TextControl';
import { MotionReveal, MotionGroup } from './Motion';
import { groupPalette, nextPaletteGroup, paletteGroup } from './surface-layout';
import './surface-navigation.css';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { animate, reducedMotion } from './motion-primitives';
import { Search, ArrowUp, ArrowDown, CornerDownLeft, X, SearchX } from 'lucide-react';
import { tools, type Options, type ToolId } from './tools';
import type { Suggestion } from './detection';
import type { Task } from './workbench';
import { toolIcons, categoryMeta } from './ui';
import { searchToolResults, searchWorkspaceResults } from './discovery';
import { useTaskSuggestion } from './useTaskSuggestion';
import { openWorkspaceLink, parseWorkspaceLink, workspaceSearch } from './workspace-links';
import type { WorkspacePage, WorkspaceResult } from './workspace-links';
import { workspaceModuleNav } from './ui';
import { workspaceModules } from './catalog';
import { shiftEnterShortcut } from './platform-keys';

export default function CommandPalette({ onDetect, activity, open, resumeQuery, onClose, onChoose, favorites = [], recent = [], pages = [], tasks = [], onResume }: { onDetect?: (match: Suggestion) => void; activity?: ReadonlyMap<string,number>; open: boolean; resumeQuery?: boolean; onClose: () => void; onChoose?: (id: ToolId, fresh?: boolean, options?: Options) => void; favorites?: ToolId[]; recent?: ToolId[]; pages?: WorkspacePage[]; tasks?: Task[]; onResume?: (id: string) => void }) {
  const { hasTool } = useActiveCatalog();
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null), results = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(''), [selection, setSelection] = useState('');
  const [scope, setScope] = useState<'all' | 'tool' | 'shared'>('all');
  const [resources, setResources] = useState<WorkspaceResult[]>([]);
  const [limit, setLimit] = useState(70);
  const [indexState, setIndexState] = useState<'loading' | 'ready' | 'partial'>('loading');
  const composing = useRef(false);
  const { action: suggested, pending, unavailable, retry } = useTaskSuggestion(open ? query : '');
  const pageKey = pages.join(',');
  const { revisions } = useOfficialPlugins();
  const failedPages = useRef<WorkspacePage[]>([]);
  const [readAttempt, retryResources] = useState(0);
  const completed = useRef(false);
  // Changing the result filter must not discard a batch while another
  // source is pending. A local-only query still never starts a shared read.
  const wantsResources = open && !!query.trim() && !!pageKey && (scope !== 'tool' || indexState === 'loading');
  useEffect(() => {
    completed.current = false;
    failedPages.current = [];
    setResources([]);
    setIndexState('ready');
  }, [open, pageKey, revisions]);
  useEffect(() => {
    if (!wantsResources || completed.current) return;
    const controller = new AbortController();
    setIndexState('loading');
    let frame = 0;
    let buffer: WorkspaceResult[] = [];
    const publish = () => {
      frame = 0;
      if (!buffer.length || controller.signal.aborted) return;
      const rows = buffer;
      buffer = [];
      setResources(previous => previous.concat(rows));
    };
    const timer = setTimeout(() => {
      const failed = failedPages.current;
      const requested = workspaceModules.filter(item =>
        pages.includes(item.id) && (!failed.length || failed.includes(item.id))).map(item => item.id);
      setResources(previous => failed.length ? previous.filter(row => !failed.includes(row.page)) : []);
      void workspaceSearch(requested, next => {
        if (controller.signal.aborted) return;
        for (const row of next) if (row.id) buffer.push(row);
        if (!frame && buffer.length) frame = requestAnimationFrame(publish);
      }, false, controller.signal).then(states => {
        if (controller.signal.aborted) return;
        cancelAnimationFrame(frame);
        publish();
        failedPages.current = requested.filter((_, index) => states[index]?.status === 'rejected');
        completed.current = !failedPages.current.length;
        setIndexState(completed.current ? 'ready' : 'partial');
      });
    }, 100);
    return () => { clearTimeout(timer); cancelAnimationFrame(frame); controller.abort(); };
  }, [wantsResources, pageKey, revisions, readAttempt]);
  const resourceIndex = useMemo(() => {
    const names = new Map(workspaceModules.map(item => [item.id, item.name]));
    const visible = new Set(pages);
    return resources.filter(item => item.id && visible.has(item.page)).map(item => ({
      item, text: [item.label, item.detail, names.get(item.page), item.page].join(' ').normalize('NFKC').toLowerCase(),
    }));
  }, [resources, pageKey]);
  const toolIndex = useMemo(() => new Map(tools.map(tool => [tool.id, tool])), [hasTool]);
  const showScopes = !!onChoose && pages.length > 0;
  const { entries, localCount, sharedCount } = useMemo(() => {
    if (!open) return { entries: [], localCount: 0, sharedCount: 0 };
    const allMatches = onChoose ? searchToolResults(query, favorites, recent, suggested ?? null).filter(({ item }) => hasTool(item.id)) : [];
    const normalized = query.normalize('NFKC').trim().toLowerCase();
    const terms = normalized.split(/\s+/);
    const hashAt = query.indexOf('#');
    const pasted = hashAt >= 0 ? parseWorkspaceLink(query.slice(hashAt).trim()) : undefined;
    const allShared: (WorkspaceResult & { taskMatch?: boolean; seed?: Suggestion })[] = pasted && pages.includes(pasted.page)
      ? [{ ...pasted, label: '打开资源链接', detail: workspaceModules.find(module => module.id === pasted.page)?.name || '共享资源', taskMatch: true }]
      : [
        ...searchWorkspaceResults(query, suggested ?? null).filter(({ item }) => pages.includes(item.id))
          .map(({ item, action }) => ({
            page: item.id, label: action?.reason ?? item.name, detail: action ? item.name : item.description, taskMatch: !!action,
            seed: action?.kind === 'workspace' && (action.workspaceInput !== undefined || action.httpDraft ||
              action.payload || action.service || action.hostDraft) ? action : undefined,
            id: action?.kind === 'workspace' ? action.resourceId : undefined,
          })),
        ...(normalized ? resourceIndex.filter(({ text }) => terms.every(term => text.includes(term))).map(row => row.item) : []),
      ];
    const taskResults = onResume ? tasks.flatMap((task, index) => {
      const tool = toolIndex.get(task.toolId);
      if (!tool || !hasTool(task.toolId)) return [];
      const file = task.fileName || task.originFile;
      const title = file || tool.name;
      const last = activity?.get(task.id);
      const detail = [file && tool.name, last && ('最近操作 ' + new Date(last).toLocaleString()), '任务 ' + (index + 1), task.status === 'running' ? '运行中' : task.status === 'error' ? '失败' : !task.saved && task.input ? '未保存' : ''].filter(Boolean).join(' · ');
      if (!terms.every(term => (title + ' ' + detail + ' ' + tool.id).normalize('NFKC').toLowerCase().includes(term))) return [];
      return [{ key: 'task:' + task.id, title, detail, action: '继续任务', Icon: toolIcons[task.toolId], local: true, taskMatch: false,
        category: categoryMeta[tool.category].key, choose: (fresh: boolean) => fresh ? onChoose?.(tool.id, true) : onResume(task.id) }];
    }).reverse() : [];
    const toolResults = allMatches.map(({ item: tool, action }) => ({ key: 'tool:' + tool.id, title: action?.reason ?? tool.name,
      detail: action ? tool.name : (normalized ? tool.description : tool.category + ' · ' + tool.english),
      action: '打开工具', local: true, taskMatch: !!action, category: categoryMeta[tool.category].key, Icon: toolIcons[tool.id],
      choose: (fresh: boolean) => action?.kind === 'tool' && action.input !== undefined && onDetect
        ? onDetect(action) : onChoose?.(tool.id, fresh, action?.kind === 'tool' ? action.options : undefined) }));
    const sharedResults = allShared.map(item => ({ key: JSON.stringify([item.page, item.id, item.host]), title: item.label,
      detail: item.detail, action: item.id && !item.taskMatch ? '进入资源' : '打开栏目', local: false, taskMatch: !!item.taskMatch, category: '', Icon: workspaceModuleNav[item.page].Icon,
      choose: () => onDetect && item.seed ? onDetect(item.seed) : openWorkspaceLink(item.page, item.id) }));
    const local = scope === 'shared' ? [] : normalized ? [...toolResults, ...taskResults] : [...taskResults, ...toolResults];
    const shared = scope === 'tool' ? [] : sharedResults;
    // Four stable priority buckets avoid repeated Unicode normalization in a sort comparator.
    const entries = [...local, ...shared];
    if (normalized) {
      const groups: (typeof entries)[] = [[], [], [], []];
      for (const item of entries) {
        const exact = item.title.normalize('NFKC').toLowerCase() === normalized;
        groups[(exact ? 0 : 2) + (item.taskMatch ? 0 : 1)].push(item);
      }
      return { entries: groupPalette(groups.flat()), localCount: taskResults.length + toolResults.length, sharedCount: sharedResults.length };
    }
    return { entries: groupPalette(entries), localCount: taskResults.length + toolResults.length, sharedCount: sharedResults.length };
  }, [open, query, suggested, scope, tasks, activity, onDetect, onChoose, onResume, favorites, recent, pageKey, resourceIndex, hasTool, wantsResources, toolIndex]);
  const scopePending = !!query.trim() && !completed.current && scope === 'tool';
  const total = entries.length;
  // Preserve keyboard selection when a late resource batch shifts the result past the fold.
  const selected = selection ? entries.findIndex(entry => entry.key === selection) : -1;
  const visible = entries.slice(0, Math.max(limit, selected + 1));
  const keys = visible.map(item => item.key);
  const index = Math.max(0, keys.indexOf(selection));
  function resetSelection() { setSelection(''); setLimit(70); }
  function showMore() {
    if (entries[visible.length]) setSelection(entries[visible.length].key);
    setLimit(visible.length + 70); input.current?.focus();
  }
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!open) { if (element.open) element.close(); return; }
    composing.current = false;
    if (!resumeQuery) { setQuery(''); resetSelection(); setScope('all'); }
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
  }, [open, resumeQuery]);
  useLayoutEffect(() => {
    if (!dialog.current?.open || !results.current) return;
    if (index === 0 || !total) results.current.scrollTop = 0;
    else results.current.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [index, query, scope, total]);
  function choose(position: number, fresh = false) {
    onClose();
    const entry = visible[position];
    entry?.choose(fresh);
    if (entry?.local) requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.task-tab.selected [role=tab]')?.focus({ preventScroll: true }));
  }
  return <dialog ref={dialog} className="command-dialog motion-native" aria-label={onChoose ? '搜索工具与资源' : '搜索共享资源'} onCancel={event => { event.preventDefault(); if (!composing.current) onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="command-search"><Search size={20} /><TextInput embedded ref={input} aria-label={onChoose ? '搜索全部工具' : '搜索共享资源'} role="combobox" aria-expanded="true" aria-controls="command-results" aria-activedescendant={index < total ? `command-${index}` : undefined} autoComplete="off" placeholder={onChoose ? '搜用途、文件名或资源，如“压缩包对比”' : '搜索栏目、实例、接口或监控…'} value={query} onChange={event => { setQuery(event.target.value); resetSelection(); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onKeyDown={event => {
      if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) { event.stopPropagation(); return; }
      if (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault();
        const next = nextPaletteGroup(entries, index, event.key === 'ArrowDown' ? 1 : -1);
        if (next >= limit) setLimit(Math.ceil((next + 1) / 70) * 70);
        setSelection(entries[next]?.key ?? '');
        return;
      }
      if (event.key === 'ArrowDown') { event.preventDefault(); if (index + 1 === keys.length && keys.length < total) showMore(); else setSelection(keys[Math.min(index + 1, keys.length - 1)] || ''); }
      if (event.key === 'ArrowUp') { event.preventDefault(); setSelection(keys[Math.max(0, index - 1)] || ''); }
      if (event.key === 'Enter' && index < total) { event.preventDefault(); choose(index, event.shiftKey); }
    }} /><button className="icon-button" aria-label="关闭搜索" onClick={onClose}><X size={17} /></button></div>
    {showScopes && <div className="command-scopes" role="group" aria-label="搜索范围">
      {([['all', `全部 (${scopePending ? "…" : localCount + sharedCount})`], ['tool', `本机 (${localCount})`], ['shared', `共享 (${scopePending ? "…" : sharedCount})`]] as const).map(([value, label]) => (
        <button key={value} type="button" className={scope === value ? 'selected' : ''} aria-label={value === 'tool' ? `本机工具 (${localCount})` : value === 'shared' ? `共享与资源 (${scopePending ? "…" : sharedCount})` : label} aria-pressed={scope === value}
          onMouseDown={event => event.preventDefault()} onClick={() => { setScope(value); resetSelection(); input.current?.focus(); }}>{label}</button>
      ))}
    </div>}
    <div className="command-section-label" role="status">{keys.length < total ? `已显示 ${keys.length} / ${total}` : query ? `找到 ${total} 项` : '快速打开'}{wantsResources && (indexState === 'loading' ? ' · 正在读取资源' : indexState === 'partial' ? ' · 部分来源读取失败' : '')}
      {wantsResources && indexState === 'partial' && <button type="button" className="text-button" onClick={() => {
        retryResources(attempt => attempt + 1); input.current?.focus();
      }}>重试未读取的来源</button>}{onChoose && !query && <span> · 按名称查找，粘贴识别请到工作台</span>}</div>
    <MotionReveal><MotionGroup groupRef={results} className="command-results" id="command-results" role="listbox" aria-label="搜索结果">
      {!total && <div className="command-empty"><SearchX size={30} /><strong role="status">{pending ? '正在本地匹配操作…' : '暂时没有匹配结果'}</strong>
        {unavailable && <button type="button" onClick={retry}>重试本地语义匹配</button>}
        {showScopes && scope !== 'all' && <button type="button" onClick={() => { setScope('all'); resetSelection(); input.current?.focus(); }}>搜索全部范围</button>}</div>}
      {visible.map(({ key, title, detail, action, Icon, category }, position) =>
        <Fragment key={key}>
        {(position === 0 || paletteGroup(visible[position - 1].action) !== paletteGroup(action)) &&
          <div className="command-group-title" role="presentation">{paletteGroup(action)}</div>}
        <button id={`command-${position}`} role="option" tabIndex={-1} onMouseDown={event => event.preventDefault()}
          aria-selected={index === position} className={`command-result ${index === position ? 'selected' : ''}`}
          onMouseMove={event => { if (event.movementX || event.movementY) setSelection(key); }} onClick={event => choose(position, event.shiftKey)}>
          <span className={`tool-icon category-${category}`}><Icon size={18} /></span>
          <span><strong>{title}</strong><small className={query.trim() && action === '打开工具' ? 'command-tool-purpose' : undefined}>{index === position ? detail : detail.split(/[，。；]/u)[0]}</small></span><span className="command-category">{index === position ? action : visible[position].local ? action === '继续任务' ? '已打开' : '本机工具' : '共享'}</span><CornerDownLeft size={15} />
        </button></Fragment>)}
    </MotionGroup></MotionReveal>
    {keys.length < total && <button className="secondary-button command-more" onClick={showMore}>显示更多</button>}
    <div className="command-footer"><span className="group-shortcut">Alt + ↑↓ 切组</span><span><ArrowUp size={12} /><ArrowDown size={12} />选择</span><span><kbd>Enter</kbd>打开</span>{visible[index]?.local && <span className="command-key-hint"><kbd>{shiftEnterShortcut()}</kbd>新建任务</span>}<span><kbd>Esc</kbd>关闭</span></div>
  </dialog>;
}
