import { MotionDetails } from '../Motion';
import { useMemo, useState } from 'react';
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
export { GridPreview } from './GridPreview';
