import { useMemo, useState } from 'react';
import { ArrowDown, Timer, ListFilter } from 'lucide-react';
import SegmentedControl from '../SegmentedControl';
import { TextInput } from '../TextControl';
import { usePages } from '../analysis/ReportControls';
import {
  errorRate,
  formatLatency,
  logError,
  logTitle,
  type LogDetails,
  type LogEntry,
} from '../analysis/log-details';

export function LogSummary({
  trace,
  current,
  select,
  locate,
  source,
}: {
  trace: LogDetails;
  current?: number;
  select: (n: number) => void;
  locate: (n: number) => void;
  source: string[];
}) {
  const { rows, errors, unknown, count, slowest } = trace;
  const [order, sort] = useState('slow');
  const [view, show] = useState(!count && unknown ? 'unknown' : 'errors');
  const [query, search] = useState('');
  const named = useMemo(() => new Map(rows.map((row) => [row.line, row])), [rows]);
  const list = useMemo(() => {
    const entries = rows.filter((row) => row.latencyMs !== null);
    return order === 'slow' ? entries.sort((a, b) => b.latencyMs! - a.latencyMs!) : entries;
  }, [order, rows]);
  const bars = usePages(list, 8, order, '耗时');
  const filter = view === 'unknown' && unknown ? 'unknown' : view === 'errors' && errors ? 'errors' : 'all';
  const lines = useMemo(() => {
    const indexes =
      filter === 'unknown'
        ? trace.rejected
        : rows.filter((row) => filter === 'all' || logError(row)).map((row) => row.line);
    const text = query.trim().toLocaleLowerCase();
    return text ? indexes.filter((n) => source[n - 1].toLocaleLowerCase().includes(text)) : indexes;
  }, [filter, rows, query, trace, source]);
  const pages = usePages(lines, 10, undefined, '日志');
  function pick(n: number) {
    select(n);
    const bar = list.findIndex((row) => row.line === n);
    if (bar >= 0) bars.change(Math.floor(bar / 8));
  }
  function setFilter(key: string) {
    search('');
    show(key);
    pages.change(0);
    const line = key === 'unknown' ? trace.rejected[0] : rows.find((row) => key !== 'errors' || logError(row))?.line;
    if (line) pick(line);
  }
  function selectBar(row: LogEntry) {
    pick(row.line);
    const pos = lines.indexOf(row.line);
    if (pos >= 0) pages.change(Math.floor(pos / 10));
    else {
      show('all');
      search('');
      pages.change(Math.floor(rows.findIndex((item) => item.line === row.line) / 10));
    }
  }
  const options = [{ value: 'all', label: '明细 ' + count }];
  if (errors) options.unshift({ value: 'errors', label: '异常 ' + errors });
  if (unknown) options.push({ value: 'unknown', label: '未识别 ' + unknown });
  const one = count === 1 && !unknown ? rows[0] : undefined;
  if (one)
    return (
      <div className="report-card rp-line log-one">
        <strong>{logTitle(one)}</strong>
        <b data-alert={logError(one)}>{one.status || one.level}</b>
        <strong>{formatLatency(one.latencyMs)}</strong>
        <span>异常 {errors} · 未识别 0</span>
      </div>
    );
  return (
    <div className="log-summary">
      <div className="log-stats">
        <section className="report-card log-ratio">
          <div className="log-ring" style={{ '--ratio': errorRate(trace) } as React.CSSProperties}>
            <div>
              <strong>
                {errors} / {count}
              </strong>
              <span>异常请求</span>
            </div>
          </div>
          <div>
            <strong>错误率 {errorRate(trace)}</strong>
            <span>已识别 {count} 条</span>
            {unknown > 0 && (
              <button
                type="button"
                className="text-button"
                aria-pressed={filter === 'unknown'}
                onClick={() => setFilter('unknown')}
              >
                未识别 {unknown} 条
              </button>
            )}
          </div>
        </section>
        {slowest && (
          <button
            type="button"
            className="report-card log-slowest"
            data-alert={logError(slowest)}
            onClick={() => selectBar(slowest)}
          >
            <Timer size={18} />
            <span>
              最慢请求 · <b>{logTitle(slowest)}</b>
            </span>
            <span>
              {slowest.status || slowest.level} · 第 {slowest.line} 行
            </span>
            <strong>{formatLatency(slowest.latencyMs)}</strong>
          </button>
        )}
      </div>
      <p className="rp-scope">
        当前匹配 {lines.length.toLocaleString()} 条 · 可查 {rows.length + trace.rejected.length} 条 · 原始记录 {(count + unknown).toLocaleString()} 条。
        查找和图表筛选不改变 CSV 报告范围。
      </p>
      <div className="log-panels" data-times={!!list.length}>
        {!!list.length && (
          <section className="report-card log-times">
            <header className="rp-line">
              <h2>请求耗时</h2>
              <select className="rp-end" aria-label="耗时排序" value={order} onChange={(e) => sort(e.target.value)}>
                <option value="slow">按耗时降序</option>
                <option value="line">按原始行号</option>
              </select>
            </header>
            <div className="log-bars">
              {bars.visible.map((row) => (
                <button
                  type="button"
                  key={row.line}
                  aria-pressed={row.line === current}
                  onClick={() => selectBar(row)}
                  title={logTitle(row) + ' · 第 ' + row.line + ' 行'}
                  data-alert={logError(row)}
                >
                  <span>{logTitle(row)}</span>
                  <i aria-hidden="true">
                    <i
                      style={{
                        width:
                          Math.max(
                            0,
                            Math.min(100, (100 * row.latencyMs!) / Math.max(0.001, slowest?.latencyMs || 0)),
                          ) + '%',
                      }}
                    />
                  </i>
                  <span>{formatLatency(row.latencyMs)}</span>
                </button>
              ))}
            </div>
            {bars.pager}
          </section>
        )}
        <section className="report-card log-events">
          <header className="rp-line">
            {options.length > 1 ? (
              <SegmentedControl label="日志筛选" value={filter} options={options} onChange={setFilter} />
            ) : (
              <h2>明细 {count} 条</h2>
            )}
            {(count + unknown > 10 || query) && (
              <label className="log-query rp-end">
                <ListFilter size={15} />
                <TextInput
                  embedded
                  aria-label="查找日志行"
                  type="search"
                  value={query}
                  onChange={(e) => {
                    search(e.target.value);
                    pages.change(0);
                  }}
                  placeholder="查找日志行"
                />
              </label>
            )}
          </header>
          <div className="log-list">
            {pages.visible.map((line) => {
              const row = named.get(line);
              return (
                <button
                  type="button"
                  key={line}
                  aria-pressed={line === current}
                  onClick={() => pick(line)}
                  data-unknown={!row}
                  data-alert={row ? logError(row) : false}
                >
                  <b>{row?.status || row?.level || '未识别'}</b>
                  <span>{row ? logTitle(row) : source[line - 1]}</span>
                  <span>{row ? formatLatency(row.latencyMs) : '第 ' + line + ' 行'}</span>
                </button>
              );
            })}
            {!lines.length && <p role="status">没有匹配的日志。</p>}
          </div>
          {pages.pager}
          {current && (
            <footer className="rp-line">
              <span>当前 · 第 {current} 行</span>
              <button type="button" className="text-button rp-end" onClick={() => locate(current)}>
                <ArrowDown size={14} />
                定位原文
              </button>
            </footer>
          )}
        </section>
      </div>
    </div>
  );
}
