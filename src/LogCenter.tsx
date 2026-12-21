import { useNarrowWorkspace } from './useNarrowWorkspace';
import { TextInput } from './TextControl';
import PathSummary from './PathSummary';
import NoticeList from './NoticeList';
import Skeleton from './Skeleton';
import { useMemo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ScrollText, RefreshCw, Search, Pause, Play, Download, Copy, X, Eraser, ArrowDown } from 'lucide-react';
import { readLiveLog, logsRequest, canExportLogs, canReadRawLogs, eachRemoteLogCatalog } from './logs-api';
import type { LogCatalog, LogCursor, LogSource, LogRead } from './logs-api';
import { copyText } from './motion-primitives';
import { saveText } from './files';
import { usePerformanceMode } from './DisplayMode';
import { CreateRelated, RelatedLink, useWorkspaceGuard, workspaceRestriction } from './related-workspaces';
import { missingResourceLink, ResourceLink, useWorkspaceResource } from './workspace-links';
import './logs.css';
import './operation-views.css';
import { LogHistory } from './LogHistory';
import { logWindow, nextLogDelay, readLogBurst } from './live-log';

type Stream = LogRead & { text: string; notice?: string; appended?: string };
function mask(text: string) { return text.replace(/(\bBearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[已隐藏]').replace(/((?:password|passwd|secret|token|api[_-]?key)["']?\s*[:=]\s*["']?)[^\s,"'}&]+/gi, '$1[已隐藏]'); }

export default function LogCenter({ active = true }: { active?: boolean }) {
  const [sourceWidth, setSourceWidth] = useState(220), [pullDistance, setPullDistance] = useState(0);
  const touchStart = useRef<{y:number; x:number} | null>(null);
  const resize = (width: number) => setSourceWidth(Math.min(480,Math.max(160,width)));
  const guard = useWorkspaceGuard();
  const creation = [
    { page: 'lan-hosts', label: '新建主机', reason: workspaceRestriction('lan-hosts', 'edit') },
    { page: 'jar', label: '添加服务来源', reason: workspaceRestriction('jar', 'edit') || workspaceRestriction('logs', 'jar') },
    { page: 'nginx', label: '添加 Nginx 来源', reason: workspaceRestriction('nginx', 'edit') || workspaceRestriction('logs', 'nginx') },
  ] as const;
  const availableCreation = creation.filter(item => !item.reason);
  const restrictedCreation = creation.filter(item => item.reason);
  const refreshSeconds = usePerformanceMode() ? 6 : 2;
  const narrow = useNarrowWorkspace();
  const [browseSources,setBrowseSources] = useState(false);
  const [catalog, setCatalog] = useState<LogCatalog>({ sources: [], warnings: [] }), [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState(''), [message, setMessage] = useState('');
  const [sourceStatus, setSourceStatus] = useState<Record<string, 'pending' | 'ready' | 'failed'>>({});
  const [search, setSearch] = useState(''), [query, setQuery] = useState(''), [regex, setRegex] = useState(false), [level, setLevel] = useState('all'), [raw, setRaw] = useState(false), [paused, setPaused] = useState(false), [loading, setLoading] = useState(false);
  const [hostFilter, setHostFilter] = useState(''), [focusedSource, setFocusedSource] = useState('');
  const streams = useRef<HTMLDivElement>(null), sourceList = useRef<HTMLElement>(null);
  const pendingOutput = useRef('');
  function showOutput() {
    setBrowseSources(false);
    requestAnimationFrame(() => streams.current?.querySelector<HTMLElement>('.log-pane[data-focused=true] pre')?.focus());
  }
  const rawAllowed = raw && canReadRawLogs();
  const resource = useWorkspaceResource('logs');
  const incident = /^incident:(\d{1,13}):(.+)$/.exec(resource || '');
  const linked = incident ? 'instance:' + incident[2] : resource;
  const incidentTime = incident ? new Date(Number(incident[1])).toISOString() : '';
  const incidentSource = incident && catalog.sources.find(s => s.instanceId === incident[2] && s.kind === 'jar' && s.mode === 'file');
  const [excerpt, setExcerpt] = useState('');
  useEffect(() => {
    if (!active || !incidentTime || !incidentSource) return;
    let live = true;
    setExcerpt('正在查找故障时段…');
    void logsRequest<{ results: (LogRead & { incidentAt?: string })[] }>('read', { incidentAt: incidentTime, sources:[{ id:incidentSource.id }] }).then(({results:[row]}) => {
      if (live) setExcerpt(row.error || (row.incidentAt !== incidentTime ? '目标主机尚未支持故障时段查询。' : (row.text || '当前文件扫描范围内没有匹配时间戳。') + (row.truncated ? '\n已达到扫描或显示上限。' : '')));
    }).catch(e => { if (live) setExcerpt(String(e)); });
    return () => { live = false; };
  }, [active, incidentTime, incidentSource?.id]);
  const handledLink = useRef('');
  const alive = useRef(true), sourceVersion = useRef(0);
  const rawPermission = canReadRawLogs();
  useEffect(() => { if (!rawPermission && raw) setRaw(false); }, [rawPermission, raw]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; sourceVersion.current++; }; }, []);
  async function refresh() {
    const generation = ++sourceVersion.current; setLoading(true); setSourceStatus({ '': 'pending' });
    const live = () => generation === sourceVersion.current && alive.current;
    try {
      const next = await logsRequest<LogCatalog>('sources', { scope: 'inventory-local' });
      if (!live()) return;
      setCatalog(next); setError('');
      setSourceStatus(Object.fromEntries([['', 'ready'], ...(next.hosts || []).map(host => [host.id, 'pending'])]));
      await eachRemoteLogCatalog(next.hosts, live,
        (host, result) => {
          setCatalog(current => ({ ...current, sources: [...current.sources, ...result.sources], warnings: [...current.warnings, ...result.warnings.map(warning => `${host.name}：${warning}`)] }));
          setSourceStatus(current => ({ ...current, [host.id]: 'ready' }));
        },
        (host, failure) => {
          setCatalog(current => ({ ...current, warnings: [...current.warnings, `${host.name}：${failure.message}`] }));
          setSourceStatus(current => ({ ...current, [host.id]: 'failed' }));
        },
      );
    }
    catch (failure) { if (generation === sourceVersion.current && alive.current) setError((failure as Error).message); }
    finally { if (generation === sourceVersion.current && alive.current) setLoading(false); }
  }
  useEffect(() => { if (active) void refresh(); }, [active]);
  useEffect(() => {
    if (!linked || !active) { handledLink.current = ''; return; }
    if (handledLink.current === linked) return;
    if (linked.startsWith('host:')) {
      handledLink.current = linked;
      setHostFilter(linked.slice(5)); setSearch('');
      return;
    }
    const matched = catalog.sources.filter(item => item.id === linked || `instance:${item.instanceId}` === linked).slice(0, 4);
    if (!matched.length) return;
    handledLink.current = linked;
    setSearch(''); setHostFilter(''); setSelected(matched.map(item => item.id)); setFocusedSource(matched[0].id); setPaused(false);
    pendingOutput.current = incidentTime ? '' : matched[0].id;
  }, [linked, active, catalog.sources, incidentTime]);
  useLayoutEffect(() => {
    if (active && pendingOutput.current && selected.includes(pendingOutput.current) && focusedSource === pendingOutput.current) {
      pendingOutput.current = '';
      showOutput();
    }
  }, [active, selected, focusedSource]);
  function toggle(id: string) {
    if (!selected.includes(id)) setBrowseSources(true);
    if (!selected.includes(id) && selected.length < 4) setFocusedSource(id);
    setSelected(values => values.includes(id) ? values.filter(value => value !== id) : values.length < 4 ? [...values, id] : values);
  }
  const paneId = selected.includes(focusedSource) ? focusedSource : selected[0];
  const byId = useMemo(() => new Map(catalog.sources.map(item => [item.id, item])), [catalog.sources]);
  const panes = selected.map(id => byId.get(id)
    || { id, name: '来源已移除或不再授权', path: '', kind: 'jar' as const, instanceId: '', mode: 'file' as const });
  async function exportLog(source: LogSource) {
    setMessage('');
    try {
      const result = (await logsRequest<{ results: LogRead[] }>('export', { raw: rawAllowed, sources: [{ id: source.id }] })).results[0];
      if (result.error) throw new Error(result.error);
      const saved = await saveText(rawAllowed ? result.text || '' : mask(result.text || ''), `${source.name}-${new Date().toLocaleDateString('sv-SE')}.txt`);
      const boundary = source.mode === 'file' ? '已达到单次导出 1 MiB 上限，文件包含最近一段。' : '控制台仅保留最近输出，较早内容已截断。';
      setMessage((result.truncated || result.more) && !saved.includes('取消') ? saved + '。' + boundary : saved);
    } catch (failure) { setError((failure as Error).message); }
  }
  const [appliedQuery, setAppliedQuery] = useState('');
  useEffect(() => {
    if (!query) { setAppliedQuery(''); return; }
    const timer = setTimeout(() => setAppliedQuery(query), 140);
    return () => clearTimeout(timer);
  }, [query]);
  const indexed = useMemo(() => catalog.sources.map(item => ({
    item, text: [item.name, item.path, item.hostName].join(' ').toLowerCase(),
  })), [catalog.sources]);
  const groups = useMemo(() => {
    const result = new Map<string, LogSource[]>();
    const term = search.toLowerCase();
    for (const { item, text } of indexed) {
      if ((hostFilter && (item.hostId || 'local') !== hostFilter) || !text.includes(term)) continue;
      const key = item.hostId || '';
      const rows = result.get(key) ?? [];
      rows.push(item);
      result.set(key, rows);
    }
    return Array.from(result);
  }, [indexed, hostFilter, search]);
  const localName = window.devkitLogs ? '本机' : '共享主机';
  const missingHost = hostFilter && hostFilter !== 'local' && !catalog.hosts?.some(host => host.id === hostFilter);
  const hostLoad = sourceStatus[hostFilter === 'local' ? '' : hostFilter];
  const linkTarget = linked?.replace(/^instance:/, '') || '';
  const linkHost = linkTarget.includes(':') ? linkTarget.split(':')[0] : '';
  const linkStatus = linked && !linked.startsWith('host:') && sourceStatus[''] === 'ready' && !catalog.sources.some(item => item.id === linked || `instance:${item.instanceId}` === linked) ? sourceStatus[linkHost] || 'ready' : undefined;
  return <section className="log-center">
    <header className="log-heading workspace-banner"><div><ScrollText size={27} /><div><h1>日志中心</h1></div></div><div className="log-actions"><button className="secondary-button" disabled={loading} onClick={() => void refresh()}><RefreshCw size={14} />刷新来源</button>{!!selected.length && <button className="secondary-button" title="控制所有已选来源的接收状态" onClick={() => setPaused(!paused)}>{paused ? <Play size={14} /> : <Pause size={14} />}{paused ? '继续追踪' : '暂停接收'}</button>}</div></header>
    {error && <p className="pc-error" role="alert">{error}</p>}{message && <p className="pc-message" role="status">{message}</p>}
    {linkStatus === 'ready' && <p className="pc-notice" role="status">{missingResourceLink('日志来源')}</p>}
    {linkStatus === 'failed' && <p className="pc-notice" role="status">无法读取链接中的日志来源，请刷新来源重试。</p>}
    {incident && <section className="devkit-panel log-incident"><h3>故障前后 5 分钟 · {new Date(incidentTime).toLocaleString()}</h3>
      {incidentSource && <p>{incidentSource.hostName || (incidentSource.hostId ? '目标主机' : '日志主机')} · {incidentSource.name}</p>}
      <small>当前服务日志文件末尾 4 MiB · 默认脱敏 · 无时区的时间按日志主机本地时间解释</small><pre>{incidentSource ? excerpt : loading ? '正在读取来源…' : '找不到有权读取的应用服务日志文件。'}</pre></section>}
    {narrow && selected.length > 0 && <button className="secondary-button log-browse-toggle" aria-expanded={browseSources} onClick={() => setBrowseSources(!browseSources)}><span>日志来源 · {panes.find(source => source.id === paneId)?.name || selected.length}</span></button>}
    {!!selected.length && <div className="log-toolbar"><label className="log-query"><Search size={14} /><TextInput embedded aria-label="筛选日志内容" placeholder="筛选当前已载入的日志行…" maxLength={200} value={query} onChange={event => setQuery(event.target.value)} /></label><details className="log-filter-options" open={!narrow || undefined}><summary>日志选项</summary><label><input role="switch" className="liquid-toggle" type="checkbox" checked={regex} onChange={event => setRegex(event.target.checked)} />正则</label><select aria-label="日志级别" value={level} onChange={event => setLevel(event.target.value)}><option value="all">全部级别</option><option value="error">ERROR / FATAL</option><option value="warn">WARN</option><option value="info">INFO</option><option value="debug">DEBUG</option></select><label><input className="form-check" type="checkbox" checked={!rawAllowed} disabled={!canReadRawLogs()} onChange={event => setRaw(!event.target.checked)} />主机脱敏</label></details><span className="log-live" data-raw={rawAllowed}><i data-paused={paused} />{paused ? '已暂停接收' : `每 ${refreshSeconds} 秒增量读取`} · {rawAllowed ? '原始内容' : '已脱敏'}</span></div>}
    <div className="log-layout" data-stage={!selected.length ? 'choose' : browseSources ? 'compare' : 'output'} style={{'--source-width':sourceWidth+'px'} as React.CSSProperties}>
      <aside ref={sourceList} hidden={!!selected.length && !browseSources} className="log-sources" aria-label="日志来源"><header><strong>{selected.length ? '日志来源' : '选择日志来源'}</strong>{!selected.length && <span>勾选最多四项进行对照，读取和筛选均不修改原文件。</span>}<small>{selected.length} / 4 已选择</small>{!!selected.length && <button className="text-button log-show-output" onClick={showOutput}>查看所选日志</button>}</header><TextInput aria-label="搜索日志来源" placeholder="搜索来源或文件路径" value={search} onChange={event => setSearch(event.target.value)} />
        <select aria-label="按主机筛选日志来源" value={hostFilter} onChange={event => setHostFilter(event.target.value)}><option value="">全部主机</option><option value="local">{localName}</option>{catalog.hosts?.map(host => <option key={host.id} value={host.id}>{host.name}</option>)}{missingHost && <option value={hostFilter}>{loading ? '正在读取目标主机…' : '目标主机不可用'}</option>}</select>
        {hostFilter && hostFilter !== 'local' && <RelatedLink page="lan-hosts" id={hostFilter}>查看主机档案</RelatedLink>}
        {!!availableCreation.length && <div className="log-actions">{availableCreation.map(({ page, label }) =>
          <CreateRelated key={page} from="logs" page={page} beforeOpen={page === 'lan-hosts' ? undefined : () => guard('logs', page)}>{label}</CreateRelated>
        )}</div>}
        {!!restrictedCreation.length && <details className="log-source-permissions"><summary>来源管理权限</summary>
          {restrictedCreation.map(item => <p key={item.page}>{item.label} · {item.reason}</p>)}
        </details>}
        <div className="log-source-list" onTouchStart={e => {
          const layout = e.currentTarget.closest('.log-layout');
          touchStart.current = !paused && !loading && layout && getComputedStyle(layout).display === 'block' && e.currentTarget.scrollTop <= 0 && e.touches.length === 1 ? {y:e.touches[0].clientY,x:e.touches[0].clientX} : null;
        }} onTouchMove={e => {
          const start = touchStart.current;
          if (!start) return;
          const dy = e.touches[0].clientY - start.y;
          if (dy < 0 || e.touches.length !== 1 || Math.abs(e.touches[0].clientX - start.x) > 40 || e.currentTarget.scrollTop > 0) { touchStart.current = null; setPullDistance(0); return; }
          setPullDistance(dy);
        }} onTouchCancel={() => { touchStart.current = null; setPullDistance(0); }} onTouchEnd={e => {
          if (touchStart.current && !paused && !loading && e.currentTarget.scrollTop <= 0 && e.changedTouches[0].clientY - touchStart.current.y >= 64) void refresh();
          touchStart.current = null; setPullDistance(0);
        }}>{pullDistance > 10 && <small>{pullDistance >= 64 ? '松开刷新来源' : '下拉刷新来源'}</small>}{groups.map(([id, sources]) => <section key={id}><h3>{id ? `目标主机 · ${sources[0].hostName}` : localName}</h3>{sources.map(item => <div key={item.id} className={`log-source-item${selected.includes(item.id) ? ' selected' : ''}`}>
          <label><input className="form-check" type="checkbox" data-source-id={item.id} checked={selected.includes(item.id)} disabled={!selected.includes(item.id) && selected.length >= 4} onChange={() => toggle(item.id)} /><strong>{item.name}</strong></label>
          {item.mode === 'console' ? <small>标准输出 / 错误</small> : <PathSummary label={item.kind === 'jar' ? '服务' : 'Nginx'} path={item.path} />}
        </div>)}</section>)}{!groups.length && (hostLoad === 'pending' || loading && !hostLoad) ? <Skeleton kind="list" label="正在读取日志来源…" /> : !groups.length && <p>{hostLoad === 'failed' ? '读取目标主机的日志来源失败，请查看来源提示。' : missingHost ? '目标主机已移除或当前访客无权查看其日志。' : '暂无匹配的日志来源。'}</p>}</div>
        <NoticeList label="来源提示" notices={catalog.warnings} />
      </aside>
      <div className="source-resizer" role="separator" aria-orientation="vertical" aria-label="调整日志来源宽度" aria-valuenow={sourceWidth} aria-valuemin={160} aria-valuemax={480} tabIndex={0}
        onDoubleClick={() => setSourceWidth(220)} onKeyDown={e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); resize(sourceWidth + (e.key === 'ArrowRight' ? 10 : -10)); } else if (e.key === 'Home') setSourceWidth(220); }}
        onPointerDown={e => { if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX - e.currentTarget.parentElement!.getBoundingClientRect().left); }} />
      {!!selected.length && <div className="log-streams" ref={streams}>
        <div className="log-stream-nav"><button className="text-button" onClick={() => {
          const target = sourceList.current?.querySelector<HTMLInputElement>(`[data-source-id="${CSS.escape(paneId)}"]`)
            ?? sourceList.current?.querySelector<HTMLInputElement>('[aria-label="搜索日志来源"]');
          setBrowseSources(true); requestAnimationFrame(() => target?.focus());
        }}>返回日志来源</button>
        {panes.length > 1 && <div className="log-switcher" role="group" aria-label="切换日志流">
          {panes.map(source => <button key={source.id} type="button" aria-pressed={paneId === source.id}
            title={source.hostName ? `${source.hostName} / ${source.name}` : source.name}
            onClick={() => setFocusedSource(source.id)}>{source.name}</button>)}
        </div>}</div>
        <div className={`log-panels log-panels-${panes.length}`}>{panes.map(source =>
          <LogPane active={active} key={`${source.id}:${rawAllowed}`} source={source} focused={source.id === paneId} tracking={active && !paused}
            refreshSeconds={refreshSeconds} waiting={query !== appliedQuery} query={appliedQuery} regex={regex} level={level} redact={!rawAllowed}
            exportLog={() => void exportLog(source)} close={() => toggle(source.id)} />)}
        </div>
      </div>}
    </div>
  </section>;
}

