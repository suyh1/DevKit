import type { Opt } from './tabular';
import { GridInputError, readGrid } from './visual';

export type GridCell = {
  name: string;
  line: number;
  from: number;
  to: number;
  column: number;
  row: number;
  width: number;
  height: number;
};

export function previewGrid(input: string, options: Opt) {
  if (!input.trim()) return { message: '请输入具名区域，如 head head。用 . 表示空位。' };
  const count = options.tracks.trim().split(/\s+/, 501).length;
  if (count > 500) return { message: '超过 500 列，请查看生成的 CSS。' };
  const limit = Math.floor(500 / count) * count;
  const tokens: RegExpMatchArray[] = [];
  let end = input.length;
  for (const match of input.matchAll(/\S+/g)) {
    if (tokens.length === limit) {
      end = match.index!;
      break;
    }
    tokens.push(match);
  }
  try {
    const { bounds, tracks, gap, rows } = readGrid(input.slice(0, end), options);
    const first = new Map<string, GridCell>();
    const areas: GridCell[] = [];
    const more = end < input.length;
    const totalRows = more ? (input.trim().match(/\n/g)?.length ?? 0) + 1 : rows.length;
    for (const [i, m] of tokens.entries()) {
      const name = m[0];
      const column = i % count,
        row = Math.floor(i / count);
      if (name !== '.' && first.has(name)) continue;
      const [x, y, right, bottom] = bounds.get(name) ?? [column, row, column, row];
      const area = {
        name,
        column: x + 1,
        row: y + 1,
        width: right - x + 1,
        height: bottom - y + 1,
        from: m.index!,
        to: m.index! + name.length,
        line: name === '.' ? row + 6 : totalRows + 7 + first.size,
      };
      areas.push(area);
      if (name !== '.') first.set(name, area);
    }
    return {
      model: { tracks, rows, gap: Math.min(gap, 100), areas, more },
      message: [
        more ? '仅预览前 ' + limit + ' 个单元格。' : '',
        gap > 100 ? '预览间距限制为 100 px，导出使用原值。' : '',
      ]
        .join(' ')
        .trim(),
    };
  } catch (e) {
    if (!(e instanceof GridInputError)) return { message: (e as Error).message };
    const rows = input.slice(0, end).split('\n', e.line);
    const line = rows.pop() ?? '';
    const offset = rows.reduce((n, row) => n + row.length + 1, 0);
    const token = [...line.matchAll(/\S+/g)][e.column - 1];
    const from = offset + (token?.index ?? line.trimEnd().length);
    return { message: e.message, issue: { from, to: from + (token?.[0].length ?? 0), line: e.line } };
  }
}

// A handle lies between adjacent cells, never on top of a spanning name.
export function handleRange(rows: string[][], column: number) {
  let first = -1,
    end = -1,
    run = -1;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row[column] !== '.' && row[column] === row[column + 1]) {
      run = -1;
      continue;
    }
    if (run === -1) run = i;
    if (i + 1 - run > end - first) {
      first = run;
      end = i + 1;
    }
  }
  return first < 0 ? undefined : [first + 1, end + 1];
}
export function moveGridLine(before: number[], index: number, next: number) {
  const sum = before[index] + before[index + 1];
  if (!Number.isFinite(sum) || !Number.isFinite(next)) return before;
  const min = Math.min(0.01, sum / 10);
  const left = Math.max(min, Math.min(sum - min, next));
  const result = before.slice();
  // Keep small fractions positive and leave unrelated tracks unchanged.
  const round = (n: number) => (n < 0.001 ? Number(n.toPrecision(6)) : Number(n.toFixed(3)));
  result[index] = round(left);
  result[index + 1] = round(sum - left);
  return result.every((n) => n > 0) ? result : before;
}
