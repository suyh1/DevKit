import { jsonTree } from '../result-model';
import { lineIndex } from './source-range';
export function recordLinks(input: string, reverse: boolean) {
  const source = lineIndex(input);
  if (reverse) {
    const root = jsonTree(input, { length: 2_000_000, nodes: 100_000 }, true);
    return {
      skipped: 0,
      records: root.children.map(({ node }, index) => ({
        first: source.line(node.start),
        last: source.line(node.end - 1),
        start: node.start,
        end: node.end,
        raw: node.raw,
        index,
      })),
    };
  }
  const records = [];
  let skipped = 0;
  for (let i = 0; i < source.starts.length; i++) {
    const start = source.starts[i];
    if (start === input.length) break;
    const end = (source.starts[i + 1] ?? input.length + 1) - 1;
    const raw = input.slice(start, end).trim();
    if (!raw) {
      skipped++;
      continue;
    }
    records.push({ first: i + 1, last: i + 1, start, end, raw, index: records.length });
  }
  return { skipped, records };
}

export function lineRecordIndex(rows: { start: number; last: number }[], offset: number, line: number) {
  let lo = 0,
    hi = rows.length;
  while (lo < hi) {
    const i = (lo + hi) >>> 1;
    if (rows[i].start <= offset) lo = i + 1;
    else hi = i;
  }
  const n = Math.max(0, lo - 1);
  return rows[n]?.last >= line ? n : Math.min(n + 1, rows.length - 1);
}
