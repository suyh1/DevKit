import { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy } from 'lucide-react';
import { ReportCard } from '../analysis/ReportControls';
import { useDocuments } from './document-context';
import { byMonth, monthGrid, sameTime, scheduleDates, type Occurrence } from './recurrence-model';

const title = (month: string) => month.slice(0, 4) + ' 年 ' + Number(month.slice(-2)) + ' 月';
function utcText(row: Occurrence) {
  return row.key === row.utcDay ? row.utc + ' UTC' : row.utcDay + ' ' + row.utc + ' UTC';
}

export default function ScheduleCalendar({
  dates,
  goBack,
}: {
  dates: ReturnType<typeof scheduleDates>;
  goBack: () => void;
}) {
  const { copy, task } = useDocuments();
  const { zone } = task.options;
  const months = useMemo(() => byMonth(dates), [dates]);
  const [cursor, select] = useState(0);
  const [expanded, expand] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  if (!dates.length)
    return (
      <ReportCard className="output-card rp-output" title="没有匹配的日期">
        <p>可调整规则或起始时间再展开日程。</p>
      </ReportCard>
    );
  const active = dates[cursor] ?? dates[0];
  const page = months.findIndex(([key]) => key === active.month);
  const [key, rows] = months[page];
  const groups = new Map<number, Occurrence[]>();
  for (const row of rows) {
    const hits = groups.get(row.day);
    if (hits) hits.push(row);
    else groups.set(row.day, [row]);
  }
  const selected = groups.get(active.day)!;
  const upcoming = dates.slice(cursor + 1);
  const more = upcoming.slice(3);
  const short = months.length === 1 && dates.length <= 2;
  function point(n: number, focus = true) {
    if (n < 0 || n >= dates.length) return;
    select(n);
    expand(false);
    if (focus)
      requestAnimationFrame(() => {
        const target = area.current?.querySelector<HTMLButtonElement>('[data-picked]');
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'nearest' });
      });
  }
  function move(delta: number) {
    const next = months[page + delta]?.[1];
    if (next) point(next[0].index);
  }
  function copyOne(row: Occurrence, icon = true) {
    return (
      <button
        type="button"
        className={icon ? 'icon-button' : 'text-button'}
        aria-label={'复制第 ' + row.number + ' 次日程'}
        title="复制当地时间与 UTC"
        onClick={() => void copy(row.label + ' · ' + zone + '\n' + row.iso)}
      >
        <Copy size={14} />
        {!icon && '复制'}
      </button>
    );
  }
  function occurrences(list: Occurrence[], compact = false) {
    const grouped = sameTime(list);
    return (
      <div className="rd-dates rp-line">
        {list.map((r) => (
          <div key={r.index} className="rd-stamp">
            {compact ? (
              <span>
                第 {r.number} 次 · {r.day} 日 · {r.weekday}
              </span>
            ) : (
              <button
                type="button"
                className="text-button"
                aria-label={'查看第 ' + r.number + ' 次日程'}
                onClick={() => point(r.index)}
              >
                {r.dayLabel}
              </button>
            )}
            {!grouped && (
              <span>
                {r.clock} · {r.offset} · {utcText(r)}
              </span>
            )}
            {copyOne(r)}
          </div>
        ))}
        {grouped && (
          <span className="rd-time rp-end">
            {zone} <strong>{list[0].clock}</strong>
            {zone !== 'UTC' && ' · ' + utcText(list[0])}
          </span>
        )}
        {!grouped && <span className="rd-time rp-end">{zone}</span>}
      </div>
    );
  }
  if (short)
    return (
      <section className="report-card rd-short output-card" tabIndex={-1} aria-label="日程">
        <strong>{title(key)}</strong>
        {occurrences(rows, true)}
      </section>
    );
  return (
    <div
      ref={area}
      className="rd-result output-card"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'PageUp' || e.key === 'PageDown') {
          e.preventDefault();
          move(e.key === 'PageUp' ? -1 : 1);
        }
      }}
    >
      <ReportCard
        title={title(key)}
        className="rd-calendar"
        actions={
          <>
            <button
              type="button"
              className="icon-button"
              aria-label="上一命中月"
              disabled={!page}
              onClick={() => move(-1)}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="下一命中月"
              disabled={page === months.length - 1}
              onClick={() => move(1)}
            >
              <ChevronRight size={16} />
            </button>
          </>
        }
        footer={
          <>
            <span>
              已选 {active.dayLabel} · {active.weekday}
            </span>
            <button className="text-button" disabled={cursor === 0} onClick={() => point(0)}>
              回到首次
            </button>
            <button className="text-button rp-end" onClick={goBack}>
              返回规则
            </button>
          </>
        }
      >
        <div className="rd-days" aria-label="发生日期">
          {[...'一二三四五六日'].map((name) => (
            <strong key={name}>{name}</strong>
          ))}
          {monthGrid(key).map((day) => {
            const set = groups.get(day);
            return set ? (
              <button
                key={day}
                type="button"
                data-picked={day === active.day || undefined}
                aria-pressed={day === active.day}
                aria-label={set[0].key + ' · ' + set.length + ' 次'}
                onClick={() => point(set[0].index)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                    e.preventDefault();
                    point(cursor + (e.key === 'ArrowLeft' ? -1 : 1));
                  }
                  if (e.key === 'Home' || e.key === 'End') {
                    e.preventDefault();
                    point(e.key === 'Home' ? 0 : dates.length - 1);
                  }
                }}
              >
                {day}
                {set.length > 1 && <sup>×{set.length}</sup>}
              </button>
            ) : (
              <span key={day}>{day > 0 ? day : ''}</span>
            );
          })}
        </div>
      </ReportCard>
      <div className="rd-side">
        <section className="report-card rd-first" aria-label="所选日程">
          <div className="rp-line">
            <div className="rd-badge">
              <span>{Number(key.slice(-2))} 月</span>
              <strong>{active.day}</strong>
            </div>
            <div>
              <span>
                {active.weekday} · {zone}
                {zone !== 'UTC' && ' · ' + active.offset}
              </span>
              <strong className="rd-clock">{active.clock}</strong>
            </div>
            <span className="rp-end">第 {active.number} 次</span>
          </div>
          <div className="rp-line">
            <span>
              {active.utcDay}
              {zone !== 'UTC' && ' · ' + active.utc + ' UTC'}
            </span>
            <div className="rp-end">{copyOne(active, false)}</div>
          </div>
          {selected.length > 1 && (
            <label className="rp-line">
              当日时刻
              <select aria-label="当日时刻" value={cursor} onChange={(e) => point(Number(e.target.value), false)}>
                {selected.map((row) => (
                  <option key={row.index} value={row.index}>
                    {row.clock} · {row.offset} · {utcText(row)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </section>
        <ReportCard title="后续日程" subtitle={'共 ' + dates.length + ' 次'} className="rd-future">
          {upcoming.length ? occurrences(upcoming.slice(0, 3)) : <p>已到最后一次。</p>}
          {more.length > 0 && (
            <>
              <button
                type="button"
                aria-expanded={expanded}
                className="text-button rd-expand"
                onClick={() => expand(!expanded)}
              >
                {expanded ? '收起后续日程' : '其余 ' + more.length + ' 次'}
              </button>
              {expanded && (
                <div className="rd-months">
                  {byMonth(more).map(([m, list]) => (
                    <section key={m}>
                      <h3>{title(m)}</h3>
                      {occurrences(list)}
                    </section>
                  ))}
                </div>
              )}
            </>
          )}
        </ReportCard>
      </div>
    </div>
  );
}