function LogPane({ active, waiting, source, focused, tracking, refreshSeconds, query, regex, level, redact, exportLog, close }: { active:boolean; waiting:boolean; source: LogSource; focused: boolean; tracking: boolean; refreshSeconds: number; query: string; regex: boolean; level: string; redact: boolean; exportLog: () => void; close: () => void }) {
  const [history,setHistory]=useState(false);
  const [readingAbove, setReadingAbove] = useState(false);
  const filter = useRef<{ worker: Worker; options?: string; input: string; busy?: boolean } | undefined>(undefined);
  const previousTop = useRef(0);
  function stopFilter() {
    filter.current?.worker.terminate();
    filter.current = undefined;
  }
  useEffect(() => stopFilter, []);
  useEffect(()=>{if(!active)setHistory(false)},[active]);
  const [stream, setStream] = useState<Stream>();
  const [renderedOptions, setRenderedOptions] = useState('');
  const options = JSON.stringify([query, regex, level, redact]);
  const updating = waiting || renderedOptions !== options;
  const [filtered, setFiltered] = useState(''), [filterError, setFilterError] = useState(''), [follow, setFollow] = useState(true), [notice, setNotice] = useState('');
  const output = useRef<HTMLPreElement>(null);
  const cursor = useRef<LogCursor | null>(null);
  useEffect(() => {
    if (!tracking) return;
    const controller = new AbortController(), id = source.id;
    let timer: ReturnType<typeof setTimeout>;
    const active = () => !controller.signal.aborted && !document.hidden;
    async function read() {
      // Do not keep replacing a slow regexp worker before its timeout fires.
      if (active() && filter.current?.busy) {
        timer = setTimeout(read, 100);
        return;
      }
      const { item, error, catchUp } = await readLogBurst(cursor.current,
        position => readLiveLog(id, position, !redact, controller.signal), active);
      if (controller.signal.aborted) return;
      if (item) cursor.current = item.cursor ?? null;
      if (item || error) setStream(old => {
        if (!item) return { ...old, id, error, text: old?.text || '' };
        const content = (item.reset ? '' : old?.text || '') + (item.text || ''), clipped = content.length > 262144;
        return { ...item, error, text: logWindow(content), appended: item.reset ? undefined : item.text, notice: clipped ? '本页最多保留 256 Ki 字符，较早内容已丢弃。' : item.reset && old?.cursor ? '文件被替换、截断或应用已重启，已开始新的输出段。' : item.truncated ? '仅加载来源最近的有界日志，较早内容未载入。' : item.available === false ? '控制台尚未运行，等待主机输出。' : old?.notice };
      });
      timer = setTimeout(read, nextLogDelay(refreshSeconds, catchUp && active()));
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [tracking, source.id, redact, refreshSeconds]);
  const clear = () => setStream(old => ({ id: source.id, ...old, text: '', notice: '仅清空本页显示，接收游标保留。' }));
  useEffect(() => {
    const text = stream?.text || '';
    if (!active || !text || (!query && level === 'all' && !redact)) {
      stopFilter();
      if (active) { setRenderedOptions(options); setFiltered(text); setFilterError(''); }
      return;
    }
    const current = filter.current ??= {
      worker: new Worker(new URL('./logs-filter.worker.ts', import.meta.url), { type: 'module' }),
      input: '',
    };
    const { worker, input } = current;
    current.busy = true;
    const addition = stream?.appended;
    const drop = input.length + (addition?.length ?? 0) - text.length;
    const delta = current.options === options && addition !== undefined && drop >= 0 && drop <= input.length && input.slice(drop) + addition === text;
    let pending = true;
    function fail(message: string) {
      if (!pending) return;
      pending = false; clearTimeout(timer); stopFilter(); setFilterError(message); setRenderedOptions(options);
    }
    const timer = setTimeout(() => fail('筛选运行超时，请简化正则表达式。'), 750);
    worker.onmessage = ({ data }: MessageEvent<{ text: string; append: boolean; error?: string }>) => {
      if (!pending) return;
      if (data.error) { fail('筛选表达式无效：' + data.error); return; }
      pending = false; clearTimeout(timer);
      current.options = options; current.input = text; current.busy = false;
      setFilterError('');
      setRenderedOptions(options);
      setFiltered(previous => data.append ? previous + data.text : data.text);
    };
    worker.onerror = () => fail('筛选器未能启动，请刷新页面重试。');
    worker.postMessage({ text: delta ? addition : text, drop: delta ? drop : undefined, query, regex, level, redact });
    return () => {
      clearTimeout(timer);
      // Do not queue behind a superseded (potentially pathological) regexp.
      if (pending) { pending = false; stopFilter(); }
    };
  }, [active, stream?.text, query, regex, level, redact]);
  useLayoutEffect(() => {
    if (follow && !readingAbove && output.current) {
      output.current.scrollTop = output.current.scrollHeight;
      previousTop.current = output.current.scrollTop;
    }
  }, [filtered, follow, readingAbove, focused, active]);
  return <section className="log-pane" aria-label={source.name} data-focused={focused}><header><div><strong>{source.name}</strong>{source.path ? <PathSummary label="完整路径" path={source.path}/> : <small>{source.mode==='console'?'应用内存输出':'来源不可用'}</small>}</div><button aria-label={`关闭 ${source.name}`} onClick={close}><X size={15} /></button></header>
    <div className="log-pane-tools"><label><input role="switch" className="liquid-toggle" type="checkbox" checked={follow} onChange={event => { setReadingAbove(false); setFollow(event.target.checked); }} />本窗跟随</label><div>{source.mode==='file'&&source.path&&!source.hostId&&<button className="text-button log-history-open" onClick={()=>setHistory(true)}>查历史</button>}
      <button title="回到底部" aria-label={`回到底部 ${source.name}`} onClick={() => { setReadingAbove(false); setFollow(true); if (output.current) output.current.scrollTop = output.current.scrollHeight; }}><ArrowDown size={14} /></button><button title="清空本页显示" aria-label={`清空 ${source.name}`} onClick={clear}><Eraser size={14} /></button><button title={updating ? '正在更新筛选…' : `复制筛选结果（${redact ? '已脱敏' : '原始内容'}）`} aria-label={`复制筛选结果 ${source.name}（${redact ? '已脱敏' : '原始内容'}）`} disabled={updating || !!filterError || !filtered} onClick={() => { void copyText(filtered).then(() => setNotice('已复制当前筛选内容。')).catch(error => setNotice(error.message)); }}><Copy size={14} /></button>{canExportLogs() && <button title="导出近期内容（不应用筛选）" aria-label={`导出近期内容 ${source.name}（不应用筛选，${redact ? '已脱敏' : '原始内容'}）`} onClick={exportLog}><Download size={14} /></button>}</div></div>
      {active&&history&&source.mode==='file'&&source.path&&!source.hostId&&<LogHistory source={source} close={()=>setHistory(false)}/>}
    {(stream?.error || filterError) && <p className="log-pane-error" role="alert">{stream?.error || filterError}{stream?.error && stream?.text && ' 当前保留上次内容，状态可能已过期。'}</p>}
    <pre aria-busy={updating} ref={output} onScroll={event => {
      const node = event.currentTarget;
      if (node.scrollHeight - node.clientHeight - node.scrollTop < 4) setReadingAbove(false);
      else if (follow && node.scrollTop < previousTop.current) setReadingAbove(true);
      previousTop.current = node.scrollTop;
    }} tabIndex={0} aria-label={`${source.name} 日志内容`}>{filterError ? '' : filtered || (stream ? '暂无匹配的日志行。' : '正在连接来源…')}</pre>
    <footer>
      <div className="log-pane-status">
        <span role="status">{tracking && stream?.more && !stream.error && '还有未读日志。'}{notice || (readingAbove && follow ? '已暂停跟随，滚动到底部恢复。' : stream?.notice) || '只读追踪 · 不修改原文件'}</span>
        <small>{stream?.checkedAt ? new Date(stream.checkedAt).toLocaleTimeString() : '等待读取'}</small>
      </div>
      <div className="log-pane-links">
        {source.instanceId && <RelatedLink page={source.kind} id={source.instanceId}>{source.kind === 'jar' ? '查看应用服务' : '查看 Nginx 实例'}</RelatedLink>}
        {source.hostId && <RelatedLink page="lan-hosts" id={source.hostId}>查看主机档案</RelatedLink>}
        <ResourceLink page="logs" id={source.id} compact />
      </div>
    </footer>
  </section>;
}
