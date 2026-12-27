import { templatePath, templateRecords } from '../analysis/template-data';

export function templateData(input: string) {
  try {
    const records = templateRecords(input);
    return { records, columns: [...new Set(records.flatMap((record) => Object.keys(record)))] };
  } catch {
    // Invalid partial edits are reported by the existing worker on render.
    return { records: [], columns: [] };
  }
}

export function templateFields(row: Record<string, unknown> | undefined, columns: string[]) {
  const fields = new Set<string>();
  function add(key: string, value: unknown, depth: number) {
    if (fields.size >= 150 || key.length > 512 || !templatePath.test(key)) return;
    fields.add(key);
    if (depth >= 6 || !value || typeof value !== 'object' || Array.isArray(value)) return;
    for (const child of Object.keys(value)) {
      if (fields.size >= 150) break;
      if (!child.includes('.')) add(key + '.' + child, (value as Record<string, unknown>)[child], depth + 1);
    }
  }
  for (const key of columns) {
    if (fields.size >= 150) break;
    if (!key.includes('.') || key === '.') add(key, row && Object.hasOwn(row, key) ? row[key] : undefined, 0);
  }
  return [...fields];
}

export function previewCell(row: Record<string, unknown>, key: string) {
  if (!Object.hasOwn(row, key)) return '—';
  const value = row[key];
  if (value === null) return 'null';
  if (Array.isArray(value)) return '[' + value.length + ' 项]';
  if (typeof value === 'object') return '{' + Object.keys(value).length + ' 个字段}';
  const text = String(value);
  return text.length > 80 ? text.slice(0, 80) + '…' : text;
}
