import { MotionDetails } from '../Motion';
import { useMemo, useRef, useState } from 'react';
import { parseCsv } from '../practical';
export function Calendar({ output, zone }: { output: string; zone: string }) {
  const groups = useMemo(() => {
      const fmt = new Intl.DateTimeFormat('sv-SE', {
          timeZone: zone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }),
        map = new Map<string, Map<number, number>>();
      for (const r of parseCsv(output, ',').slice(1)) {
        const date = fmt.format(new Date(r[1])),
          month = date.slice(0, 7),
          days = map.get(month) ?? new Map<number, number>();
        const day = Number(date.slice(8));
        days.set(day, (days.get(day) ?? 0) + 1);
        map.set(month, days);
      }
      return map;
    }, [output, zone]),
    [page, move] = useState(0),
    months = [...groups.keys()],
    index = Math.min(page, months.length - 1);
  if (index < 0) return null;
  const month = months[index],
    [year, num] = month.split('-').map(Number),
    offset = (new Date(Date.UTC(year, num - 1, 1)).getUTCDay() + 6) % 7,
    last = new Date(Date.UTC(year, num, 0)).getUTCDate();
  return (
    <MotionDetails className="workbench-disclosure" open>
      <summary>发生日期 · {zone}</summary>
      <nav>
        <button className="secondary-button" disabled={!index} onClick={() => move(index - 1)}>
          上一月
        </button>{' '}
        {month}{' '}
        <button className="secondary-button" disabled={index === months.length - 1} onClick={() => move(index + 1)}>
          下一月
        </button>
      </nav>
      <div className="analysis-calendar">
        {Array.from('一二三四五六日', (d) => (
          <strong key={d}>{d}</strong>
        ))}
        {Array.from({ length: offset + last }, (_, i) => {
          const day = i - offset + 1, count = groups.get(month)!.get(day) ?? 0;
          return (
            <span key={i} title={count ? day + ' 日 · ' + count + ' 次' : undefined} data-occurs={!!count || undefined}>
              {day > 0 ? day : ''}{count > 1 && <sup>×{count}</sup>}
            </span>
          );
        })}
      </div>
    </MotionDetails>
  );
}
export function GridPreview({
  input,
  options,
  change,
  onSelectArea,
}: {
  input: string;
  options: Record<string, string>;
  onSelectArea?: (from: number, to: number) => void;
  change: (value: string) => void;
}) {
  const [area, setArea] = useState('');
  const stage = useRef<HTMLDivElement>(null),
    drag = useRef<{ index: number; x: number; before: number[]; width: number } | null>(null);
  const preview = useMemo(() => {
    const cells: RegExpMatchArray[] = [];
    for (const match of input.matchAll(/\S+/g)) {
      if (cells.length === 500) return { cells, more: true };
      cells.push(match);
    }
    return { cells, more: false };
  }, [input]);
  const tracks = options.tracks.trim().split(/\s+/, 501).map(Number),
    sum = tracks.reduce((n, x) => n + x, 0);
  if (tracks.length > 500) return <p className="preview-note">超过 500 列，请查看生成的 CSS。</p>;
  const gap = Math.max(0, Math.min(Number(options.gap) || 0, 100));
  const gaps = (tracks.length - 1) * gap;
  if (!preview.cells.length || tracks.some((n) => !Number.isFinite(n) || n <= 0) || sum <= 0) return null;
  function setPair(before: number[], i: number, n: number) {
    const total = before[i] + before[i + 1],
      v = Math.max(0.01, Math.min(total - 0.01, n)),
      next = [...before];
    next[i] = Number(v.toFixed(3));
    next[i + 1] = Number((total - v).toFixed(3));
    change(next.join(' '));
  }
  return (
    <>
    {(preview.more || Number(options.gap) > 100) && <p className="preview-note">{preview.more && '仅预览前 500 个单元格。'}{Number(options.gap) > 100 && '预览间距限制为 100 px，导出使用原值。'}</p>}
    <div
      className="analysis-grid"
      ref={stage}
      style={{
        gridTemplateColumns: tracks.map((n) => n + 'fr').join(' '),
        gap,
      }}
    >
      {preview.cells.map(match => (
        <button key={match.index} type="button" className="grid-area-cell" aria-pressed={area === match[0]}
          onClick={() => { setArea(match[0]); onSelectArea?.(match.index!, match.index! + match[0].length); }}>
          {match[0]}
        </button>
      ))}
      {tracks.slice(0, -1).map((n, i) => (
        <button
          key={'bar' + i}
          type="button"
          className="grid-divider"
          style={{ gridColumn: String(i + 1) + ' / span 1', left: 'calc(100% + ' + gap / 2 + 'px)' }}
          aria-label={'拖动或用方向键调整第 ' + (i + 1) + ' 条列线'}
          title="拖动或使用左右方向键"
          onPointerDown={(e) => {
            drag.current = { index: i, x: e.clientX, before: tracks, width: Math.max(1, stage.current!.scrollWidth - gaps) };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d || d.index !== i) return;
            setPair(d.before, i, d.before[i] + ((e.clientX - d.x) / d.width) * sum);
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onKeyDown={(e) => {
            if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
              e.preventDefault();
              setPair(tracks, i, n + (e.key === 'ArrowLeft' ? -0.1 : 0.1));
            }
          }}
        />
      ))}
    </div>
    </>
  );
}
