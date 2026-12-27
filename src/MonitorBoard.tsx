import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertCircle, Box, ChevronRight, CircleCheck, Clock, Globe2, Network, Server } from 'lucide-react';
import { Availability, Latency, Sparkline } from './MonitorCharts';
import {
  elapsedSince,
  monitorAddress,
  monitorCause,
  monitorSamples,
  monitorTimeline,
  outageStart,
  shortTime,
  time,
  type MonitorEvent,
} from './monitor-presentation';
import { RelatedLink } from './related-workspaces';
import type { Monitor } from './monitor-api';
import ResultPager from './ResultPager';
import { usePageSlice } from './usePageSlice';

export function MonitorOverview({
  counts,
  visible,
  current,
  minutes,
  events,
  inspect,
  selectedAt,
  select,
}: {
  counts: Map<string, number>;
  visible: Monitor[];
  current?: Monitor;
  minutes: number;
  events: () => void;
  inspect: (item: Monitor, at?: string) => void;
  selectedAt?: string;
  select: (at?: string) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const recent = visible
    .filter((m) => m.state === 'down' && !!outageStart(m))
    .sort((a, b) => Date.parse(outageStart(b)!) - Date.parse(outageStart(a)!));
  return (
    <div className="monitor-summary">
      <Availability up={counts.get('up') || 0} down={counts.get('down') || 0} total={counts.get('all') || 0} />
      <section className="monitor-summary-card monitor-latency">
        <header>
          <strong title={current?.name}>{current ? `${current.name} · 响应耗时（ms）` : '响应耗时（ms）'}</strong>
          {current && (
            <span data-state={current.state} title={current.detail}>
              {current.state === 'down' && <AlertCircle size={14} />}
              {monitorCause(current)}
            </span>
          )}
        </header>
        {current ? (
          <Latency samples={monitorSamples(current.samples, minutes)} selectedAt={selectedAt} select={select} trend />
        ) : (
          <p className="monitor-empty-samples">当前筛选没有匹配目标。</p>
        )}
      </section>
      <section className="monitor-summary-card monitor-feed" data-empty={!recent.length}>
        <header>
          <strong>故障动态</strong>
          {!recent.length && <small>暂无故障事件</small>}
          <button type="button" className="text-button" onClick={events}>
            全部事件
          </button>
          {!!recent.length && (
            <button
              className="icon-button monitor-fold"
              aria-expanded={expanded}
              aria-label={expanded ? '收起故障动态' : '展开故障动态'}
              onClick={() => setExpanded(!expanded)}
            >
              <ChevronRight size={16} />
            </button>
          )}
        </header>
        <div data-expanded={expanded}>
          {recent.slice(0, 3).map((item) => (
            <button key={item.id} type="button" onClick={() => inspect(item, outageStart(item))}>
              <time title={time(outageStart(item))}>{shortTime(outageStart(item))}</time>
              <strong title={item.name}>{item.name}</strong>
              <span title={item.detail}>{monitorCause(item)}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

export function MonitorRow({
  item,
  isCurrent,
  now,
  minutes,
  focus,
  open,
  actions,
}: {
  item: Monitor;
  isCurrent: boolean;
  now: string;
  minutes: number;
  focus: () => void;
  open: (button: HTMLButtonElement) => void;
  actions: ReactNode;
}) {
  const from = outageStart(item) || (item.state === 'maintenance' ? item.maintenance?.start : undefined);
  const Icon = item.source?.type === 'jar' ? Box : item.type === 'tcp' ? Network : item.source?.type === 'lan' ? Server : Globe2;
  return (
    <article data-monitor={item.id} className={`monitor-card ${isCurrent ? 'selected' : ''}`}>
      <button className="monitor-card-select" aria-pressed={isCurrent} onClick={(e) => open(e.currentTarget)}>
        <span className="monitor-identity-cell">
          <span className="monitor-symbol">
            <Icon size={20} />
          </span>
          <span>
            <strong title={item.name}>{item.name}</strong>
            <small title={monitorAddress(item)}>{monitorAddress(item, true)}</small>
          </span>
        </span>
        <span className={`monitor-status ${item.state}`} title={item.detail}>
          {item.state === 'up' ? (
            <CircleCheck size={14} />
          ) : item.state === 'down' ? (
            <AlertCircle size={14} />
          ) : (
            <Clock size={14} />
          )}
          <span>{monitorCause(item)}</span>
        </span>
        <span className="monitor-duration" title={from ? time(from) : undefined}>
          {elapsedSince(from, now)}
        </span>
      </button>
      <button className="monitor-row-plot" aria-label={`查看 ${item.name} 的耗时趋势`} aria-pressed={isCurrent} onClick={focus}>
        <Sparkline samples={monitorSamples(item.samples, minutes)} down={item.state === 'down'} />
      </button>
      <time className="monitor-checked" title={time(item.checkedAt)}>
        {item.checking ? '检测中…' : shortTime(item.checkedAt, true)}
      </time>
      <div className="monitor-row-actions">
        <button
          type="button"
          className="text-button monitor-open"
          aria-label={`${item.name} 详情`}
          onClick={(e) => open(e.currentTarget)}
        >
          详情
          <ChevronRight size={14} />
        </button>
        {actions}
      </div>
    </article>
  );
}

export function MonitorEvents({
  targets,
  selectedAt,
  inspect,
  all = false,
}: {
  targets: Monitor[];
  selectedAt?: string;
  inspect: (event: MonitorEvent) => void;
  all?: boolean;
}) {
  const events = useMemo(() => targets.flatMap(monitorTimeline).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)), [targets]);
  const source = targets.map((t) => t.id).join('/');
  const pages = usePageSlice(events, source, 30);
  const match = selectedAt && events.find((item) => Date.parse(item.at) <= Date.parse(selectedAt));
  const pageIndex = match ? Math.floor(events.indexOf(match) / 30) : -1;
  useEffect(() => {
    if (pageIndex >= 0) pages.onPage(pageIndex);
  }, [pageIndex, selectedAt]);
  if (!events.length) return <p className="monitor-no-events">暂无故障、恢复或维护记录。</p>;
  return (
    <section className="monitor-events">
      <header>
        <h3>事件时间线 · {events.length} 条</h3>
        <ResultPager label="监控事件分页" page={pages.page} pages={pages.pages} onPage={pages.onPage} jumpLabel="跳转到事件页" />
      </header>
      {(['down', 'maintenance', 'up', 'paused'] as const).map((state) => {
        const section = pages.items.filter((item) => item.state === state);
        if (!section.length) return null;
        return (
          <section key={state}>
            <h4>{{ down: '故障', maintenance: '维护', up: '恢复', paused: '已结束' }[state]}</h4>
            <ol className="monitor-incidents">
              {section.map((item) => (
                <li key={item.key} data-state={state} data-current={match === item}>
                  <button className="monitor-event" type="button" onClick={() => inspect(item)}>
                    <span>{all ? item.name : item.label}</span>
                    <time dateTime={item.at}>{time(item.at)}</time>
                    <small>
                      {all ? '查看目标' : '定位趋势'}
                      <ChevronRight size={13} />
                    </small>
                  </button>
                  {item.logJar && (
                    <RelatedLink page="logs" id={'incident:' + Date.parse(item.at) + ':' + item.logJar}>
                      查看故障前后 5 分钟日志
                    </RelatedLink>
                  )}
                  {item.detail &&
                    (item.detail.length > 100 ? (
                      <details>
                        <summary>查看完整事件</summary>
                        <p>{item.detail}</p>
                      </details>
                    ) : (
                      <p>{item.detail}</p>
                    ))}
                </li>
              ))}
            </ol>
          </section>
        );
      })}
    </section>
  );
}
