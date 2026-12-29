import { lineCounts } from '../line-counts';
import { transformText } from '../utilities';
export const families = {
  naming: [
    ['camel', '小驼峰 camelCase'],
    ['pascal', '大驼峰 PascalCase'],
    ['snake', '下划线 snake_case'],
    ['kebab', '连字符 kebab-case'],
  ],
  capitalization: [
    ['upper', '全部大写'],
    ['lower', '全部小写'],
  ],
  lines: [
    ['dedupe', '逐行去重'],
    ['sort', '自然排序'],
    ['trim', '清理空白与空行'],
  ],
} as const;
export type Group = keyof typeof families;
export function family(mode: string): Group {
  if (families.lines.some(([m]) => m === mode)) return 'lines';
  if (families.capitalization.some(([m]) => m === mode)) return 'capitalization';
  return 'naming';
}
export function namingInfo(input: string, output: string, mode: string) {
  const source = lineCounts(input).lines;
  const result = lineCounts(output).lines;
  const aligned = family(mode) !== 'lines' && source === result;
  if (!aligned || source > 400 || input.length > 100000 || output.length > 100000) return { source, result };
  const before = input.split(/\r\n?|\n/),
    after = output.split(/\r\n?|\n/);
  const rows = source ? before.map((name, i) => ({ line: i + 1, name, result: after[i] })) : [];
  return { source, result, rows, changed: rows.filter((r) => r.name !== r.result).length };
}
export function spellingPreview(input: string, mode: string) {
  if (family(mode) !== 'naming' || input.length > 800) return [];
  const lines = input.split(/\r\n?|\n/);
  if (lines.length > 3 || !lines[0].trim() || lines[0].length > 100) return [];
  const alternatives = mode === 'camel' ? ['camel', 'pascal'] : [mode, 'camel'];
  return alternatives.map((value) => ({
    mode: value,
    name: families.naming.find(([m]) => m === value)![1].split(' ')[0],
    text: transformText(lines[0], { mode: value }),
  }));
}

export function lineChanges(input: string, output: string, mode: string) {
  if (!input || family(mode) !== 'lines') return;
  const before = input.split(/\r\n?|\n/), sort = mode === 'sort';
  const destinations = new Map<string, number[]>();
  if (sort) {
    const after = output.split(/\r\n?|\n/);
    // Pop equal values in their original order.
    for (let i = after.length - 1; i >= 0; i--) {
      const positions = destinations.get(after[i]);
      if (positions) positions.push(i + 1);
      else destinations.set(after[i], [i + 1]);
    }
  }
  const seen = new Set<string>();
  let removed = 0, moved = 0, trimmed = 0, first = 0, last = 0;
  const rows = before.length <= 400 && input.length <= 100_000
    ? [] as { name: string; line: number; result: string }[] : undefined;
  for (const [index, name] of before.entries()) {
    const line = index + 1, cleaned = mode === 'trim' ? name.trim() : name;
    const dropped = mode === 'trim' ? !cleaned : mode === 'dedupe' && seen.has(name);
    if (mode === 'dedupe') seen.add(name);
    if (dropped) removed++;
    const dest = sort ? destinations.get(name)?.pop() : line - removed;
    const changed = sort && dest !== line;
    if (changed) moved++;
    if (!dropped && cleaned !== name) trimmed++;
    if (dropped || changed || cleaned !== name) { first ||= line; last = line; }
    rows?.push({ line, name, result: dropped ? '已删除' : '→ 第 ' + dest + ' 行 · ' + (cleaned || '（空行）') });
  }
  return { rows, removed, moved, trimmed, first, last };
}
