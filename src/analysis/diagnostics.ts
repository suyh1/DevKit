import { csv, type Opt } from './tabular';
const chars = new Map<number, string>([
  [0xfeff, 'BOM / 零宽不换行空格'],
  [0x200b, '零宽空格'],
  [0x200c, '零宽非连接符'],
  [0x200d, '零宽连接符'],
  [0x2060, '单词连接符'],
  [0xa0, '不换行空格'],
  [0xad, '软连字符'],
  [0x202f, '窄不换行空格'],
  [0x09, '制表符'],
  [0x200e, '从左至右标记'],
  [0x200f, '从右至左标记'],
]);
import { timestampDate } from '../time-conversion';
export function invisible(input: string, o: Opt = {}) {
  const rows: unknown[][] = [['行', '列（码点）', 'UTF-16 偏移', '字符', '码点', '附近文本']];
  let line = 1,
    col = 1;
  for (let i = 0; i < input.length;) {
    const cp = input.codePointAt(i)!,
      ch = String.fromCodePoint(cp);
    const end = ch === '\r' && input[i + 1] === '\n' ? '\r\n' : ch;
    const newline = /^[\r\n]+$/.test(end);
    const name = newline
      ? end === '\r\n'
        ? 'CRLF'
        : end === '\r'
          ? 'CR'
          : 'LF'
      : (chars.get(cp) ??
        ((cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069)
          ? '方向控制符'
          : cp < 32
            ? '控制字符'
            : ''));
    if (name && (!newline || o.lineBreaks !== 'off')) {
      let from = Math.max(0, i - 8), to = Math.min(input.length, i + end.length + 8);
      if (from > 0 && /[\uDC00-\uDFFF]/.test(input[from])) from--;
      if (to < input.length && /[\uDC00-\uDFFF]/.test(input[to])) to++;
      rows.push([
        line,
        col,
        i,
        name,
        Array.from(end, (c) => 'U+' + c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')).join(
          ' ',
        ),
        input.slice(from, i) +
          '〔' +
          name +
          '〕' +
          input.slice(i + end.length, to),
      ]);
    }
    i += end.length;
    if (newline) {
      line++;
      col = 1;
    } else col++;
  }
  return csv(rows);
}
export type Interval = [number, number];
export type IntervalReport = {
  times:number[];
  a: Interval[];
  b: Interval[];
  union: Interval[];
  overlap: Interval[];
  gaps: Interval[];
  sources: {line:number; start:number; end:number}[][];
};
export function intervals(input: string, o: Opt, report?:(r:IntervalReport)=>void) {
  const sources:IntervalReport['sources']=[[],[]];
  const changes = new Map<number, number[]>();
  for (const [group, source] of [input, o.target].entries()) {
    source.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      const pair = line.trim().split(/\s*\/\s*|\s+/);
      const [a, b] = pair.map((x) => {
        try { return /T/.test(x) ? timestampDate(x).getTime() : NaN; }
        catch { return NaN; }
      });
      if (pair.length !== 2 || !Number.isFinite(a) || !Number.isFinite(b) || a >= b)
        throw Error('第 ' + (group + 1) + ' 组第 ' + (i + 1) + ' 行需要带时区且递增的两个时刻');
      if(report)sources[group].push({line:i+1,start:a,end:b});
      for (const [t, n] of [
        [a, 1],
        [b, -1],
      ]) {
        const v = changes.get(t) ?? [0, 0];
        v[group] += n;
        changes.set(t, v);
      }
    });
  }
  const times = [...changes.keys()].sort((a, b) => a - b),
    runs: Interval[][] = [[], [], [], [], []];
  let a = 0,
    b = 0;
  for (let i = 0; i < times.length - 1; i++) {
    const t = times[i],
      end = times[i + 1],
      [x, y] = changes.get(t)!;
    a += x;
    b += y;
    for (const [j, yes] of [a > 0 || b > 0, a > 0 && b > 0, !a && !b, !!report && a > 0, !!report && b > 0].entries())
      if (yes) {
        const last = runs[j].at(-1);
        if (last?.[1] === t) last[1] = end;
        else runs[j].push([t, end]);
      }
  }
  if(report)report({times,union:runs[0],overlap:runs[1],gaps:runs[2],a:runs[3],b:runs[4],sources});
  return csv([
    ['类型', '起始 UTC', '结束 UTC', '时长（秒）'],
    ...runs.slice(0,3).flatMap((group, j) =>
      group.map(([s, e]) => [
        ['并集', '交集', '空档'][j],
        new Date(s).toISOString(),
        new Date(e).toISOString(),
        (e - s) / 1000,
      ]),
    ),
  ]);
}
