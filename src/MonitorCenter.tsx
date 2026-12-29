import { usePageSlice } from './usePageSlice';
import ResultPager from './ResultPager';
import { TextInput } from './TextControl';
import MonitorContentRule from './MonitorContentRule';
import { normalizeContentRule } from '../shared/monitor-content.mjs';
import Skeleton from './Skeleton';
import SegmentedControl from './SegmentedControl';
import { useMemo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Activity, Plus, RefreshCw, Search, Pencil, Trash2, Play, Pause, History, Filter, Ellipsis } from 'lucide-react';
import ActionPopover from './ActionPopover';
import { MonitorOverview, MonitorRow, MonitorEvents } from './MonitorBoard';
import { Latency, SampleBars } from './MonitorCharts';
import { labels, time, shortTime, monitorAddress, outageStart, monitorSamples, elapsedSince } from './monitor-presentation';
import { monitorRequest, monitorSourceKey, monitorSourceLink } from './monitor-api';
import type { Monitor, MonitorConfig, MonitorSource, MonitorState } from './monitor-api';
import { canOperateMonitor, canWriteWorkspace } from './workspace-remote';
import { Modal, ModalForm, ModalCancel, Field } from './project-components';
import { MotionButton, MotionPresence } from './Motion';
import { usePerformanceMode } from './DisplayMode';
import './monitor.css';
import './operation-views.css';
import { CreateRelated, RelatedLink, useWorkspaceGuard } from './related-workspaces';
import { missingResourceLink, ResourceLink, useWorkspaceResource, workspaceHash } from './workspace-links';

