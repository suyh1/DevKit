import { reportTable } from './report-model';
export function utc(ms: number, omitDate = false) {
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime())) return '';
  const iso = date
    .toISOString()
    .replace('T', ' ')
    .replace(/(?:\.000)?Z$/, ' UTC');
  return omitDate ? iso.split(' ').slice(1).join(' ') : iso;
}
export function cacheReading(report: string, received: string) {
  const { rows } = reportTable(report);
  const result = new Map(rows.map(([name, value]) => [name, value]));
  const state = result.get('结论')!;
  const basis = result.get('新鲜期依据')!;
  const lifetime = Number(result.get('显式新鲜期（秒）'));
  const age = Number(result.get('当前年龄（秒）'));
  const elapsed = Number(result.get('观察间隔（秒）'));
  const initial = Number((age - elapsed).toFixed(3));
  const remaining = Number(result.get('剩余秒数'));
  const start = Date.parse(received);
  const due = start + (lifetime - initial) * 1000;
  const expiry = utc(due, utc(due).slice(0, 10) === utc(start).slice(0, 10));
  const conditional = rows
    .filter(([k, v]) => Boolean(v) && ['If-None-Match', 'If-Modified-Since'].includes(k))
    .map(([k, v]) => k + ': ' + v);
  const warnings = rows.filter(([k]) => k === '提示').map(([, v]) => v);
  const timed = state === '新鲜' || state === '已过期';
  return { state, basis, lifetime, age, elapsed, initial, remaining, start, due, expiry, conditional, warnings, timed };
}
export type Reading = ReturnType<typeof cacheReading>;
export const seconds = (n: number) =>
  Number(n.toFixed(3)).toLocaleString('zh-CN', { useGrouping: false, maximumFractionDigits: 3 });
export function interval(from: string, to: string) {
  const elapsed = (Date.parse(to) - Date.parse(from)) / 1000;
  return Number.isFinite(elapsed) ? elapsed : undefined;
}
