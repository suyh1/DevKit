import { parseCsv } from '../practical';
export const fieldNames = ['分', '时', '日', '月', '周'];
export const weekday = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
export const patterns = [
  ['工作日每 15 分钟', '*/15 9-18 * * 1-5'],
  ['每 15 分钟', '*/15 * * * *'],
  ['每天 9 点', '0 9 * * *'],
  ['工作日 9 点', '0 9 * * 1-5'],
  ['跨午夜', '45 23,0 * * *'],
];

export function cronTokens(expression: string) {
  const result = [];
  for (const match of expression.matchAll(/\S+/g)) {
    result.push({ token: match[0], from: match.index, to: match.index + match[0].length });
    if (result.length === 6) break;
  }
  return result;
}
export function zonedGroups(result: string) {
  const [[, zone], ...rows] = parseCsv(result, ',');
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'longOffset',
  });
  type Row = { iso: string; value: string; offset: string; index: number; interval: string; original: string };
  const groups: { day: string; rows: Row[] }[] = [];
  rows.forEach(([iso, original, interval], index) => {
    const parts = Object.fromEntries(format.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
    const day = parts.year + '-' + parts.month + '-' + parts.day;
    const value = parts.hour + ':' + parts.minute + ':' + parts.second;
    const offset = parts.timeZoneName.replace(/^(GMT|UTC)/, 'UTC');
    if (groups.at(-1)?.day !== day) groups.push({ day, rows: [] });
    groups.at(-1)!.rows.push({ iso, value, offset, index, interval, original });
  });
  return { groups, zone, count: rows.length };
}
export function utcClock(iso: string) {
  return iso.split('T')[1].replace(/\.000Z$/, '');
}
export type Schedule = {
  after: string;
  matches: string[];
  complete: boolean;
  note: string;
  timezone: string;
  expression: string;
};
