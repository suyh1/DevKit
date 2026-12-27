import type { Interval } from '../analysis/diagnostics';
import { timestampDate } from '../time-conversion';

export const axisSize = 32;

export function readableTime(ms: number, date = false) {
  const iso = new Date(ms).toISOString();
  const at = iso.indexOf('T');
  const clock = iso
    .slice(at + 1, -1)
    .replace(/\.000$/, '')
    .replace(/^(\d\d:\d\d):00$/, '$1');
  return date ? iso.slice(0, at) + ' ' + clock : clock;
}
export function elapsed(ms: number) {
  return (
    [
      [86400000, '天'],
      [3600000, '小时'],
      [60000, '分'],
      [1000, '秒'],
      [1, '毫秒'],
    ]
      .map(([unit, name]) => {
        const value = Math.floor(ms / Number(unit));
        ms %= Number(unit);
        return value ? value + String(name) : '';
      })
      .join('') || '0 秒'
  );
}
export function intervalText([start, end]: Interval, day: number) {
  const includeDay = new Date(day).toISOString().split('T')[0];
  const date = (ms: number) => !new Date(ms).toISOString().startsWith(includeDay);
  return '[' + readableTime(start, date(start)) + ', ' + readableTime(end, date(end)) + ')';
}
export function locatePage(times: number[], ms: number) {
  let a = 0,
    b = times.length;
  while (a < b) {
    const middle = (a + b) >>> 1;
    if (times[middle] < ms) a = middle + 1;
    else b = middle;
  }
  return Math.floor(a / axisSize);
}
export function segments(runs: Interval[], first: number, last: number) {
  const length = last - first;
  const result: { index: number; span: Interval; left: number; width: number }[] = [];
  for (const [index, span] of runs.entries()) {
    if (span[1] <= first) continue;
    if (span[0] >= last) break;
    const start = Math.max(span[0], first);
    result.push({
      index,
      span,
      left: ((start - first) * 100) / length,
      width: ((Math.min(span[1], last) - start) * 100) / length,
    });
  }
  return result;
}

export function updateEndpoints(text: string, line: number, start: string, end: string) {
  if (!start.includes('T') || !end.includes('T') || /[\r\n]/.test(start + end))
    throw Error('请输入带时区的 ISO 时刻。');
  if (timestampDate(start) >= timestampDate(end)) throw Error('结束时刻须晚于起始时刻。');
  const source = text.split(/(\r\n?|\n)/);
  const index = (line - 1) * 2;
  if (index < 0 || index >= source.length) throw Error('该行已变更，请重新选择。');
  source[index] = start.trim() + ' / ' + end.trim();
  return source.join('');
}
