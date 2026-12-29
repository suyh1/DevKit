import { parseCsv } from '../practical';
import { timestampDate } from '../time-conversion';

export function timeValues(tsv: string, unit: string) {
  const [[, zone], ...records] = parseCsv(tsv, '\t', true, Number.MAX_SAFE_INTEGER);
  let previous: number | undefined;
  const rows = records.map(([raw, local, note], i) => {
    const date = local ? timestampDate(raw, unit) : undefined;
    const value = date?.getTime();
    const delta = value !== undefined && previous !== undefined ? value - previous : undefined;
    previous = value;
    const iso = date?.toISOString();
    return { raw, local, note, iso, delta, line: i + 1 };
  });
  return { zone, rows };
}

export function durationLabel(ms: number) {
  const plus = ms > 0 ? '+' : '';
  for (const [divisor, name] of [
    [3600000, '小时'],
    [60000, '分'],
    [1000, '秒'],
  ] as const) {
    if (ms && ms % divisor === 0) return plus + ms / divisor + ' ' + name;
  }
  return plus + ms + ' ms';
}

export function localClock(value: string) {
  const [day, clock, offset] = value.split(/\s+/);
  return {
    day,
    clock: clock
      ?.replace(',', '.')
      .replace(/\.000$/, '')
      .replace(/^(\d\d:\d\d):00$/, '$1'),
    offset: offset?.replace(/^(?:GMT|UTC)/, 'UTC').replace('−', '-'),
  };
}

export function singleClock(date: Date, utc: boolean) {
  const iso = date.toISOString();
  const clock = iso.split('T')[1].replace(/(?:\.000)?Z$/, '');
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const here = new Intl.DateTimeFormat('zh-CN', {
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
    timeZoneName: 'longOffset',
  });
  const parts = Object.fromEntries(here.formatToParts(date).map((p) => [p.type, p.value]));
  return utc
    ? { name: '世界协调时', offset: 'UTC · +00:00', clock, text: iso, copy: iso }
    : {
        name: '本地时间',
        offset: zone + ' · ' + parts.timeZoneName.replace(/^(?:GMT|UTC)/, 'UTC'),
        clock:
          parts.hour +
          ':' +
          parts.minute +
          ':' +
          parts.second +
          (date.getMilliseconds() ? '.' + parts.fractionalSecond : ''),
        text: date.toLocaleDateString('zh-CN', {
          year: 'numeric',
          month: 'long',
          day: 'numeric',
          weekday: 'long',
          era: date.getFullYear() <= 0 ? 'short' : undefined,
        }),
        copy:
          date.toLocaleString('zh-CN', {
            hour12: false,
            fractionalSecondDigits: 3,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          }) +
          ' ' +
          zone +
          ' ' +
          parts.timeZoneName,
      };
}

export function comparableRows(csv: string) {
  return parseCsv(csv, ',', true, Number.MAX_SAFE_INTEGER).slice(1);
}

export function nextInvalidLine(rows: { line: number; iso?: string }[], after: number) {
  return (rows.find(row => !row.iso && row.line > after) ?? rows.find(row => !row.iso))?.line;
}
