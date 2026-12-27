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
