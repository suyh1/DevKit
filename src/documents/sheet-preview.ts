import { parseCsv } from '../practical';
import { safeFilename } from '../files';
import type { Options } from '../tools';

export type RowLines = { first: number; last: number };
export function delimitedRows(source: string, options: Options, output = false) {
  const lines: RowLines[] = [];
  const rows = parseCsv(source, options.delimiter === 'tab' ? '\t' : ',', output, 100_001, (first, last) =>
    lines.push({ first, last }),
  );
  const hasHeaders = output || options.headers !== 'none';
  const headers = hasHeaders ? rows.shift()! : rows[0].map((_, i) => '第 ' + (i + 1) + ' 列');
  if (hasHeaders) lines.shift();
  return { headers, lines, rows };
}

export function selectedColumns(columns: string | undefined, available: string[]) {
  return columns?.trim() ? [...new Set(columns.split(',').map((x) => x.trim()))] : available;
}
export function exportSelection(options: Options, available: string[]) {
  const review = options.columnsReview === 'required';
  const columns = review ? [] : selectedColumns(options.columns, available);
  const known = new Set(available);
  const missing = available.length ? columns.filter(name => !known.has(name)) : [];
  return { columns, missing, review, blocked: review || missing.length > 0 };
}
export function sheetFilename(options: Options, source?: string) {
  const base = source?.split(/[\\/]/).pop()?.replace(/\.[^.]*$/, '') || 'devkit-json-csv';
  return safeFilename(base + (options.delimiter === 'tab' ? '.tsv' : '.csv'));
}

export function reorderColumns(keys: string[], from: number, to: number) {
  const moved = [...keys];
  if (from < 0 || to < 0 || from >= keys.length || to >= keys.length || from === to) return keys;
  moved.splice(to, 0, moved.splice(from, 1)[0]);
  return moved;
}
export function editableColumn(name: string) {
  return !!name && name === name.trim() && !name.includes(',');
}
export type DataRow = Record<string, unknown>;
export function readObjects(input: string) {
  try {
    if (!input || input.length > 2_000_000) return [];
    const raw: unknown = JSON.parse(input);
    if (Array.isArray(raw) && raw.every((item) => item != null && typeof item === 'object' && !Array.isArray(item)))
      return raw as DataRow[];
  } catch {
    /* The worker reports syntax errors; the column list is advisory. */
  }
  return [];
}
export function objectColumns(records: DataRow[]) {
  const keys = new Set<string>();
  for (const item of records) for (const field of Object.keys(item)) keys.add(field);
  return [...keys];
}
function valueType(value: unknown) {
  return value === null ? 'null' : typeof value === 'number' ? '数字' : typeof value === 'boolean' ? '布尔值' : '字符串';
}
export function resultTypes(output: string, headers: string[], useNames: boolean) {
  const records: DataRow[] = JSON.parse(output);
  return headers.map((label, column) => {
    let type = '';
    for (const record of records) {
      const current = valueType(record[useNames ? label : column]);
      if (type && type !== current) return '混合';
      type = current;
    }
    return type || '无数据';
  });
}

export function markerFor(row: DataRow | undefined, field: string) {
  if (!row) return '';
  if (!Object.hasOwn(row, field)) return '缺失';
  if (row[field] === null) return 'null';
  if (row[field] === '') return '空字符串';
  return '';
}
export const describeLines = (line?: RowLines) =>
  line ? '第 ' + line.first + (line.last === line.first ? '' : '–' + line.last) + ' 行' : '';
