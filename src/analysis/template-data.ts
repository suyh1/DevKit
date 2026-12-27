import { parseCsv } from '../practical';

export const templatePath = /^[\p{L}\p{M}\p{N}_@-]+(?:\.[\p{L}\p{M}\p{N}_@-]+)*$|^\.$/u;

export type RenderRange = { from: number; to: number };

export function templateRecords(input: string) {
  let records: Record<string, unknown>[] = [];
  const trimmed = input.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      records = parsed.map((item, i) =>
        item && typeof item === 'object' && !Array.isArray(item)
          ? (item as Record<string, unknown>)
          : { value: item, '.': item, '@index': i },
      );
    } else if (parsed && typeof parsed === 'object') {
      records = [parsed as Record<string, unknown>];
    } else {
      throw Error('JSON 数据须为对象或对象数组');
    }
  } else {
    const delim = trimmed.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ',';
    const [head, ...rows] = parseCsv(trimmed, delim);
    if (!head || head.length === 0 || rows.length === 0) throw Error('CSV/TSV 至少需要表头和一行数据');
    const names = head.map((h) => h.trim());
    if (names.some((name) => !name) || new Set(names).size !== names.length)
      throw Error('表头不能为空或重复（已忽略首尾空格）。');
    records = rows.map((row, index) => {
      if (row.length !== names.length) throw Error('第 ' + (index + 1) + ' 条记录列数与表头不一致。');
      return Object.fromEntries(names.map((name, i) => [name, row[i]]));
    });
  }
  if (records.length > 5000) throw Error('单次最多批量渲染 5,000 条记录');
  return records;
}
