import type { JsonChange } from '../structured-diff';
import { lineIndex } from './source-range';

export type CompareRow = {
  left?: number;
  right?: number;
  block?: number;
  omitted?: number;
  field?: JsonChange;
};
export type Comparison = { rows: CompareRow[]; blocks: number[]; ignored: number };

export function documentLines(text: string) {
  // The newline at EOF terminates its line. A blank line still owns a number.
  const lines = text.split(/\r?\n/);
  if (!lines.at(-1)) lines.pop();
  return lines;
}

export function fieldComparison(
  left: string,
  right: string,
  output: string,
  offsets?: [number | null, number | null][],
): Comparison {
  const a = lineIndex(left),
    b = lineIndex(right);
  const report: JsonChange[] | { changes: JsonChange[]; ignored: number } = JSON.parse(output);
  const { changes, ignored } = Array.isArray(report) ? { changes: report, ignored: 0 } : report;
  const rows = changes.map((field, block) => {
    const [from, to] = offsets?.[block] ?? [];
    return {
      field,
      block,
      left: from == null ? undefined : a.line(from),
      right: to == null ? undefined : b.line(to),
    };
  });
  return { rows, blocks: changes.map((_, i) => i), ignored };
}

// Read positions from the unified patch. Text comes from each original document,
// so ignoring whitespace never rewrites either line or collapses numbered blanks.
export function textComparison(left: number, right: number, patch: string): Comparison {
  const rows: CompareRow[] = [],
    blocks: number[] = [];
  let a = 1,
    b = 1,
    deleted = 0,
    added = 0;
  function context(n: number) {
    if (n > 12 && Math.max(left, right) > 120) {
      for (let i = 0; i < 3; i++) rows.push({ left: a++, right: b++ });
      rows.push({ omitted: n - 6, left: a, right: b });
      a += n - 6;
      b += n - 6;
      n = 3;
    }
    for (let i = 0; i < n; i++) rows.push({ left: a++, right: b++ });
  }
  function flush() {
    if (!deleted && !added) return;
    const block = blocks.length;
    blocks.push(rows.length);
    for (let i = 0; i < Math.max(deleted, added); i++)
      rows.push({ block, left: i < deleted ? a++ : undefined, right: i < added ? b++ : undefined });
    deleted = added = 0;
  }
  let hunk = false;
  for (const line of patch.split('\n')) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (header) {
      flush();
      const start = Number(header[1]) + Number(header[2] === '0');
      context(start - a);
      b = Number(header[3]) + Number(header[4] === '0');
      hunk = true;
    } else if (hunk) {
      if (line[0] === '-') deleted++;
      if (line[0] === '+') added++;
      if (line[0] === ' ') {
        flush();
        context(1);
      }
    }
  }
  flush();
  context(Math.min(left - a, right - b) + 1);
  return { rows, blocks, ignored: 0 };
}
