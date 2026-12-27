import { parseCsv } from '../practical';

const days = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
export function scheduleDates(csv: string, zone: string) {
  const format = new Intl.DateTimeFormat('sv-SE', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZone: zone,
    timeZoneName: 'longOffset',
  });
  return parseCsv(csv, ',')
    .slice(1)
    .map(([number, iso, label], index) => {
      const date = new Date(iso);
      const parts = Object.fromEntries(format.formatToParts(date).map((p) => [p.type, p.value]));
      const { year, month, day, hour, minute, second, timeZoneName } = parts;
      const key = year + '-' + month + '-' + day;
      const clock = hour + ':' + minute + (second === '00' ? '' : ':' + second);
      const utc = iso
        .slice(11, -1)
        .replace(/\.000$/, '')
        .replace(/^(\d\d:\d\d):00$/, '$1');
      return {
        index,
        number,
        key,
        month: key.slice(0, 7),
        day: +day,
        dayLabel: +month + '月' + Number(day) + '日',
        clock,
        offset: timeZoneName.replace(/^(?:UTC|GMT)/, 'UTC').replace('−', '-'),
        utc,
        iso,
        utcDay: iso.slice(0, 10),
        label,
        weekday: days[new Date(key + 'T00:00Z').getUTCDay()],
      };
    });
}
export type Occurrence = ReturnType<typeof scheduleDates>[number];
export function byMonth(rows: Occurrence[]) {
  const map = new Map<string, Occurrence[]>();
  for (const row of rows) {
    const list = map.get(row.month);
    if (list) list.push(row);
    else map.set(row.month, [row]);
  }
  return [...map];
}
export function sameTime(rows: Occurrence[]) {
  return (
    rows.length > 0 &&
    rows.every(
      (r) =>
        r.key === r.utcDay && r.clock === rows[0].clock && r.utc === rows[0].utc && r.offset === rows[0].offset,
    )
  );
}
export function monthGrid(key: string) {
  const date = new Date(key + '-01T00:00Z');
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return Array.from({ length: offset + date.getUTCDate() }, (_, i) => i + 1 - offset);
}
