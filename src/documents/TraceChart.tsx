import { useMemo, useRef, useState } from 'react';
import type { TraceNode, TraceReport } from '../analysis/creative-tools';
import { usePages } from '../analysis/ReportControls';
import { inverted, failing, traceSegment, traceTicks, serviceGroups } from './trace-layout';
import { ArrowRight, Copy, ArrowUp, FileText } from 'lucide-react';
import './trace-chart.css';

function ServiceSource({ nodes, open }: { nodes: TraceNode[]; open: (row: TraceNode) => void }) {
  const pages = usePages(nodes, 24, undefined, '来源');
  return (
    <div className="tr-lines">
      {pages.visible.map((row) => (
        <button key={row.line} type="button" className="text-button" onClick={() => open(row)}>
          <span>第 {row.line} 行</span>
          <span title={row.op}>{row.op}</span>
        </button>
      ))}
      {pages.pager}
    </div>
  );
}

function Segment({
  node,
  windowMs,
  index,
  chosen,
  pick,
  move,
}: {
  node: TraceNode;
  windowMs: number;
  index: number;
  chosen: boolean;
  pick: () => void;
  move: (delta: number) => void;
}) {
  const { start, width, position } = traceSegment(node, windowMs);
  const status = !node.parentId ? 'root' : failing(node) ? 'bad' : 'child';
  return (
    <button
      className="tr-row tr-line"
      type="button"
      data-status={status}
      data-node={node.line}
      aria-label={
        node.service +
        ' · ' +
        node.op +
        ' · ' +
        node.status +
        ' · ' +
        node.durationMs +
        ' ms · 第 ' +
        node.line +
        ' 行' +
        (node.attempt > 1 ? ' · 重试 ' + (node.attempt - 1) : '')
      }
      title={node.service + ' · ' + node.op + ' · +' + node.offset + ' ms'}
      aria-pressed={chosen}
      onClick={pick}
      onKeyDown={(e) => {
        const n =
          e.key === 'ArrowUp'
            ? -1
            : e.key === 'ArrowDown'
              ? 1
              : e.key === 'Home'
                ? -index
                : e.key === 'End'
                  ? Infinity
                  : 0;
        if (n) {
          e.preventDefault();
          move(n);
        }
      }}
    >
      <span className="tr-service">
        <strong>{node.service}</strong>
        {node.attempt > 1 && <b>重试 {node.attempt - 1}</b>}
      </span>
      <span className="tr-track">
        <span className="tr-bar" data-text={position} style={{ marginLeft: start + '%', width: width + '%' }}>
          <span>{node.durationMs} ms</span>
        </span>
      </span>
      <span className="tr-status" data-alert={failing(node)}>{node.status}</span>
    </button>
  );
}
export default function TraceChart({
  trace,
  source,
  edit,
  copy,
}: {
  trace: TraceReport;
  source: string[];
  edit: (line?: number) => void;
  copy: (text: string) => void;
}) {
  const [query, filter] = useState('');
  const [line, pick] = useState<number>();
  const [expanded, show] = useState(false);
  const holder = useRef<HTMLDivElement>(null);
  const origins = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => serviceGroups(trace), [trace]);
  const spans = useMemo(() => groups.flatMap((group) => group.nodes), [groups]);
  const errors = spans.filter(failing);
  const inversions = spans.filter(inverted);
  const repeats = spans.filter((row) => row.attempt > 1);
  const rows = query === 'error' ? errors : query === 'skew' ? inversions : query === 'retry' ? repeats : spans;
  const pages = usePages(rows, 40, undefined, '节点');
  const current =
    pages.visible.find((row) => row.line === line) ??
    pages.visible.find(inverted) ??
    pages.visible.find(failing) ??
    pages.visible[0];
  const related = useMemo(
    () => (current ? spans.filter((row) => row.service === current.service && row.op === current.op) : []),
    [current, spans],
  );
  function select(row: TraceNode) {
    const list = holder.current;
    pick(row.line);
    show(false);
    requestAnimationFrame(() => {
      if (!list) return;
      const item = list.querySelector<HTMLButtonElement>('[data-node="' + row.line + '"]');
      item?.focus({ preventScroll: true });
      if (item) {
        const area = list.getBoundingClientRect(),
          box = item.getBoundingClientRect();
        if (box.bottom > area.bottom) list.scrollTop += box.bottom - area.bottom;
        if (box.top < area.top + 34) list.scrollTop += box.top - area.top - 34;
      }
    });
  }
  function move(index: number) {
    const at = Math.max(0, Math.min(rows.length - 1, index));
    pages.change(Math.floor(at / 40));
    select(rows[at]);
  }
  function locate(node: TraceNode) {
    filter('');
    pages.change(Math.max(0, Math.floor(spans.indexOf(node) / 40)));
    pick(node.line);
    show(true);
    requestAnimationFrame(() => {
      const active = origins.current?.querySelector<HTMLElement>('[data-source="' + node.line + '"]');
      active?.focus({ preventScroll: true });
      active?.scrollIntoView({ block: 'nearest' });
    });
  }
  function back() {
    const chosen = holder.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]');
    show(false);
    chosen?.focus({ preventScroll: true });
    holder.current?.scrollIntoView({ block: 'nearest' });
  }
  function reveal() {
    if (expanded) {
      back();
      return;
    }
    show(true);
    requestAnimationFrame(() => {
      const first = origins.current?.querySelector<HTMLElement>('[data-source="' + current?.line + '"]');
      first?.focus({ preventScroll: true });
      first?.scrollIntoView({ block: 'nearest' });
    });
  }
  return (
    <section className="tr-layout output-card" tabIndex={-1}>
      <section className="report-card tr-sources">
        <header className="rp-line">
          <FileText size={15} />
          <h2>服务来源</h2>
        </header>
        <div>
          {groups.map((group) => (
            <details key={group.service}>
              <summary>
                <strong>{group.service}</strong> · {group.nodes.length} 条
              </summary>
              <ServiceSource nodes={group.nodes} open={locate} />
            </details>
          ))}
        </div>
        <footer>
          <button type="button" className="text-button" onClick={() => edit(current?.line)}>
            编辑原始日志
          </button>
        </footer>
      </section>
      <section className="report-card tr-chart">
        <header className="rp-line">
          <h2>服务调用时间轴</h2>
          <span>共 {trace.nodes.length} 个节点</span>
          {!!(errors.length || inversions.length || repeats.length) && (
            <select
              className="rp-end"
              aria-label="筛选节点"
              value={query}
              onChange={(e) => {
                filter(e.target.value);
                pages.change(0);
                show(false);
                pick(undefined);
              }}
            >
              <option value="">全部节点</option>
              {!!errors.length && <option value="error">异常 {errors.length}</option>}
              {!!inversions.length && <option value="skew">时钟倒挂 {inversions.length}</option>}
              {!!repeats.length && <option value="retry">重试 {repeats.length}</option>}
            </select>
          )}
        </header>
        <div className="tr-window" ref={holder} role="region" tabIndex={0} aria-label="调用时间轴">
          <div className="tr-timeline">
            <div className="tr-line tr-axis">
              <span>服务</span>
              <div>
                {traceTicks(trace.totalWindow).map((text, index) => (
                  <span key={index}>{text}</span>
                ))}
              </div>
              <span>状态码</span>
            </div>
            {pages.visible.map((node, i) => (
              <Segment
                key={node.line}
                node={node}
                index={pages.start + i}
                chosen={node === current}
                windowMs={trace.totalWindow}
                pick={() => select(node)}
                move={(n) => move(pages.start + i + n)}
              />
            ))}
          </div>
        </div>
        {pages.pager}
        {current && (
          <div className="tr-details">
            <div className="rp-line">
              <strong>
                {current.service} · {current.op}
              </strong>
              <span>
                +{current.offset} ms · {current.durationMs} ms · 第 {current.line} 行
              </span>
              <button type="button" className="text-button rp-end" aria-expanded={expanded} onClick={reveal}>
                {expanded ? '收起原始日志' : '查看原始日志'}
                <ArrowRight size={14} />
              </button>
            </div>
            {current.flags.length > 0 && (
              <div className="rp-line tr-flags">
                {current.flags.map((note) => (
                  <span key={note}>{note}</span>
                ))}
              </div>
            )}
            {expanded && (
              <div
                className="tr-original"
                ref={origins}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    back();
                  }
                }}
              >
                {related.map((node) => (
                  <section key={node.line} tabIndex={-1} data-source={node.line}>
                    <div className="rp-line">
                      <strong>
                        {node.service} · 第 {node.line} 行{node.attempt > 1 ? ' · 重试 ' + (node.attempt - 1) : ''}
                      </strong>
                      <button
                        className="text-button rp-end"
                        type="button"
                        onClick={() => copy(source[node.line - 1])}
                      >
                        <Copy size={14} />
                        复制第 {node.line} 行
                      </button>
                      <button className="text-button" type="button" onClick={() => edit(node.line)}>
                        定位第 {node.line} 行
                      </button>
                    </div>
                    <code>{source[node.line - 1]}</code>
                  </section>
                ))}
                <button type="button" className="text-button" onClick={back}>
                  <ArrowUp size={14} />
                  返回时间轴
                </button>
              </div>
            )}
          </div>
        )}
        <footer className="rp-line">
          <span>相对时间 · 共 {trace.totalWindow} ms</span>
          <button
            type="button"
            className="text-button rp-end"
            onClick={() =>
              copy(
                rows
                  .map((row) =>
                    [
                      row.service,
                      row.op,
                      '+' + row.offset + ' ms',
                      row.durationMs + ' ms',
                      row.status,
                      ...row.flags,
                    ].join(' · '),
                  )
                  .join('\n'),
              )
            }
          >
            复制时间轴
          </button>
        </footer>
      </section>
    </section>
  );
}
