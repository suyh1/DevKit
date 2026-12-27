import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Copy } from 'lucide-react';
import { TextInput } from '../TextControl';
import { ReportCard, usePages } from './ReportControls';
import { phases, requests, timeSpan, duration, type RequestRow } from './har-timing';
import './har.css';

function Scale({ total }: { total: number }) {
  return (
    <div className="har-scale" aria-hidden="true">
      {[0, 0.25, 0.5, 0.75, 1].map((p) => (
        <span key={p} style={{ left: p * 100 + '%' }}>
          {Number((total * p).toFixed(2))}
          {p === 1 ? ' ms' : ''}
        </span>
      ))}
    </div>
  );
}
function PhaseStrip({ current, copy }: { current: RequestRow; copy: (text: string) => void }) {
  const [all, showAll] = useState(false);
  const sum = current.segments.reduce<number>((n, x) => n + (x ?? 0), 0);
  const extent = Math.max(sum, current.time ?? 0);
  const hidden = current.segments.some((x) => !x);
  return (
    <section className="har-phases" aria-label="请求阶段" data-request={current.id}>
      <div className="rp-line">
        <strong>
          {current.method} {current.url}
        </strong>
        {current.status && <span className="har-status">{current.status}</span>}
        <strong className="har-duration rp-end">{duration(current.time)}</strong>
      </div>
      <div className="rp-line har-meta">
        <span>原序号 {current.id}</span>
        <span>起点 {duration(current.start)}</span>
        <span>{current.bytes == null ? '大小未知' : current.bytes.toLocaleString() + ' 字节'}</span>
      </div>
      {extent > 0 && (
        <>
          <Scale total={extent} />
          <div className="har-stripe">
            {current.segments.map((x, i) =>
              x ? (
                <span key={i} data-stage={i} title={phases[i] + ' · ' + duration(x)} style={{ width: (x / extent) * 100 + '%' }}>
                  {x / extent > 0.28 ? (
                    <span>
                      {phases[i]}　{duration(x)}
                    </span>
                  ) : x / extent >= 0.09 ? (
                    <span>{duration(x)}</span>
                  ) : null}
                </span>
              ) : null,
            )}
          </div>
        </>
      )}
      <div className="rp-line har-legend">
        {current.segments.map((x, i) =>
          !!x || all ? (
            <span className="har-key" key={i}>
              <i data-stage={i} />
              {phases[i]} <b>{duration(x)}</b>
            </span>
          ) : null,
        )}
        {hidden && (
          <button type="button" className="text-button" aria-expanded={all} onClick={() => showAll(!all)}>
            {all ? '收起零值和未知阶段' : '零值和未知阶段'}
          </button>
        )}
        <button type="button" className="text-button rp-end" onClick={() => copy(current.url)}>
          <Copy size={13} />
          复制地址
        </button>
      </div>
      {sum > 0 && current.time != null && Math.abs(current.time - sum) > 0.001 && (
        <p>
          已记录的阶段合计 {duration(sum)}，HAR 总耗时为 {duration(current.time)}。
        </p>
      )}
      {!sum && <p>没有记录正值的分段耗时。</p>}
    </section>
  );
}

