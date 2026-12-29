import { Modal } from './project-components';
import ActionPopover from './ActionPopover';
import LogSplit from './LogSplit';
import { incidentReturn } from './incident-visit';
import { localFileTimestamp } from '../shared/file-timestamp.mjs';
import LogPane from './LogPane';
import { logStem } from './log-layout';
import { TextInput } from './TextControl';

import NoticeList from './NoticeList';
import Skeleton from './Skeleton';
import { useMemo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RefreshCw, Search, Pause, Play, Download, Columns2, Grid2X2, Ellipsis, ListFilter } from 'lucide-react';
import { logsRequest, canExportLogs, canReadRawLogs, eachRemoteLogCatalog } from './logs-api';
import type { LogCatalog, LogSource, LogRead } from './logs-api';

import { saveText } from './files';
import { usePerformanceMode } from './DisplayMode';
import { CreateRelated, RelatedLink, useWorkspaceGuard, workspaceRestriction } from './related-workspaces';
import { missingResourceLink, useWorkspaceResource } from './workspace-links';
import './logs.css';
import './operation-views.css';
function mask(text: string) {
  return text
    .replace(/(\bBearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[已隐藏]')
    .replace(/((?:password|passwd|secret|token|api[_-]?key)["']?\s*[:=]\s*["']?)[^\s,"'}&]+/gi, '$1[已隐藏]');
}

export default function LogCenter({ active = true }: { active?: boolean }) {
  const [sourceWidth, setSourceWidth] = useState(220),
    [pullDistance, setPullDistance] = useState(0);
  const touchStart = useRef<{ y: number; x: number } | null>(null);
  const resize = (width: number) => setSourceWidth(Math.min(480, Math.max(160, width)));
  const guard = useWorkspaceGuard();
  const creation = [
    { page: 'lan-hosts', label: '新建主机', reason: workspaceRestriction('lan-hosts', 'edit') },
    {
      page: 'jar',
      label: '添加服务来源',
      reason: workspaceRestriction('jar', 'edit') || workspaceRestriction('logs', 'jar'),
    },
    {
      page: 'nginx',
      label: '添加 Nginx 来源',
      reason: workspaceRestriction('nginx', 'edit') || workspaceRestriction('logs', 'nginx'),
    },
  ] as const;
  const availableCreation = creation.filter((item) => !item.reason);
  const restrictedCreation = creation.filter((item) => item.reason);
  const refreshSeconds = usePerformanceMode() ? 6 : 2;
  const root = useRef<HTMLElement>(null);
  const [narrow, setNarrow] = useState(innerWidth <= 1000);
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setNarrow(entry.contentRect.width <= 900);
    });
    watch.observe(root.current!);
    return () => watch.disconnect();
  }, []);
  const [maximized, setMaximized] = useState('');
  const [reset, setReset] = useState(0);
  const [multiple, setMultiple] = useState(false);
  const lastOffset = useRef(0);
  const [started, setStarted] = useState(false);
  const [browseSources, setBrowseSources] = useState(true);
  const [catalog, setCatalog] = useState<LogCatalog>({ sources: [], warnings: [] }),
    [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const [sourceStatus, setSourceStatus] = useState<Record<string, 'pending' | 'ready' | 'failed'>>({});
  const [search, setSearch] = useState(''),
    [query, setQuery] = useState(''),
    [regex, setRegex] = useState(false),
    [level, setLevel] = useState('all'),
    [raw, setRaw] = useState(false),
    [paused, setPaused] = useState(false),
    [loading, setLoading] = useState(false);
  const [hostFilter, setHostFilter] = useState(''),
    [focusedSource, setFocusedSource] = useState('');
  const streams = useRef<HTMLDivElement>(null),
    sourceList = useRef<HTMLElement>(null);
  const pendingOutput = useRef('');
  function showOutput() {
    const panel = sourceList.current?.querySelector('.log-source-list');
    if (panel) lastOffset.current = panel.scrollTop;
    setStarted(true);
    setBrowseSources(false);
    setMultiple(false);
    setMaximized('');
    requestAnimationFrame(() => streams.current?.querySelector<HTMLElement>('.log-pane[data-focused=true] pre')?.focus());
  }
  const rawAllowed = raw && canReadRawLogs();
  const resource = useWorkspaceResource('logs');
  const incident = /^incident:(\d{1,13}):(.+)$/.exec(resource || '');
  const linked = incident ? 'instance:' + incident[2] : resource;
  const origin = incidentReturn(resource);
  const incidentTime = incident ? new Date(Number(incident[1])).toISOString() : '';
  const incidentSource =
    incident && catalog.sources.find((s) => s.instanceId === incident[2] && s.kind === 'jar' && s.mode === 'file');
  const [excerpt, setExcerpt] = useState('');
  useEffect(() => {
    if (!active || !incidentTime || !incidentSource) return;
    let live = true;
    setExcerpt('正在查找故障时段…');
    void logsRequest<{ results: (LogRead & { incidentAt?: string })[] }>('read', {
      incidentAt: incidentTime,
      sources: [{ id: incidentSource.id }],
    })
      .then(({ results: [row] }) => {
        if (live)
          setExcerpt(
            row.error ||
              (row.incidentAt !== incidentTime
                ? '目标主机尚未支持故障时段查询。'
                : (row.text || '当前文件扫描范围内没有匹配时间戳。') + (row.truncated ? '\n已达到扫描或显示上限。' : '')),
          );
      })
      .catch((e) => {
        if (live) setExcerpt(String(e));
      });
    return () => {
      live = false;
    };
  }, [active, incidentTime, incidentSource?.id]);
  const handledLink = useRef('');
  const alive = useRef(true),
    sourceVersion = useRef(0);
  const rawPermission = canReadRawLogs();
  useEffect(() => {
    if (!rawPermission && raw) setRaw(false);
  }, [rawPermission, raw]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      sourceVersion.current++;
    };
  }, []);
  async function refresh() {
    const generation = ++sourceVersion.current;
    setLoading(true);
    setSourceStatus({ '': 'pending' });
    const live = () => generation === sourceVersion.current && alive.current;
    try {
      const next = await logsRequest<LogCatalog>('sources', { scope: 'inventory-local' });
      if (!live()) return;
      setCatalog(next);
      setError('');
      setSourceStatus(Object.fromEntries([['', 'ready'], ...(next.hosts || []).map((host) => [host.id, 'pending'])]));
      await eachRemoteLogCatalog(
        next.hosts,
        live,
        (host, result) => {
          setCatalog((current) => ({
            ...current,
            sources: [...current.sources, ...result.sources],
            warnings: [...current.warnings, ...result.warnings.map((warning) => `${host.name}：${warning}`)],
          }));
          setSourceStatus((current) => ({ ...current, [host.id]: 'ready' }));
        },
        (host, failure) => {
          setCatalog((current) => ({ ...current, warnings: [...current.warnings, `${host.name}：${failure.message}`] }));
          setSourceStatus((current) => ({ ...current, [host.id]: 'failed' }));
        },
      );
    } catch (failure) {
      if (live()) {
        setError((failure as Error).message);
        setSourceStatus({ '': 'failed' });
      }
    } finally {
      if (generation === sourceVersion.current && alive.current) setLoading(false);
    }
  }
  useEffect(() => {
    if (active) void refresh();
  }, [active]);
  useEffect(() => {
    if (!linked || !active) {
      handledLink.current = '';
      return;
    }
    if (handledLink.current === linked) return;
    if (linked.startsWith('host:')) {
      handledLink.current = linked;
      setHostFilter(linked.slice(5));
      setSearch('');
      setBrowseSources(true);
      return;
    }
    const matched = catalog.sources
      .filter((item) => item.id === linked || `instance:${item.instanceId}` === linked)
      .slice(0, 4);
    if (!matched.length) return;
    handledLink.current = linked;
    setSearch('');
    setHostFilter('');
    setSelected(matched.map((item) => item.id));
    setFocusedSource(matched[0].id);
    setPaused(false);
    if (incidentTime) {
      setStarted(true);
      setBrowseSources(false);
    }
    pendingOutput.current = incidentTime ? '' : matched[0].id;
  }, [linked, active, catalog.sources, incidentTime]);
  useLayoutEffect(() => {
    if (
      active &&
      pendingOutput.current &&
      selected.includes(pendingOutput.current) &&
      focusedSource === pendingOutput.current
    ) {
      pendingOutput.current = '';
      showOutput();
    }
  }, [active, selected, focusedSource]);
  function focusOutput() {
    requestAnimationFrame(() =>
      streams.current?.querySelector<HTMLElement>('.log-pane[data-focused=true] pre')?.focus({ preventScroll: true }),
    );
  }
  function focusSource(id?: string) {
    const list = sourceList.current?.querySelector('.log-source-list');
    if (list) list.scrollTop = lastOffset.current;
    const target =
      sourceList.current?.querySelector<HTMLInputElement>(`[data-source-id="${CSS.escape(id || '')}"]`) ??
      sourceList.current?.querySelector<HTMLInputElement>('[aria-label="搜索日志来源"]');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  }
  function toggle(id: string, fromPicker = false) {
    const checked = selected.includes(id);
    if (!checked && selected.length >= 4) return;
    if (!checked) {
      setFocusedSource(id);
      if (fromPicker && narrow && !multiple) pendingOutput.current = id;
    }
    if (checked && selected.length === 1) {
      setBrowseSources(true);
      setStarted(false);
      // Removing the last stream also moves a modal picker back into the page.
      if (started) requestAnimationFrame(() => focusSource(id));
    } else if (checked && !fromPicker) {
      const index = selected.indexOf(id);
      setFocusedSource(selected[index + 1] ?? selected[index - 1]);
      focusOutput();
    }
    if (checked && maximized === id) setMaximized('');
    setSelected((values) => (checked ? values.filter((v) => v !== id) : [...values, id]));
  }
  const paneId = selected.includes(focusedSource) ? focusedSource : selected[0];
  const single = narrow || selected.length === 1 || !!maximized;
  function returnToSources() {
    setBrowseSources(true);
  }
  useLayoutEffect(() => {
    if (!active || !browseSources || !started) return;
    const frame = requestAnimationFrame(() => focusSource(paneId));
    return () => cancelAnimationFrame(frame);
  }, [active, browseSources, started]);
  function changeStream(id: string, focus = true) {
    setFocusedSource(id);
    if (maximized) setMaximized(id);
    if (focus) focusOutput();
  }
  const byId = useMemo(() => new Map(catalog.sources.map((item) => [item.id, item])), [catalog.sources]);
  const panes = selected.map(
    (id) =>
      byId.get(id) || {
        id,
        name: '来源已移除或不再授权',
        path: '',
        kind: 'jar' as const,
        instanceId: '',
        mode: 'file' as const,
      },
  );
  function streamLabel(source: LogSource) {
    const repeated = panes.filter(row => logStem(row.name) === logStem(source.name)).length > 1;
    const location = source.path.split(/[\\/]+/).slice(-2).join('/') || '控制台';
    const short = repeated ? (panes.indexOf(source) + 1) + ' · ' + location : logStem(source.name);
    return [source.hostName, short].filter(Boolean).join(' · ');
  }
  const exporting = useRef(false);
  const exportScope = useRef<symbol>(Symbol());
  const exportable = canExportLogs();
  useLayoutEffect(() => {
    exportScope.current = Symbol();
    return () => {
      exportScope.current = Symbol();
    };
  }, [active, selected, byId, rawAllowed, exportable]);
  async function exportLog(source: LogSource, snapshot?: string) {
    if (exporting.current || !active || !byId.has(source.id) || !canExportLogs() || snapshot === '') return;
    const scope = exportScope.current;
    const filtered = snapshot !== undefined;
    const stamp = localFileTimestamp();
    exporting.current = true;
    setMessage('');
    setError('');
    try {
      const result = (
        await logsRequest<{ results: (LogRead & { displayAllowed?: boolean })[] }>('export', {
          ...(filtered ? { authorizeDisplay: true } : {}),
          raw: rawAllowed,
          sources: [{ id: source.id }],
        })
      ).results[0];
      if (result?.error) throw new Error(result.error);
      if (
        !result ||
        result.id !== source.id ||
        scope !== exportScope.current ||
        !canExportLogs() ||
        (rawAllowed && !canReadRawLogs())
      )
        throw new Error('日志来源、显示方式或权限发生变化，请重新选择。');
      if (filtered && !result.displayAllowed) throw new Error('主机未确认当前筛选结果的导出权限，请更新日志主机后重试。');
      const text = snapshot ?? (rawAllowed ? result.text : mask(result.text || ''));
      if (!text) throw new Error('此范围暂无可另存的日志。');
      const stem = [source.hostName || localName, source.name]
        .join('-')
        .replace(/[\\/:*?"<>|]/g, '-')
        .slice(0, 55);
      const filename = [stem, filtered ? '筛选' : '近期', rawAllowed ? '原文' : '脱敏', stamp].join('-') + '.txt';
      const saved = await saveText(text, filename);
      const boundary =
        source.mode === 'file' ? '文件包含最近一段，单次最多 1 MiB。' : '控制台仅保留最近输出，较早内容已截断。';
      setMessage(
        !filtered && (result.truncated || result.more) && !saved.includes('取消') ? saved + '。' + boundary : saved,
      );
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      exporting.current = false;
    }
  }
  const [appliedQuery, setAppliedQuery] = useState('');
  useEffect(() => {
    if (!query) {
      setAppliedQuery('');
      return;
    }
    const timer = setTimeout(() => setAppliedQuery(query), 140);
    return () => clearTimeout(timer);
  }, [query]);
  const indexed = useMemo(
    () =>
      catalog.sources.map((item) => ({
        item,
        text: [item.name, item.path, item.hostName].join(' ').toLowerCase(),
      })),
    [catalog.sources],
  );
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
  const missingHost = hostFilter && hostFilter !== 'local' && !catalog.hosts?.some((host) => host.id === hostFilter);
  const hostLoad = sourceStatus[hostFilter === 'local' ? '' : hostFilter];
  const linkTarget = linked?.replace(/^instance:/, '') || '';
  const linkHost = linkTarget.includes(':') ? linkTarget.split(':')[0] : '';
  const linkStatus =
    linked &&
    !linked.startsWith('host:') &&
    sourceStatus[''] === 'ready' &&
    !catalog.sources.some((item) => item.id === linked || `instance:${item.instanceId}` === linked)
      ? sourceStatus[linkHost] || 'ready'
      : undefined;
  const picker = (
    <aside
      ref={sourceList}
      className="log-sources"
      aria-label="日志来源"
      style={{ '--source-width': sourceWidth + 'px' } as React.CSSProperties}
    >
      <header>
        {!started && <strong>选择日志来源</strong>}
        <small>{selected.length} / 4 已选择</small>
        <button className="run-button log-show-output" disabled={!selected.length} onClick={showOutput}>
          查看所选日志
        </button>
        {narrow && (
          <button className="secondary-button" aria-pressed={multiple} onClick={() => setMultiple(!multiple)}>
            {multiple ? '结束多选' : '多选对照'}
          </button>
        )}
        <button className="secondary-button" disabled={loading} onClick={() => void refresh()}>
          <RefreshCw size={14} />
          刷新来源
        </button>
      </header>
      <div className="log-source-filter">
        <TextInput
          aria-label="搜索日志来源"
          placeholder="搜索来源或文件路径"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select aria-label="按主机筛选日志来源" value={hostFilter} onChange={(event) => setHostFilter(event.target.value)}>
          <option value="">全部主机</option>
          <option value="local">{localName}</option>
          {catalog.hosts?.map((host) => (
            <option key={host.id} value={host.id}>
              {host.name}
            </option>
          ))}
          {missingHost && <option value={hostFilter}>{loading ? '正在读取目标主机…' : '目标主机不可用'}</option>}
        </select>
        {hostFilter && hostFilter !== 'local' && (
          <RelatedLink page="lan-hosts" id={hostFilter}>
            查看主机档案
          </RelatedLink>
        )}
        <ActionPopover
          keepOpen
          label="调整来源宽度"
          trigger={<ListFilter size={15} />}
          triggerClassName="icon-button"
          className="log-width"
        >
          <label>
            来源宽度 · {sourceWidth}px
            <input
              type="range"
              min={160}
              max={480}
              value={sourceWidth}
              step={10}
              onChange={(e) => resize(e.target.valueAsNumber)}
            />
          </label>
          <button className="text-button" onClick={() => resize(220)}>
            恢复默认
          </button>
        </ActionPopover>
      </div>
      {!!availableCreation.length && (
        <div className="log-actions">
          {availableCreation.map(({ page, label }) => (
            <CreateRelated
              key={page}
              from="logs"
              page={page}
              beforeOpen={page === 'lan-hosts' ? undefined : () => guard('logs', page)}
            >
              {label}
            </CreateRelated>
          ))}
        </div>
      )}
      {!!restrictedCreation.length && (
        <details className="log-source-permissions">
          <summary>来源管理权限</summary>
          {restrictedCreation.map((item) => (
            <p key={item.page}>
              {item.label} · {item.reason}
            </p>
          ))}
        </details>
      )}
      <div
        className="log-source-list"
        onTouchStart={(e) => {
          const layout = e.currentTarget.closest('.log-layout');
          touchStart.current =
            !paused && !loading && layout && narrow && e.currentTarget.scrollTop <= 0 && e.touches.length === 1
              ? { y: e.touches[0].clientY, x: e.touches[0].clientX }
              : null;
        }}
        onTouchMove={(e) => {
          const start = touchStart.current;
          if (!start) return;
          const dy = e.touches[0].clientY - start.y;
          if (
            dy < 0 ||
            e.touches.length !== 1 ||
            Math.abs(e.touches[0].clientX - start.x) > 40 ||
            e.currentTarget.scrollTop > 0
          ) {
            touchStart.current = null;
            setPullDistance(0);
            return;
          }
          setPullDistance(dy);
        }}
        onTouchCancel={() => {
          touchStart.current = null;
          setPullDistance(0);
        }}
        onTouchEnd={(e) => {
          if (
            touchStart.current &&
            !paused &&
            !loading &&
            e.currentTarget.scrollTop <= 0 &&
            e.changedTouches[0].clientY - touchStart.current.y >= 64
          )
            void refresh();
          touchStart.current = null;
          setPullDistance(0);
        }}
      >
        {pullDistance > 10 && <small>{pullDistance >= 64 ? '松开刷新来源' : '下拉刷新来源'}</small>}
        {groups.map(([id, sources]) => (
          <section key={id}>
            <h3>{id ? `目标主机 · ${sources[0].hostName}` : localName}</h3>
            {sources.map((item) => (
              <div
                key={item.id}
                title={item.name}
                className={`log-source-item${selected.includes(item.id) ? ' selected' : ''}`}
              >
                <label>
                  <input
                    className="form-check"
                    type="checkbox"
                    data-source-id={item.id}
                    checked={selected.includes(item.id)}
                    disabled={!selected.includes(item.id) && selected.length >= 4}
                    onChange={() => toggle(item.id, true)}
                  />
                  <strong title={item.name}>{logStem(item.name)}</strong>
                </label>
                {item.mode === 'console' ? (
                  <small>标准输出 / 错误</small>
                ) : (
                  <details className="path-summary">
                    <summary title={item.path}>
                      <span>{item.path.split(/[\\/]+/).at(-1)}</span>
                    </summary>
                    <code className="disclosure-scroll">{item.path}</code>
                  </details>
                )}
              </div>
            ))}
          </section>
        ))}
        {!groups.length && (hostLoad === 'pending' || (loading && !hostLoad)) ? (
          <Skeleton kind="list" label="正在读取日志来源…" />
        ) : (
          !groups.length && (
            <p>
              {sourceStatus[''] === 'failed'
                ? '日志来源未更新，可重新刷新来源。'
                : hostLoad === 'failed'
                  ? '读取目标主机的日志来源失败，请查看来源提示。'
                  : missingHost
                    ? '目标主机已移除或当前访客无权查看其日志。'
                    : '暂无匹配的日志来源。'}
            </p>
          )
        )}
      </div>
      <NoticeList label="来源提示" notices={catalog.warnings} />
    </aside>
  );
  const switcher = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const strip = switcher.current;
    if (!strip || !active) return;
    const reveal = () => {
      const tab = strip.querySelector<HTMLButtonElement>('[aria-pressed=true]');
      if (!tab) return;
      const outer = strip.getBoundingClientRect();
      const button = tab.getBoundingClientRect();
      if (button.left < outer.left) strip.scrollLeft -= outer.left - button.left;
      else if (button.right > outer.right) strip.scrollLeft += button.right - outer.right;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [active, single, started, paneId, selected, byId]);
  const current = panes.find((source) => source.id === paneId);
  const output = !!current && started;
  function restoreGrid() {
    if (maximized) {
      setMaximized('');
      focusOutput();
    } else setReset((n) => n + 1);
  }
  return (
    <section className="log-center" ref={root} data-narrow={narrow}>
      <h1 className="sr-only">日志中心</h1>
      {error && (
        <p className="pc-error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="pc-message" role="status">
          {message}
        </p>
      )}
      {linkStatus === 'ready' && (
        <p className="pc-notice" role="status">
          {missingResourceLink('日志来源')}
        </p>
      )}
      {linkStatus === 'failed' && (
        <p className="pc-notice" role="status">
          无法读取链接中的日志来源，请刷新来源重试。
        </p>
      )}
      {incident && (
        <section className="devkit-panel log-incident">
          {origin && (
            <RelatedLink page="monitor" id={origin.source}>
              返回监控 · {origin.name}
            </RelatedLink>
          )}
          <h3>故障前后 5 分钟 · {new Date(incidentTime).toLocaleString()}</h3>
          {incidentSource && (
            <p>
              {incidentSource.hostName || (incidentSource.hostId ? '目标主机' : '日志主机')} · {incidentSource.name}
            </p>
          )}
          <small>当前服务日志文件末尾 4 MiB · 默认脱敏 · 无时区的时间按日志主机本地时间解释</small>
          <pre>{incidentSource ? excerpt : loading ? '正在读取来源…' : '找不到有权读取的应用服务日志文件。'}</pre>
        </section>
      )}
      {output && (
        <div className="log-toolbar">
          <div className="log-stream-nav">
            <button type="button" className="secondary-button" onClick={returnToSources} aria-label="返回日志来源">
              <ListFilter size={16} />
              来源 {selected.length}/{catalog.sources.length}
            </button>
            <button
              className="icon-button"
              disabled={loading}
              aria-label="刷新来源"
              title="刷新来源"
              onClick={() => void refresh()}
            >
              <RefreshCw size={15} />
            </button>
          </div>
          <label className="log-query">
            <Search size={15} />
            <TextInput
              embedded
              aria-label="筛选日志内容"
              placeholder="搜索所有窗口"
              maxLength={200}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <select aria-label="日志级别" value={level} onChange={(e) => setLevel(e.target.value)}>
            <option value="all">全部级别</option>
            <option value="error">ERROR / FATAL</option>
            <option value="warn">WARN</option>
            <option value="info">INFO</option>
            <option value="debug">DEBUG</option>
          </select>
          <label className="log-regex">
            <input className="form-check" type="checkbox" checked={regex} onChange={(e) => setRegex(e.target.checked)} />
            正则
          </label>
          <label className="log-mask" data-raw={rawAllowed}>
            <input
              role="switch"
              className="liquid-toggle"
              type="checkbox"
              checked={!rawAllowed}
              disabled={!canReadRawLogs()}
              onChange={(e) => {
                setRaw(!e.target.checked);
                if (paused) setMessage('显示方式已切换，继续接收后重新读取。');
              }}
            />
            {rawAllowed ? '原始内容' : '主机脱敏'}
          </label>
          <div className="log-actions">
            {!narrow && selected.length > 1 && (
              <button className="secondary-button" onClick={restoreGrid}>
                <Grid2X2 size={15} />
                {maximized ? '恢复分窗' : '恢复平分'}
              </button>
            )}
            <button
              className="secondary-button"
              aria-pressed={paused}
              onClick={() => {
                if (paused) setMessage('');
                setPaused(!paused);
              }}
              title={`每 ${refreshSeconds} 秒读取一次，暂停后所有来源停止接收`}
            >
              {paused ? <Play size={14} /> : <Pause size={14} />}
              {paused ? '继续接收' : '暂停全部接收'}
            </button>
            {canExportLogs() && (
              <ActionPopover
                className="log-exports"
                label="重新读取近期日志，不应用筛选"
                triggerClassName="secondary-button"
                trigger={
                  <>
                    <Download size={15} />
                    近期日志
                  </>
                }
              >
                <strong>重新读取近期日志 · 文件最多 1 MiB</strong>
                <small>不应用筛选 · {rawAllowed ? '原始内容' : '已脱敏'}</small>
                {panes.map((source) => (
                  <button key={source.id} className="text-button" disabled={!byId.has(source.id)} onClick={() => void exportLog(source)}>
                    {streamLabel(source)} · {source.name}
                  </button>
                ))}
              </ActionPopover>
            )}
            <ActionPopover
              className="log-toolbar-menu"
              triggerClassName="icon-button"
              label="日志显示选项"
              trigger={<Ellipsis size={16} />}
            >
              <button className="text-button" onClick={returnToSources}>
                <Columns2 size={15} />
                选择日志来源
              </button>
              <small>
                {paused ? '已暂停接收' : `每 ${refreshSeconds} 秒增量读取`} · {rawAllowed ? '原始内容' : '已脱敏'}
              </small>
              <small>各窗菜单可另存当前筛选结果、独立暂停滚动，拖动分隔线或用方向键调整大小。</small>
            </ActionPopover>
          </div>
        </div>
      )}
      <div className="log-layout" data-stage={output ? 'output' : 'choose'}>
        {!output
          ? picker
          : browseSources && (
              <Modal
                active={active}
                wide
                className="log-source-dialog"
                title="选择日志来源"
                closeLabel="返回日志窗"
                close={showOutput}
              >
                {picker}
              </Modal>
            )}
        {!!selected.length && (
          <div className="log-streams" ref={streams} hidden={!output}>
            {single && selected.length > 1 && (
              <div
                ref={switcher}
                className="log-switcher"
                role="group"
                aria-label="切换日志流"
                onKeyDown={(e) => {
                  const index = selected.indexOf(paneId);
                  const next =
                    e.key === 'ArrowLeft'
                      ? (index + selected.length - 1) % selected.length
                      : e.key === 'ArrowRight'
                        ? (index + 1) % selected.length
                        : e.key === 'Home'
                          ? 0
                          : e.key === 'End'
                            ? selected.length - 1
                            : -1;
                  if (next < 0) return;
                  e.preventDefault();
                  changeStream(selected[next], false);
                  e.currentTarget.querySelectorAll('button')[next]?.focus();
                }}
              >
                {panes.map((source) => (
                  <button
                    type="button"
                    key={source.id}
                    aria-pressed={paneId === source.id}
                    tabIndex={paneId === source.id ? 0 : -1}
                    title={source.hostName ? `${source.hostName} / ${source.name}` : source.name}
                    onClick={() => changeStream(source.id)}
                  >
                    {streamLabel(source)}
                  </button>
                ))}
              </div>
            )}
            <LogSplit count={panes.length} single={single} reset={reset}>
              {panes.map((source) => (
                <LogPane
                  active={active}
                  key={`${source.id}:${rawAllowed}:${!loading && !byId.has(source.id)}`}
                  source={source}
                  focused={source.id === paneId}
                  tracking={active && !paused && byId.has(source.id)}
                  visible={output && (!single || paneId === source.id)}
                  maximized={!!maximized}
                  maximize={
                    !narrow && selected.length > 1
                      ? () => {
                          setFocusedSource(source.id);
                          setMaximized(maximized ? '' : source.id);
                          focusOutput();
                        }
                      : undefined
                  }
                  refreshSeconds={refreshSeconds}
                  waiting={query !== appliedQuery}
                  query={appliedQuery}
                  regex={regex}
                  level={level}
                  redact={!rawAllowed}
                  exportLog={byId.has(source.id) ? (snapshot) => void exportLog(source, snapshot) : undefined}
                  close={() => toggle(source.id)}
                  onFocus={() => {
                    if (source.id !== paneId) setFocusedSource(source.id);
                  }}
                />
              ))}
            </LogSplit>
          </div>
        )}
      </div>
    </section>
  );
}
