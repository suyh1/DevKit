import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { ReportCard } from '../analysis/ReportControls';
import type { IntervalReport, Interval } from '../analysis/diagnostics';
import ResultPager from '../ResultPager';
import { useDocuments } from './document-context';
import { axisSize, elapsed, intervalText, locatePage, readableTime, segments } from './interval-scale';
import './intervals.css';

const labels = { a: 'A 组', b: 'B 组', overlap: '交集', gaps: '空档', union: '并集' } as const;
type Lane = keyof typeof labels;
type Selected = { lane: Lane; span: Interval };
export default function IntervalChart({
  data,
  locate,
}: {
  data: IntervalReport;
  locate: (role: 'input' | 'target', line: number) => void;
}) {
  const { download, copy } = useDocuments();
  const { times } = data;
  const [chosen, pick] = useState<Selected>();
  const [page, go] = useState(0);
  const [all, expand] = useState(false);
  useEffect(() => {
    pick(undefined);
    go(0);
    expand(false);
  }, [data]);
  const total = Math.ceil((times.length - 1) / axisSize);
  const at = Math.min(page, Math.max(total - 1, 0)) * axisSize;
  const first = times[at],
    last = times[Math.min(at + axisSize, times.length - 1)];
  const lanes: Lane[] = ['a', 'b', 'overlap'];
  if (data.gaps.length) lanes.push('gaps');
  if (!times.length)
    return (
      <ReportCard className="rp-output output-card" title="尚无区间">
        <p>在 A 组或 B 组填入一行起止时刻。</p>
      </ReportCard>
    );
  const date = readableTime(first, true).split(' ')[0];
  const day = readableTime(last, true).split(' ')[0];
  function select(lane: Lane, span: Interval) {
    pick({ lane, span });
    go(locatePage(times, span[0]));
  }
  const related = chosen
    ? data.sources.map((group) => group.filter((r) => r.start < chosen.span[1] && r.end > chosen.span[0]))
    : [];
  const sums = ['overlap', 'gaps', 'union'] as const;
  return (
    <ReportCard
      title="区间时轴 · 左闭右开"
      subtitle="包含起点，不含终点"
      className="iv-card rp-output output-card"
      actions={
        <>
          <ResultPager
            pages={total}
            page={Math.floor(at / axisSize)}
            onPage={(i) => {
              go(i);
              pick(undefined);
            }}
            label="时间轴分页"
            jumpLabel="时间轴页码"
          />
          <button className="text-button" onClick={() => void download()}>
            <Download size={14} />
            导出明细
          </button>
        </>
      }
    >
      <div className="iv-window" tabIndex={0} role="group" aria-label="共用 UTC 时间轴">
        <div className="iv-axis">
          <div className="iv-row iv-ticks">
            <span>UTC</span>
            <div>
              <span>{readableTime(first)}</span>
              <span>{readableTime(first + (last - first) / 2)}</span>
              <span>{readableTime(last)}</span>
            </div>
            <span>时长</span>
          </div>
          {lanes.map((lane) => {
            const spans = segments(data[lane], first, last);
            return (
              <div key={lane} className="iv-row" data-lane={lane}>
                <strong>{labels[lane]}</strong>
                <div className="iv-track">
                  {spans.map(({ index, span, left, width }) => {
                    const title = intervalText(span, first);
                    return (
                      <button
                        type="button"
                        key={index}
                        aria-label={labels[lane] + ' ' + title}
                        aria-pressed={chosen?.span === span}
                        title={title + ' · ' + elapsed(span[1] - span[0])}
                        style={{ left: left + '%', width: width + '%' }}
                        onClick={() => select(lane, span)}
                      >
                        <span>{title}</span>
                      </button>
                    );
                  })}
                  {!spans.length && (
                    <span>
                      无{labels[lane]}
                      {lane === 'a' || lane === 'b' ? '区间' : ''}
                    </span>
                  )}
                </div>
                <span>
                  {spans.length
                    ? elapsed(
                        spans.reduce((sum, s) => sum + Math.min(last, s.span[1]) - Math.max(first, s.span[0]), 0),
                      )
                    : '—'}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      {date !== day && (
        <p>
          {date} 至 {day} · UTC
        </p>
      )}
      <div className="iv-results">
        {sums.map((lane) => {
          const items = data[lane].filter((span) => span[1] > first && span[0] < last);
          return (
            <section key={lane} data-summary={lane}>
              <strong>{labels[lane]}</strong>
              {!items.length && (
                <span>
                  {total > 1 ? '本页' : ''}无{labels[lane]}
                </span>
              )}
              {(all ? items : items.slice(0, 4)).map((span) => (
                <button
                  key={span[0]}
                  type="button"
                  aria-pressed={span === chosen?.span}
                  onClick={() => select(lane, span)}
                >
                  {intervalText(span, first)} <small>{elapsed(span[1] - span[0])}</small>
                </button>
              ))}
              {items.length > 4 && (
                <button className="text-button" aria-expanded={all} onClick={() => expand(!all)}>
                  {all ? '收起' : '另 ' + (items.length - 4) + ' 段'}
                </button>
              )}
            </section>
          );
        })}
      </div>
      {chosen && (
        <div className="rp-line iv-detail">
          <strong>{labels[chosen.lane]}</strong>
          <code>
            {readableTime(chosen.span[0], true)} ≤ t &lt; {readableTime(chosen.span[1], true)} UTC
          </code>
          <span>{elapsed(chosen.span[1] - chosen.span[0])}</span>
          {related.map(
            (group, i) =>
              group.length > 0 && (
                <button
                  key={i}
                  className="text-button"
                  onClick={() => locate(i ? 'target' : 'input', group[0].line)}
                >
                  {i ? 'B' : 'A'} 组第 {group[0].line} 行{group.length > 1 ? ' 等 ' + group.length + ' 条' : ''}
                </button>
              ),
          )}
          <button
            className="text-button rp-end"
            onClick={() => void copy(chosen.span.map((ms) => new Date(ms).toISOString()).join(' / '))}
          >
            复制起止
          </button>
          <button className="text-button" onClick={() => pick(undefined)}>
            收起明细
          </button>
        </div>
      )}
    </ReportCard>
  );
}