type Selection = { id: string; open: boolean };
export default function HarChart({
  text,
  copy,
  actions,
  active,
  setActive,
  bySize = false,
}: {
  text: string;
  copy: (value: string) => void;
  actions?: ReactNode;
  active?: Selection;
  setActive: (s: Selection) => void;
  bySize?: boolean;
}) {
  const rows = useMemo(() => requests(text), [text]);
  const { slowest, end } = useMemo(() => timeSpan(rows), [rows]);
  const [query, filter] = useState('');
  const filtered = useMemo(
    () =>
      rows.filter((row) => (row.url + ' ' + row.method + ' ' + row.status).toLowerCase().includes(query.trim().toLowerCase())),
    [rows, query],
  );
  const pages = usePages(filtered, 50, query, '请求');
  const index = pages.visible.findIndex((row) => row.id === active?.id);
  const selected = pages.visible[index < 0 ? 0 : index];
  const list = useRef<HTMLDivElement>(null);
  const expanded = !!selected && active?.open && index >= 0;
  const single = rows.length === 1;
  useEffect(() => {
    if (!active) return;
    const position = filtered.findIndex((row) => row.id === active.id);
    if (position >= 0) pages.change(Math.floor(position / 50));
  }, [text]);
  useEffect(() => {
    const box = list.current;
    const row = box?.querySelector<HTMLElement>('[aria-current=true]');
    if (box && row && (row.offsetTop < box.scrollTop || row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight))
      box.scrollTop = Math.max(0, row.offsetTop - box.clientHeight / 2);
  }, [active?.id, pages.page, text]);
  function move(i: number, focus = false) {
    const row = pages.visible[i];
    if (!row) return;
    setActive({ id: row.id, open: true });
    if (focus) list.current?.querySelectorAll('button')[i]?.focus({ preventScroll: true });
  }
  return (
    <ReportCard
      title={single ? '请求耗时' : '请求瀑布'}
      className="rp-output har-chart"
      subtitle={rows.length + ' 条请求'}
      actions={
        <>
          {rows.length > 8 && (
            <TextInput
              type="search"
              value={query}
              placeholder="地址、方法或状态"
              aria-label="查找请求"
              onChange={(e) => filter(e.target.value)}
            />
          )}
          {actions}
        </>
      }
      footer={
        !single &&
        rows.length > 0 && (
          <>
            <span>{end > 0 ? '0–' + duration(end) : '缺少完整起止时间'}</span>
            {slowest && (
              <span>
                最慢 {slowest.method} {slowest.address} · {duration(slowest.time)}
              </span>
            )}
            {query && <span>{filtered.length} 条匹配</span>}
            {pages.pager}
          </>
        )
      }
    >
      {!rows.length ? (
        <p className="har-empty">没有请求记录。</p>
      ) : single ? (
        <PhaseStrip current={rows[0]} copy={copy} />
      ) : (
        <>
          <div className="har-header har-grid">
            <span>请求</span>
            <span>状态</span>
            <Scale total={end} />
            <span className="har-offset">起点</span>
            <span className="har-total">总耗时</span>
            {bySize && <span>字节</span>}
          </div>
          <div className="har-list" ref={list} role="group" aria-label="请求列表">
            {pages.visible.map((row, i) => {
              const known = row.start != null && row.time != null && end > 0;
              const width = known ? (row.time! / end) * 100 : 0;
              return (
                <button
                  type="button"
                  key={row.id}
                  className="har-grid"
                  data-id={row.id}
                  data-start={row.start}
                  aria-current={selected === row}
                  aria-expanded={selected === row && !!expanded}
                  title={row.url}
                  aria-label={
                    '原序号 ' +
                    row.id +
                    ' · ' +
                    row.method +
                    ' ' +
                    row.address +
                    ' · 起点 ' +
                    duration(row.start) +
                    ' · 用时 ' +
                    duration(row.time)
                  }
                  onClick={() => setActive({ id: row.id, open: !(selected === row && expanded) })}
                  onKeyDown={(e) => {
                    const to =
                      e.key === 'ArrowDown'
                        ? i + 1
                        : e.key === 'ArrowUp'
                          ? i - 1
                          : e.key === 'Home'
                            ? 0
                            : e.key === 'End'
                              ? pages.visible.length - 1
                              : null;
                    if (to !== null) {
                      e.preventDefault();
                      move(to, true);
                    }
                  }}
                >
                  <code>
                    {row.method} {row.address}
                  </code>
                  <span className="har-status">{row.status || '—'}</span>
                  <span className="har-track">
                    {known ? (
                      <>
                        <span className="har-bar" style={{ left: (row.start! / end) * 100 + '%', width: width + '%' }}>
                          {width > 14 ? duration(row.time) : ''}
                        </span>
                        {width <= 14 && (
                          <span
                            className="har-time"
                            style={
                              row.start! / end > 0.5
                                ? { right: 100 - (row.start! / end) * 100 + '%' }
                                : { left: (row.start! / end) * 100 + width + '%' }
                            }
                          >
                            {duration(row.time)}
                          </span>
                        )}
                      </>
                    ) : (
                      <small>起点 {duration(row.start)}</small>
                    )}
                  </span>
                  <span className="har-offset">{duration(row.start)}</span>
                  <span className="har-total">{duration(row.time)}</span>
                  {bySize && <span>{row.bytes?.toLocaleString() ?? '—'}</span>}
                </button>
              );
            })}
            {!filtered.length && <p className="har-empty">没有匹配的请求。</p>}
          </div>
          {selected && (
            <div className="rp-line har-cursor">
              <span>
                原序号 {selected.id} · 起点 {duration(selected.start)}
              </span>
              <input
                type="range"
                aria-label="当前页请求游标"
                min={0}
                max={pages.visible.length - 1}
                value={Math.max(0, index)}
                aria-valuetext={selected.address + ' · ' + duration(selected.time)}
                onChange={(e) => move(+e.target.value)}
              />
              <button
                type="button"
                className="text-button"
                aria-expanded={!!expanded}
                onClick={() => setActive({ id: selected.id, open: !expanded })}
              >
                {expanded ? '收起阶段' : '查看阶段'}
              </button>
            </div>
          )}
          {expanded && <PhaseStrip current={selected} copy={copy} />}
        </>
      )}
    </ReportCard>
  );
}