const localDate = (at?: string) =>
  at ? new Date(Date.parse(at) - new Date(at).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
const empty = (): MonitorConfig => ({
  id: '',
  name: '',
  type: 'http',
  url: '',
  host: '',
  port: 80,
  status: 200,
  interval: 60,
  timeout: 5,
  failures: 2,
  enabled: false,
  source: null,
  maintenance: null,
});

import { rememberVisit, incidentReturn, type IncidentVisit } from './incident-visit';
function notificationHost(value: string) {
  try {
    return new URL(value).host;
  } catch {
    return '请检查地址';
  }
}
export default function MonitorCenter({ active = true, focus }: { active?: boolean; focus?: { id: string } }) {
  const statusSeconds = usePerformanceMode() ? 15 : 5;
  const [data, setData] = useState<MonitorState | null>(null),
    [error, setError] = useState(''),
    [readError, setReadError] = useState(''),
    [busy, setBusy] = useState(false);
  const [search, setSearch] = useState(''),
    [requested, setFilter] = useState(''),
    [selected, setSelected] = useState('');
  const [draft, setDraft] = useState<MonitorConfig | null>(null),
    [revision, setRevision] = useState(0),
    [remove, setRemove] = useState<Monitor | null>(null);
  const [sources, setSources] = useState<{ label: string; source: MonitorSource }[]>([]),
    [sourceError, setSourceError] = useState('');
  const [start, setStart] = useState(''),
    [end, setEnd] = useState('');
  const acceptsContent = draft?.source ? draft.source.type === 'project' : draft?.type === 'http';
  const [sort, setSort] = useState('recent'),
    [minutes, setMinutes] = useState(35);
  const [allEvents, setAllEvents] = useState(false);
  const [choice, setChoice] = useState<{ id: string; at?: string }>();
  const [category, setCategory] = useState('all');
  const [keepSelection, setKeepSelection] = useState('');
  const addRef = useRef<HTMLButtonElement>(null);
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    if (!draft) setSubmitted(false);
  }, [!!draft]);
  const issues: Record<string, string> = {};
  if (draft && !draft.source && draft.type === 'http') {
    try {
      const target = new URL(draft.url);
      if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) throw new Error();
    } catch {
      issues.url = '请输入不含用户名和密码的完整 HTTP(S) 地址。';
    }
  }
  if (draft && !draft.source && draft.type === 'tcp') {
    if (!draft.host.trim() || /[\s/\\?#@]/.test(draft.host.trim())) issues.host = '请输入主机名或 IP，不含协议和路径。';
    if (!Number.isInteger(draft.port) || draft.port < 1 || draft.port > 65535) issues.port = '端口应为 1–65535 之间的整数。';
  }
  if (
    draft &&
    (draft.source?.type === 'project' || (!draft.source && draft.type === 'http')) &&
    (!Number.isInteger(draft.status) || draft.status < 100 || draft.status > 599)
  )
    issues.status = '预期状态码应为 100–599 之间的整数。';
  const generation = useRef(0),
    working = useRef(false);
  const detailRef = useRef<HTMLElement>(null),
    listRef = useRef<HTMLDivElement>(null);
  const [details, setDetails] = useState(false);
  const restoreCard = useRef<HTMLButtonElement | null>(null);
  function selectMonitor(id: string, trigger?: HTMLButtonElement, at?: string) {
    setFilter(filter);
    restoreOffset.current = listRef.current?.scrollTop ?? 0;
    restoreCard.current =
      trigger ??
      listRef.current?.querySelector<HTMLButtonElement>(`[data-monitor="${CSS.escape(id)}"] .monitor-card-select`) ??
      null;
    if (at) setChoice({ id, at });
    setAllEvents(false);
    setSelected(id);
    setDetails(true);
    requestAnimationFrame(() => {
      detailRef.current?.focus({ preventScroll: true });
      detailRef.current?.scrollIntoView({ block: 'start' });
    });
  }
  function returnToCard() {
    if (!visible.some((row) => row.id === selected)) setLeftList(selected);
    setDetails(false);
    requestAnimationFrame(() => {
      const card = restoreCard.current?.isConnected
        ? restoreCard.current
        : (listRef.current?.querySelector<HTMLButtonElement>('.monitor-card-select[aria-pressed="true"]') ??
          listRef.current?.querySelector<HTMLButtonElement>('.monitor-card-select'));
      if (listRef.current) listRef.current.scrollTop = restoreOffset.current;
      card?.focus({ preventScroll: true });
      card?.scrollIntoView({ block: 'nearest' });
    });
  }
  const edit = canWriteWorkspace('monitor'),
    operate = canOperateMonitor();
  const reading = useRef<Promise<void> | undefined>(undefined);
  const known = useRef<string | undefined>(undefined);
  const resource = useWorkspaceResource('monitor');
  const lastLink = useRef(resource);
  if (active) lastLink.current = resource;
  const linked = active ? resource : lastLink.current;
  const [away, setAway] = useState(false);
  const visiting = useRef<IncidentVisit | undefined>(undefined);
  function onVisit(button: HTMLButtonElement, item: { at: string; logJar?: string; name: string; id: string }) {
    visiting.current = rememberVisit({
      target: new WeakRef(button),
      source: linked,
      resource: 'incident:' + Date.parse(item.at) + ':' + item.logJar,
      name: item.name,
      id: item.id,
    });
  }
  useEffect(() => {
    if (!active && visiting.current) setAway(true);
  }, [active]);
  const [leftList, setLeftList] = useState('');

  const tcpLink = linked === 'tcp-check' || linked?.startsWith('tcp-check/');
  const sourceFilter = linked?.startsWith('source:') ? linked : undefined;
  const guard = useWorkspaceGuard();
  useEffect(() => {
    if (active && away) {
      setAway(false);
      const origin = visiting.current;
      visiting.current = undefined;
      if (incidentReturn(origin?.resource) === origin) rememberVisit();
      if (origin && origin.source === linked) {
        requestAnimationFrame(() => {
          const target = origin.target.deref();
          if (!target?.isConnected) {
            setLeftList(origin.id);
            return;
          }
          target.focus({ preventScroll: true });
          target.scrollIntoView({ block: 'nearest' });
        });
        return;
      }
    }
    const id = linked || focus?.id;
    if (active && id && !tcpLink) {
      setCategory('all');
      setDetails(!id.startsWith('source:'));
      setSelected(id);
      setSearch('');
      setFilter('all');
    }
  }, [active, focus, linked, tcpLink]);
  async function action(
    action: 'upsert' | 'remove' | 'toggle' | 'check',
    payload: unknown,
    success?: (state: MonitorState) => void,
  ) {
    if (working.current) return;
    generation.current++;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      const next = await monitorRequest<MonitorState>(action, {
        ...(payload as object),
        compact: true,
        detailId,
        trendIds,
        showEvents: allEvents,
      });
      known.current = next.version;
      setData(next);
      success?.(next);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  function open(item?: Monitor, source?: MonitorSource, tcp?: { host: string; port: number }) {
    const config = item ? structuredClone(item) : empty();
    if (source) config.source = source;
    if (tcp) Object.assign(config, { type: 'tcp', ...tcp });
    setDraft(config);
    setRevision(data?.revision || 0);
    setStart(localDate(config.maintenance?.start));
    setEnd(localDate(config.maintenance?.end));
    setError('');
    setSources([]);
    setSourceError('');
  }
  useEffect(() => {
    if (!active || !tcpLink || !linked || !edit || !data || draft || remove) return;
    const [, host = '', rawPort = ''] = linked.split('/');
    const port = Number(rawPort);
    // Consume the navigation once; closing or refreshing the draft must not reopen it.
    history.replaceState(history.state, '', workspaceHash('monitor'));
    window.dispatchEvent(new Event('hashchange'));
    open(undefined, undefined, {
      host: /^[\w.:[\]-]{1,253}$/.test(host) ? host : '',
      port: /^\d{1,5}$/.test(rawPort) && port >= 1 && port <= 65535 ? port : 0,
    });
  }, [active, tcpLink, linked, edit, data, draft, remove]);
  const editing = !!draft;
  useEffect(() => {
    if (!active || !editing) return;
    let current = true;
    void monitorRequest<typeof sources>('sources')
      .then((items) => {
        if (current) {
          setSources(items);
          setSourceError('');
        }
      })
      .catch((error) => {
        if (current) setSourceError(error.message);
      });
    return () => {
      current = false;
    };
  }, [active, editing]);
  const related = useMemo(
    () =>
      sourceFilter
        ? data?.monitors.filter((item) => item.source && monitorSourceKey(item.source) === sourceFilter)
        : data?.monitors,
    [data?.monitors, sourceFilter],
  );
  const { counts, delayed, entries } = useMemo(() => {
    const counts = new Map<string, number>([['all', related?.length ?? 0]]);
    let delayed = 0;
    const entries = (related ?? []).map((item) => {
      counts.set(item.state, (counts.get(item.state) ?? 0) + 1);
      if (item.delayed) delayed++;
      return { item, text: [item.name, item.url, item.host, item.sourceHost, item.executionHost].join(' ').toLowerCase() };
    });
    return { counts, delayed, entries };
  }, [related]);
  const filter = requested || (counts.get('down') ? 'down' : 'all');
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    const matches = entries
      .filter(
        ({ item, text }) =>
          (filter === 'all' || filter === item.state) &&
          text.includes(term) &&
          (category === 'all' || (category === 'source' ? !!item.source : !item.source && item.type === category)),
      )
      .map((row) => row.item);
    const started = (m: Monitor) => Date.parse(outageStart(m) || m.checkedAt || '') || 0;
    return matches.sort((a, b) =>
      sort === 'name'
        ? a.name.localeCompare(b.name, 'zh-CN')
        : sort === 'duration'
          ? (outageStart(a) ? started(a) : Infinity) - (outageStart(b) ? started(b) : Infinity)
          : filter === 'down'
            ? started(b) - started(a)
            : 0,
    );
  }, [entries, filter, search, category, sort]);
  const cards = usePageSlice(visible, JSON.stringify([sourceFilter, search, filter, category, sort]), 20);
  useLayoutEffect(() => {
    if (!keepSelection || details) return;
    const index = visible.findIndex((item) => item.id === keepSelection);
    if (index >= 0 && Math.floor(index / 20) !== cards.page) {
      cards.onPage(Math.floor(index / 20));
      return;
    }
    const frame = requestAnimationFrame(() => {
      const button =
        listRef.current?.querySelector<HTMLButtonElement>(
          `[data-monitor="${CSS.escape(keepSelection)}"] .monitor-card-select`,
        ) ??
        listRef.current?.querySelector<HTMLButtonElement>('.monitor-card-select') ??
        addRef.current;
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: 'nearest' });
      setKeepSelection('');
    });
    return () => cancelAnimationFrame(frame);
  }, [keepSelection, visible, cards.page, details]);
  function reveal(item?: Monitor) {
    setDetails(false);
    setSelected(item?.id || '');
    setKeepSelection(item?.id || 'empty');
    if (!item) return;
    if (filter !== 'all' && filter !== item.state) setFilter('all');
    if (category !== 'all' && (item.source ? 'source' : item.type) !== category) setCategory('all');
    if (
      ![item.name, item.url, item.host, item.sourceHost, item.executionHost]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase())
    )
      setSearch('');
  }
  const restoreOffset = useRef(0);
  useEffect(() => {
    if (!details || !selected) return;
    const index = visible.findIndex((item) => item.id === selected);
    if (index >= 0 && Math.floor(index / 20) !== cards.page) cards.onPage(Math.floor(index / 20));
  }, [details, selected, visible, cards.page]);
  function addMonitor() {
    if (!guard('monitor', 'edit')) return;
    if (sourceFilter?.startsWith('source:projects:')) {
      if (!guard('projects')) return;
      const [profileId, projectId] = sourceFilter.slice('source:projects:'.length).split(':');
      if (profileId && projectId) return open(undefined, { type: 'project', profileId, projectId });
    }
    if (sourceFilter?.startsWith('source:jar:')) {
      const id = sourceFilter.slice('source:jar:'.length);
      if (!(id.includes(':') ? guard('jar', 'control') : guard('jar'))) return;
      return open(undefined, { type: 'jar', id });
    }
    if (sourceFilter?.startsWith('source:lan-hosts:')) {
      if (!guard('lan-hosts')) return;
      return open(undefined, { type: 'lan', id: sourceFilter.slice('source:lan-hosts:'.length) });
    }
    open();
  }
  const inspected = details ? related?.find((item) => item.id === selected) : undefined;
  const current = inspected ?? cards.items.find((item) => item.id === selected) ?? cards.items[0];
  const detailId = current?.id;
  const trendIds = inspected ? [] : cards.items.map((item) => item.id);
  const trendScope = JSON.stringify(trendIds);
  const selectedAt = current?.id === choice?.id ? choice?.at : undefined;
  const samples = current ? monitorSamples(current.samples, minutes) : [];
  const selectSample = (at?: string) => current && setChoice({ id: current.id, at });
  const currentTarget = related?.find((item) => item.id === draft?.id);
  const editName = sources.find((item) => JSON.stringify(item.source) === JSON.stringify(draft?.source))?.label;
  function changeFilter(next: string) {
    setDetails(false);
    setFilter(next);
    setSelected('');
  }
  const range = (
    <select
      aria-label="趋势时间范围"
      value={minutes}
      onChange={(e) => {
        setFilter(filter);
        setMinutes(Number(e.target.value));
        setChoice(undefined);
      }}
    >
      <option value={35}>最近 35 分钟</option>
      <option value={60}>最近 1 小时</option>
      <option value={0}>最近 60 次</option>
    </select>
  );
  function monitorActions(item: Monitor) {
    if (!edit && !operate) return null;
    return (
      <ActionPopover
        label={`管理 ${item.name}`}
        className="monitor-menu"
        triggerClassName="icon-button"
        trigger={<Ellipsis size={16} />}
      >
        {operate && (
          <button
            type="button"
            className="text-button"
            disabled={busy || item.checking || !item.enabled || item.state === 'maintenance' || !!item.runRestriction}
            onClick={() => void action('check', { id: item.id })}
          >
            <RefreshCw size={15} />
            <span style={{ overflowWrap: 'anywhere' }}>检测 {item.name}</span>
          </button>
        )}
        {operate && (
          <button
            className="text-button"
            title={item.enabled ? '暂停监控' : item.runRestriction || '启用监控'}
            aria-label={`${item.enabled ? '暂停' : '启用'} ${item.name}`}
            disabled={busy || (!item.enabled && !!item.runRestriction)}
            onClick={() => void action('toggle', { id: item.id, revision: data!.revision, enabled: !item.enabled })}
          >
            {item.enabled ? <Pause size={15} /> : <Play size={15} />}
            {item.enabled ? '暂停监控' : '启用监控'}
          </button>
        )}
        {edit && (
          <>
            <button className="text-button" aria-label={`编辑 ${item.name}`} disabled={busy} onClick={() => open(item)}>
              <Pencil size={15} />
              编辑监控
            </button>
            <button
              className="text-button monitor-delete"
              aria-label={`删除 ${item.name}`}
              disabled={busy || (!operate && item.enabled)}
              onClick={() => {
                setRemove(item);
                setRevision(data!.revision);
                setError('');
              }}
            >
              <Trash2 size={15} />
              删除监控
            </button>
          </>
        )}
        {item.runRestriction && <small>{item.runRestriction}</small>}
      </ActionPopover>
    );
  }
  const checkButton = operate && inspected && (
    <MotionButton
      type="button"
      className="secondary-button"
      busy={busy || current.checking}
      disabled={busy || current.checking || !current.enabled || current.state === 'maintenance' || !!current.runRestriction}
      title={current.runRestriction || `检测 ${current.name}`}
      onClick={() => void action('check', { id: current.id })}
    >
      <RefreshCw size={15} />
      立即检测
    </MotionButton>
  );

  function refresh() {
    if (working.current) return;
    if (reading.current) return reading.current;
    const request = generation.current;
    reading.current = monitorRequest<MonitorState | { unchanged: true }>('get', {
      compact: true,
      detailId,
      trendIds,
      showEvents: allEvents,
      known: known.current,
    })
      .then((next) => {
        if (request !== generation.current) return;
        if (!('unchanged' in next)) {
          known.current = next.version;
          setData(next);
        }
        setReadError('');
      })
      .catch((failure) => {
        if (request === generation.current) setReadError(failure.message);
      })
      .finally(() => {
        reading.current = undefined;
      });
    return reading.current;
  }
  useEffect(() => {
    if (!active || busy) return;
    let stopped = false,
      timer: number | undefined,
      polling = false;
    async function poll() {
      if (stopped || polling || document.hidden) return;
      polling = true;
      clearTimeout(timer);
      // Wait out a previous selection's read before requesting this detail.
      if (reading.current) await reading.current;
      if (!stopped && !document.hidden) await refresh();
      polling = false;
      if (!stopped) timer = window.setTimeout(poll, statusSeconds * 1000);
    }
    document.addEventListener('visibilitychange', poll);
    void poll();
    return () => {
      stopped = true;
      generation.current++;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [active, busy, statusSeconds, detailId, trendScope, allEvents]);
  const filters = [
    'down',
    'all',
    'up',
    ...['pending', 'maintenance', 'unknown', 'paused'].filter((k) => counts.has(k) || filter === k),
  ];
  const restrictedSource =
    draft?.source &&
    data?.monitors.find((item) => item.id === draft.id && JSON.stringify(item.source) === JSON.stringify(draft.source))
      ?.runRestriction;
  const frozen = !!draft?.enabled && (!operate || !!restrictedSource);
  return (
    <section className="monitor-center">
      <header className="monitor-heading">
        <div className="monitor-brand">
          <h1>{inspected ? '监控详情' : '监控概览'}</h1>
          {data && (
            <span title={`由主机发起，切换页面后继续。主机应用或独立服务退出后停止。每 ${statusSeconds} 秒刷新状态。`}>
              {counts.get('all')} 个目标 · {shortTime(data.checkedAt)} 更新
            </span>
          )}
        </div>
        <div className="monitor-actions">
          {!inspected && !!related?.length && (
            <button
              className="secondary-button"
              onClick={() => {
                setFilter(filter);
                setAllEvents(true);
              }}
            >
              <History size={15} />
              事件与记录
            </button>
          )}
          <button className="secondary-button" disabled={busy} onClick={() => void refresh()}>
            <RefreshCw size={15} />
            刷新
          </button>
          {checkButton}
          {edit && !!related?.length && (
            <button ref={addRef} className="run-button" onClick={addMonitor}>
              <Plus size={15} />
              添加监控
            </button>
          )}
        </div>
      </header>
      {readError && (
        <p role="alert" className="pc-error">
          {readError}
        </p>
      )}
      {error && !draft && !remove && (
        <p className="pc-error" role="alert">
          {error}
        </p>
      )}
      {leftList && (
        <div role="status" className="monitor-note">
          {related?.find((item) => item.id === leftList)?.name || '原监控'} 已离开当前列表或事件页。
          {related?.some((item) => item.id === leftList) && (
            <button
              className="text-button"
              onClick={() => {
                reveal(related.find((item) => item.id === leftList));
                setLeftList('');
              }}
            >
              查看该监控
            </button>
          )}
          <button className="text-button" onClick={() => setLeftList('')}>
            关闭提示
          </button>
        </div>
      )}
      {sourceFilter && (
        <div className="monitor-note">
          <span>正在查看此来源的关联监控</span>
          <RelatedLink page="monitor">查看全部监控</RelatedLink>
        </div>
      )}
      {tcpLink && !edit && (
        <p className="pc-notice" role="status">
          当前账号可以查看已有监控，创建 TCP 检测需要监控编辑权限。
        </p>
      )}
      {linked && !sourceFilter && !tcpLink && data && !data.monitors.some((item) => item.id === linked) && (
        <p className="pc-notice" role="status">
          {missingResourceLink('监控')}
        </p>
      )}
      {delayed > 0 && (
        <p role="status" className="pc-notice">
          {delayed} 项检测已逾期，正在按到期顺序排队。
        </p>
      )}
      {data?.storageError && (
        <p className="pc-error" role="alert">
          监控记录保存失败：{data.storageError}。请检查主机配置目录权限与磁盘空间。
        </p>
      )}
      {!inspected && !!related?.length && (
        <>
          <MonitorOverview
            counts={counts}
            visible={visible}
            current={current}
            minutes={minutes}
            events={() => {
              setFilter(filter);
              setAllEvents(true);
            }}
            inspect={(item, at) => selectMonitor(item.id, undefined, at)}
            selectedAt={selectedAt}
            select={selectSample}
          />
          <div className="monitor-toolbar">
            <div className="monitor-filters" role="group" aria-label="按监控状态查看">
              {filters.map((key) => (
                <button key={key} aria-pressed={filter === key} onClick={() => changeFilter(key)}>
                  {key === 'all' ? '全部' : labels[key]} <strong>{counts.get(key) ?? 0}</strong>
                </button>
              ))}
            </div>
            <select
              aria-label="目标排序"
              value={sort}
              onChange={(e) => {
                setFilter(filter);
                setSort(e.target.value);
              }}
            >
              <option value="recent">{filter === 'down' ? '最近发生' : '默认顺序'}</option>
              <option value="duration">持续最久</option>
              <option value="name">名称排序</option>
            </select>
            <label>
              <Search size={15} />
              <TextInput
                embedded
                aria-label="搜索监控"
                placeholder="查找监控目标"
                value={search}
                onChange={(e) => {
                  setFilter(filter);
                  setSearch(e.target.value);
                }}
              />
            </label>
            <ActionPopover
              keepOpen
              className="monitor-options"
              label="监控筛选"
              triggerClassName="secondary-button"
              trigger={
                <>
                  <Filter size={15} />
                  筛选{(minutes !== 35 || category !== 'all') && ' · ' + visible.length}
                </>
              }
            >
              <label>趋势时间范围{range}</label>
              <label>
                检测类型
                <select
                  aria-label="筛选检测类型"
                  value={category}
                  onChange={(e) => {
                    setFilter(filter);
                    setCategory(e.target.value);
                  }}
                >
                  <option value="all">所有类型</option>
                  <option value="http">HTTP / HTTPS</option>
                  <option value="tcp">TCP 端口</option>
                  <option value="source">关联来源</option>
                </select>
              </label>
              <button
                className="text-button"
                onClick={() => {
                  changeFilter('all');
                  setSort('recent');
                  setChoice(undefined);
                  setMinutes(35);
                  setCategory('all');
                  setSearch('');
                }}
              >
                重置筛选
              </button>
            </ActionPopover>
          </div>
          <ResultPager
            label="监控列表分页"
            jumpLabel="跳转到监控页"
            page={cards.page}
            pages={cards.pages}
            onPage={(number) => {
              setFilter(filter);
              cards.onPage(number);
              setSelected('');
              if (listRef.current) listRef.current.scrollTop = 0;
            }}
          />
        </>
      )}
      {!data ? (
        readError ? (
          <div className="monitor-empty">监控数据暂不可用，请刷新重试。</div>
        ) : (
          <Skeleton kind="list" label="正在读取主机监控…" />
        )
      ) : !visible.length && !inspected ? (
        <div className="monitor-empty">
          <Activity size={32} />
          <h2>
            {sourceFilter && !related?.length ? '此来源尚无关联监控' : data.monitors.length ? '没有匹配的监控' : '暂无监控'}
          </h2>
          <p>
            {!edit && !data.monitors.length
              ? '主机发布监控后，可在这里查看状态和历史。'
              : sourceFilter && !related?.length && !edit
                ? '当前来源没有可查看的监控。'
                : sourceFilter && !related?.length
                  ? '添加监控时将自动选中当前来源。'
                  : data.monitors.length
                    ? '调整关键词或状态筛选。'
                    : '添加 HTTP 或 TCP 检测，也可关联已有项目入口和服务健康地址。'}
          </p>
          {filter !== 'all' && !!related?.length && (
            <button className="secondary-button" onClick={() => changeFilter('all')}>
              在全部状态中查找
            </button>
          )}
          {edit && !related?.length && (
            <button ref={addRef} className="run-button" onClick={addMonitor}>
              <Plus size={15} />
              添加监控
            </button>
          )}
        </div>
      ) : (
        <div className="monitor-board" data-inspecting={!!inspected}>
          <div className="monitor-list" ref={listRef} aria-label="监控列表">
            <div className="monitor-labels" aria-hidden="true">
              <span>监控目标</span>
              <span>{filter === 'down' ? '故障类型' : '当前状态'}</span>
              <span>持续时间</span>
              <span>{minutes === 0 ? '最近 60 次' : `最近 ${minutes} 分钟`}</span>
              <span>上次检测</span>
            </div>
            {cards.items.map((item) => (
              <MonitorRow
                key={item.id}
                item={item}
                isCurrent={current?.id === item.id}
                now={data.checkedAt}
                minutes={minutes}
                focus={() => setSelected(item.id)}
                open={(button) => selectMonitor(item.id, button)}
                actions={monitorActions(item)}
              />
            ))}
          </div>
          {inspected && current && (
            <aside className="monitor-detail" ref={detailRef} tabIndex={-1} aria-label={`${current.name}监控详情`}>
              <div className="monitor-detail-heading">
                <button type="button" className="text-button monitor-return" onClick={returnToCard}>
                  返回所选监控
                </button>
                <h2>{current.name}</h2>
                <span className={`monitor-status ${current.state}`}>{labels[current.state]}</span>
                {range}
                {monitorActions(current)}
              </div>
              <code>{monitorAddress(current)}</code>
              <div className="monitor-result">
                {outageStart(current) && (
                  <>
                    <span>故障开始 {time(outageStart(current))}</span>
                    <span>已持续 {elapsedSince(outageStart(current), data.checkedAt)}</span>
                  </>
                )}
                <span>
                  最近检测 {time(current.checkedAt)} · {current.detail || '尚未检测'}
                </span>
              </div>
              {current.runRestriction && <p>{current.runRestriction}</p>}
              {current.certificate && (
                <p>
                  HTTPS 证书 · {current.certificate.host} · {time(current.certificate.expires)} 到期 · 剩余{' '}
                  {Math.ceil((Date.parse(current.certificate.expires) - Date.now()) / 86400000)} 天（采集于{' '}
                  {time(current.certificate.checkedAt)}）
                </p>
              )}
              {current.executionHost && <p>检测从目标主机 {current.executionHost} 发起</p>}
              {current.notification && (
                <p role="status">
                  {current.notification.event === 'certificate'
                    ? '证书到期提醒'
                    : current.notification.event === 'down'
                      ? '故障'
                      : '恢复'}{' '}
                  · {current.notification.detail} · {time(current.notification.at)}
                </p>
              )}
              {current.source && (
                <RelatedLink {...monitorSourceLink(current.source)}>
                  {current.source.type === 'project'
                    ? '查看来源项目'
                    : current.source.type === 'jar'
                      ? '查看应用服务'
                      : '查看来源主机'}
                </RelatedLink>
              )}
              <ResourceLink page="monitor" id={current.id} />
              <div className="monitor-history">
                <div className="monitor-readings">
                  <h3>响应耗时（ms）</h3>
                  {selectedAt && !samples.some((s) => s.at === selectedAt) && (
                    <p role="status">
                      所选事件在 {time(selectedAt)}，当前区间没有对应采样。
                      {samples.length > 0 && (
                        <>
                          当前采样从 {time(samples[0].at)} 到 {time(samples.at(-1)!.at)}。
                        </>
                      )}
                      {minutes !== 0 && (
                        <button className="text-button" onClick={() => setMinutes(0)}>
                          展开最近 60 次
                        </button>
                      )}
                    </p>
                  )}
                  <Latency key={current.id} samples={samples} selectedAt={selectedAt} select={selectSample} />
                  <SampleBars
                    key={current.id + '-' + minutes}
                    samples={samples}
                    selectedAt={selectedAt}
                    select={selectSample}
                  />
                </div>
                <div className="monitor-dossier">
                  <MonitorEvents
                    onVisit={onVisit}
                    targets={[current]}
                    selectedAt={selectedAt}
                    inspect={(event) => {
                      selectSample(event.at);
                      detailRef.current?.querySelector('.monitor-readings')?.scrollIntoView({ block: 'nearest' });
                    }}
                  />
                  <details>
                    <summary>检测配置与样本统计</summary>
                    <dl>
                      <div>
                        <dt>24 小时已保存样本</dt>
                        <dd>{current.sampleCount} 次</dd>
                      </div>
                      <div>
                        <dt>样本可用率</dt>
                        <dd>{current.availability === null ? '—' : current.availability + '%'}</dd>
                      </div>
                      <div>
                        <dt>平均耗时</dt>
                        <dd>{current.average === null ? '—' : current.average + ' ms'}</dd>
                      </div>
                      <div>
                        <dt>检测间隔</dt>
                        <dd>{current.interval} 秒</dd>
                      </div>
                      <div>
                        <dt>故障确认</dt>
                        <dd>连续失败 {current.failures} 次</dd>
                      </div>
                      <div>
                        <dt>超时</dt>
                        <dd>{current.timeout} 秒</dd>
                      </div>
                    </dl>
                    <p>检测在主机上运行。最多保留 1,440 次或 7 天记录，趋势取最近 60 次内的样本。</p>
                  </details>
                </div>
              </div>
            </aside>
          )}
        </div>
      )}
      <MotionPresence kind="dialog" present={allEvents}>
        {allEvents && (
          <Modal active={active} title="事件与记录" close={() => setAllEvents(false)}>
            <p>当前筛选 · {visible.length} 个目标</p>
            <MonitorEvents
              onVisit={onVisit}
              targets={visible}
              all
              inspect={(event) => selectMonitor(event.id, undefined, event.at)}
            />
          </Modal>
        )}
      </MotionPresence>
      <MotionPresence kind="dialog" present={!!draft}>
        {draft && (
          <Modal
            active={active}
            title={draft.id ? '编辑监控' : '添加监控'}
            closeLabel="关闭监控编辑"
            close={() => {
              setDraft(null);
              setError('');
            }}
            draft={{ ...draft, start, end }}
            busy={busy}
          >
            <ModalForm
              footer={
                <footer className="pc-form-footer monitor-save">
                  <span>
                    {draft.id
                      ? '更改目标或成功标准后开始新的检测序列，旧故障记录保留。'
                      : draft.enabled
                        ? '由主机开始定时检测。'
                        : '保存为已暂停的监控。'}
                  </span>
                  <ModalCancel />
                  <MotionButton className="run-button" busy={busy} disabled={busy || frozen}>
                    {draft.enabled ? '保存并启用' : '保存为暂停'}
                  </MotionButton>
                </footer>
              }
              className="monitor-form"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                setSubmitted(true);
                const form = event.currentTarget;
                for (const control of Array.from(form.elements)) {
                  if (!(control instanceof HTMLInputElement) || control.disabled) continue;
                  if (issues[control.name] || !control.validity.valid) {
                    const group = control.closest('details');
                    if (group) group.open = true;
                    control.focus();
                    if (!issues[control.name]) control.reportValidity();
                    return;
                  }
                }
                const contentRule = acceptsContent ? (draft.contentRule ?? null) : null;
                if (contentRule) {
                  if (data?.contentRuleVersion !== 1) {
                    setError('当前主机未提供业务内容检查，请更新主机后再保存。');
                    return;
                  }
                  try {
                    normalizeContentRule(contentRule);
                  } catch (failure) {
                    setError((failure as Error).message);
                    form.querySelector<HTMLInputElement>('input[name=contentValue]')?.focus();
                    return;
                  }
                }
                if (!!start !== !!end || (start && end && new Date(start) >= new Date(end))) {
                  setError('请同时填写维护开始与结束时间，结束时间应晚于开始时间。');
                  const control = form.querySelector<HTMLInputElement>(
                    start ? '[name=maintenanceEnd]' : '[name=maintenanceStart]',
                  );
                  const group = control?.closest('details');
                  if (group) group.open = true;
                  control?.focus();
                  return;
                }
                void action(
                  'upsert',
                  {
                    revision,
                    monitor: {
                      ...draft,
                      contentRule,
                      maintenance:
                        start && end ? { start: new Date(start).toISOString(), end: new Date(end).toISOString() } : null,
                    },
                  },
                  (next) => {
                    setDraft(null);
                    const target = draft.id ? next.monitors.find((m) => m.id === draft.id) : next.monitors.at(-1);
                    if (target && sourceFilter && (!target.source || monitorSourceKey(target.source) !== sourceFilter)) {
                      history.replaceState(history.state, '', workspaceHash('monitor'));
                      window.dispatchEvent(new Event('hashchange'));
                    }
                    reveal(target);
                  },
                );
              }}
            >
              {error && (
                <p className="pc-error" role="alert">
                  {error}
                </p>
              )}
              {restrictedSource ? (
                <p className="pc-notice">{restrictedSource}</p>
              ) : (
                frozen && <p className="pc-notice">编辑运行中的监控需要运行权限，请联系主机管理者。</p>
              )}
              {currentTarget && (
                <span className={`monitor-status ${currentTarget.state}`}>
                  {labels[currentTarget.state]} · {currentTarget.detail || '尚无检测结果'}
                </span>
              )}
              <div className="monitor-form-row monitor-identity">
                <Field label="监控名称">
                  <TextInput
                    required
                    maxLength={120}
                    value={draft.name}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  />
                </Field>
                <Field label="检测来源">
                  <select
                    value={draft.source ? JSON.stringify(draft.source) : ''}
                    onChange={(event) =>
                      setDraft({ ...draft, source: event.target.value ? JSON.parse(event.target.value) : null })
                    }
                  >
                    <option value="">自定义地址</option>
                    {draft.source &&
                      !sources.some((item) => JSON.stringify(item.source) === JSON.stringify(draft.source)) && (
                        <option value={JSON.stringify(draft.source)}>当前关联（来源未开放或已删除）</option>
                      )}
                    {sources.map((item) => (
                      <option key={JSON.stringify(item.source)} value={JSON.stringify(item.source)}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="monitor-actions" aria-label="新建检测来源">
                {draft.source && (
                  <>
                    <strong>{editName || '当前关联不可用或正在读取'}</strong>
                    <RelatedLink {...monitorSourceLink(draft.source)}>查看所选来源</RelatedLink>
                  </>
                )}
                <CreateRelated from="monitor" page="projects">
                  添加项目
                </CreateRelated>
                <CreateRelated from="monitor" page="jar">
                  添加应用服务
                </CreateRelated>
                <CreateRelated from="monitor" page="lan-hosts">
                  新建主机
                </CreateRelated>
              </div>
              {sourceError && <p role="alert">关联来源读取失败：{sourceError}。仍可填写自定义地址。</p>}
              {!draft.source && (
                <div className="monitor-target">
                  <div className="pc-field choice-field">
                    <span>检测类型</span>
                    <SegmentedControl
                      label="检测类型"
                      value={draft.type}
                      options={[
                        { value: 'http', label: 'HTTP / HTTPS' },
                        { value: 'tcp', label: 'TCP 端口' },
                      ]}
                      onChange={(type) => setDraft({ ...draft, type })}
                    />
                  </div>
                  {draft.type === 'http' ? (
                    <Field label="检测地址">
                      <TextInput
                        name="url"
                        aria-invalid={submitted && !!issues.url}
                        aria-describedby={submitted && issues.url ? 'monitor-error-url' : undefined}
                        required
                        type="url"
                        placeholder="https://example.com/health"
                        value={draft.url}
                        onChange={(event) => setDraft({ ...draft, url: event.target.value })}
                      />
                      {submitted && issues.url && (
                        <small id="monitor-error-url" className="pc-error">
                          {issues.url}
                        </small>
                      )}
                    </Field>
                  ) : (
                    <div className="monitor-form-row">
                      <Field label="主机名 / IP">
                        <TextInput
                          name="host"
                          aria-invalid={submitted && !!issues.host}
                          aria-describedby={submitted && issues.host ? 'monitor-error-host' : undefined}
                          required
                          value={draft.host}
                          onChange={(event) => setDraft({ ...draft, host: event.target.value })}
                        />
                        {submitted && issues.host && (
                          <small id="monitor-error-host" className="pc-error">
                            {issues.host}
                          </small>
                        )}
                      </Field>
                      <Field label="端口">
                        <input
                          name="port"
                          aria-invalid={submitted && !!issues.port}
                          aria-describedby={submitted && issues.port ? 'monitor-error-port' : undefined}
                          required
                          type="number"
                          min={1}
                          max={65535}
                          value={draft.port || ''}
                          onChange={(event) => setDraft({ ...draft, port: Number(event.target.value) })}
                        />
                        {submitted && issues.port && (
                          <small id="monitor-error-port" className="pc-error">
                            {issues.port}
                          </small>
                        )}
                      </Field>
                    </div>
                  )}
                </div>
              )}
              {acceptsContent && (
                <MonitorContentRule
                  value={draft.contentRule}
                  supported={data?.contentRuleVersion === 1}
                  update={(contentRule) => setDraft({ ...draft, contentRule })}
                />
              )}
              <div className="monitor-timing">
                {(draft.source?.type === 'project' || (!draft.source && draft.type === 'http')) && (
                  <Field label="预期 HTTP 状态码">
                    <input
                      name="status"
                      aria-invalid={submitted && !!issues.status}
                      aria-describedby={submitted && issues.status ? 'monitor-error-status' : undefined}
                      required
                      type="number"
                      min={100}
                      max={599}
                      value={draft.status}
                      onChange={(event) => setDraft({ ...draft, status: Number(event.target.value) })}
                    />
                    {submitted && issues.status && (
                      <small id="monitor-error-status" className="pc-error">
                        {issues.status}
                      </small>
                    )}
                  </Field>
                )}
                {(
                  [
                    { key: 'interval', label: '检测间隔（秒）', min: 10, max: 86400 },
                    { key: 'timeout', label: '超时（秒）', min: 1, max: 60 },
                    { key: 'failures', label: '连续失败确认次数', min: 1, max: 10 },
                  ] as const
                ).map((field) => (
                  <Field label={field.label} key={field.key}>
                    <input
                      required
                      type="number"
                      min={field.min}
                      max={field.max}
                      value={draft[field.key]}
                      onChange={(event) => setDraft({ ...draft, [field.key]: Number(event.target.value) })}
                    />
                  </Field>
                ))}
              </div>
              <details className="monitor-extra" open={!!draft.maintenance}>
                <summary>维护窗口（期间暂停检测）</summary>
                <div className="monitor-form-row">
                  <Field label="开始时间">
                    <input
                      name="maintenanceStart"
                      type="datetime-local"
                      value={start}
                      onChange={(event) => setStart(event.target.value)}
                    />
                  </Field>
                  <Field label="结束时间">
                    <input
                      name="maintenanceEnd"
                      type="datetime-local"
                      value={end}
                      onChange={(event) => setEnd(event.target.value)}
                    />
                  </Field>
                </div>
              </details>
              {operate && (
                <details className="monitor-extra" open={!!draft.webhook}>
                  <summary>Webhook 通知</summary>
                  <label className="monitor-enabled">
                    <input
                      role="switch"
                      className="liquid-toggle"
                      type="checkbox"
                      checked={!!draft.webhook}
                      onChange={(event) =>
                        setDraft({ ...draft, webhook: event.target.checked ? { url: '', down: true, up: true } : null })
                      }
                    />
                    启用通知
                  </label>
                  {draft.webhook && (
                    <>
                      <Field label="Webhook 地址">
                        <TextInput
                          required
                          type="url"
                          value={draft.webhook.url}
                          onChange={(event) =>
                            setDraft({ ...draft, webhook: { ...draft.webhook!, url: event.target.value } })
                          }
                          placeholder="https://example.com/webhook"
                        />
                      </Field>
                      <div className="monitor-event-choices">
                        {(
                          [
                            { key: 'down', label: '确认故障时发送' },
                            { key: 'up', label: '恢复时发送' },
                            { key: 'certificate', label: 'HTTPS 证书剩余 30 / 7 天时提醒' },
                          ] as const
                        ).map((item) => (
                          <label key={item.key}>
                            <input
                              className="form-check"
                              type="checkbox"
                              checked={draft.webhook![item.key]}
                              onChange={(event) =>
                                setDraft({ ...draft, webhook: { ...draft.webhook!, [item.key]: event.target.checked } })
                              }
                            />
                            {item.label}
                          </label>
                        ))}
                      </div>
                      <p className="monitor-form-hint">从监控主机发送 JSON POST。暂时性失败最多再试两次。</p>
                    </>
                  )}
                </details>
              )}
              <label className="monitor-enabled">
                <input
                  role="switch"
                  className="liquid-toggle"
                  type="checkbox"
                  checked={draft.enabled}
                  disabled={!operate || (!!restrictedSource && !draft.enabled)}
                  onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })}
                />
                保存后启用定时检测
              </label>
              <p className="monitor-form-hint">
                {draft.name || '未命名监控'} ·{' '}
                {draft.source
                  ? editName || '关联来源待核对'
                  : draft.type === 'tcp'
                    ? draft.host + ':' + draft.port
                    : notificationHost(draft.url)}{' '}
                · 由主机每 {draft.interval} 秒检测。
                {acceptsContent
                  ? '预期 HTTP ' + draft.status + (draft.contentRule ? ' 并核对内容' : '')
                  : '按目标连接状态判断'}
                。连续失败 {draft.failures} 次判定故障。
                {start && end ? '维护 ' + start + ' 至 ' + end : '未设置维护期'} ·{' '}
                {draft.webhook ? '通知 ' + notificationHost(draft.webhook.url) : '不发送通知'}。暂停和维护期间不产生样本。
              </p>
            </ModalForm>
          </Modal>
        )}
      </MotionPresence>
      <MotionPresence kind="dialog" present={!!remove}>
        {remove && (
          <Modal
            title="删除监控"
            close={() => {
              setRemove(null);
              setError('');
            }}
            busy={busy}
          >
            {error && (
              <p className="pc-error" role="alert">
                {error}
              </p>
            )}
            <h3 className="monitor-remove-name">{remove.name}</h3>
            <ul>
              <li>该目标的全部检测历史</li>
              <li>该目标的全部故障记录</li>
            </ul>
            <p>删除后无法撤销。</p>
            <div className="pc-form-footer monitor-confirm">
              <button
                className="secondary-button"
                onClick={() => {
                  setRemove(null);
                  setError('');
                }}
              >
                取消
              </button>
              <button
                className="run-button monitor-danger"
                disabled={busy}
                onClick={() =>
                  void action('remove', { id: remove.id, revision }, () => {
                    const index = visible.findIndex((item) => item.id === remove.id);
                    setRemove(null);
                    reveal(visible[index + 1] ?? visible[index - 1]);
                  })
                }
              >
                确认删除
              </button>
            </div>
          </Modal>
        )}
      </MotionPresence>
    </section>
  );
}
