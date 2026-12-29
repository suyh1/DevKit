import { parseCsv } from '../practical';
import { fieldNames, table, tableDelimiter, type Opt } from './tabular';

export type SourceTable = { header: string[]; rows: string[][]; lines?: { first: number; last: number }[] };
export type SourceRow = { number: number; cells: string[] };

export function reportTable(text: string) {
  if (!text) return { header: [], rows: [] };
  const [header, ...rows] = parseCsv(text, ',', true, Number.MAX_SAFE_INTEGER);
  return { header, rows };
}

export function tablePreview(text: string, firstHeader = true, strict = false, trackLines = false): SourceTable {
  if (text.trim()) {
    try {
      const lines: { first: number; last: number }[] = [];
      const data = table(text, strict, trackLines ? (first, last) => lines.push({ first, last }) : undefined);
      if (trackLines) return { ...data, lines };
      if (!firstHeader)
        return {
          header: data.header.map((_, i) => '第' + (i + 1) + '列'),
          rows: [data.header, ...data.rows],
        };
      return data;
    } catch {
      /* An unfinished quoted field is still editable. Validation belongs to the worker. */
    }
  }
  return { header: [], rows: [] };
}

export function chosenFields(value: string) {
  try {
    return fieldNames(value);
  } catch {
    return [];
  }
}

export function groupRows({ header, rows }: SourceTable, keys: string[], start = 2) {
  const groups = new Map<string, SourceRow[]>();
  const positions = keys.map((key) => header.indexOf(key));
  rows.forEach((cells, index) => {
    const key = JSON.stringify(positions.map((position) => cells[position]));
    let bucket = groups.get(key);
    if (!bucket) groups.set(key, (bucket = []));
    bucket.push({ number: index + start, cells });
  });
  return groups;
}

// Keep an identifier such as 001 intact. Only compute exact, decimal differences.
// No subtraction is defined on a missing record, an absent column or a blank.
export function difference(left: string, right: string) {
  const pattern = /^[+-]?\d{1,100}(?:\.\d{1,50})?$/;
  if (!pattern.test(left) || !pattern.test(right)) return '';
  const parts = [left, right].map((n) => n.split('.'));
  const decimals = Math.max(...parts.map(([, places]) => places?.length || 0));
  const [a, b] = parts.map(([major, fraction = '']) => BigInt(major + fraction.padEnd(decimals, '0')));
  const delta = b - a;
  const digits = String(delta < 0n ? -delta : delta).padStart(decimals + 1, '0');
  return (
    (delta > 0n ? '+' : delta < 0n ? '-' : '') +
    (decimals ? digits.slice(0, -decimals) + '.' + digits.slice(-decimals) : digits)
  );
}

export function comparisons(report: SourceTable, left: SourceTable, right: SourceTable) {
  const keys = report.header.slice(1, -3);
  const sources = report.rows.length ? [groupRows(left, keys), groupRows(right, keys)] : [];
  const fields = [...new Set([...left.header, ...right.header])].filter((h) => !keys.includes(h));
  const changedFields = new Set(report.rows.filter((row) => row[0] === '变更').map((row) => row.at(-3)!));
  // A single value column can be compared directly even if the source columns are reordered.
  const mainField = fields.length === 1 ? fields[0] : '';
  const positions = [left, right].map((t) => t.header.indexOf(mainField));
  const rows = report.rows.map((row, index) => {
    const id = row.slice(1, -3),
      key = JSON.stringify(id);
    const [a, b] = sources.map((map) => map.get(key) ?? []);
    const [field, before, after] = row.slice(-3);
    const name = id.map((value, i) => keys[i] + ' ' + value).join(' · ');
    const status = row[0];
    const only = status === '仅左表' || status === '仅右表';
    const values = only
      ? [a, b].map((matches, i) => {
          if (!matches.length) return '无此记录';
          if (mainField) return matches[0].cells[positions[i]] ?? '无此列';
          return matches[0].cells.map((value, pos) => [[left, right][i].header[pos], value].join(' ')).join(' · ');
        })
      : [before, after];
    return {
      index,
      key,
      id,
      name,
      status,
      field: only && mainField ? mainField : field,
      values,
      delta: status === '变更' ? difference(before, after) : '',
      matches: [a, b],
    };
  });
  return { keys, rows, mainField: changedFields.size > 1 ? '' : mainField };
}

export type IssueGroup = { number: number; issues: { kind: string; detail: string }[] };
export function groupIssues(report: SourceTable) {
  const groups = new Map<number, IssueGroup>(),
    counts = new Map<string, number>();
  for (const [n, kind, detail] of report.rows) {
    const number = Number(n);
    let group = groups.get(number);
    if (!group) groups.set(number, (group = { number, issues: [] }));
    group.issues.push({ kind, detail });
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return { groups: [...groups.values()], counts };
}

// Replace only the selected *logical* record. Leave the BOM, the original
// separator, quoted multiline cells and the other records' line endings alone.
export function replaceRecord(text: string, number: number, values: string[]) {
  const separator = tableDelimiter(text);
  let start = text.startsWith('\uFEFF') ? 1 : 0,
    row = 1,
    quoted = false;
  for (let i = start; i <= text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') i++;
      else quoted = !quoted;
    } else if (!quoted && (ch === '\r' || ch === '\n' || i === text.length)) {
      if (row === number && start < text.length) {
        const record = values
          .map((value) =>
            value.includes(separator) || /["\r\n]/.test(value) || (values.length === 1 && value === '')
              ? '"' + value.replaceAll('"', '""') + '"'
              : value,
          )
          .join(separator);
        return text.slice(0, start) + record + text.slice(i);
      }
      row++;
      if (ch === '\r' && text[i + 1] === '\n') i++;
      start = i + 1;
    }
  }
  throw Error('未找到源记录，请重新检查数据。');
}

export const aggregateNames: Record<string, string> = {
  count: '计数',
  sum: '合计',
  avg: '平均值',
  min: '最小值',
  max: '最大值',
};
export function pivotSummary(data: SourceTable, report: SourceTable, options: Opt) {
  const keys = report.header.slice(0, -1),
    measure = options.value,
    method = options.aggregate,
    count = method === 'count',
    sum = method === 'sum',
    money = options.precision === 'money';
  const start = options.headers === 'none' ? 1 : 2;
  const groups = groupRows(data, keys, start);
  const column = data.header.indexOf(measure);
  const amount = !count && (money || /金额|价格|单价|价款|总价|amount|price/i.test(measure));
  const format = (value: string) => {
    if (!amount || !/^[+-]?\d+(\.\d+)?$/.test(value)) return value;
    if (/^\d{1,15}\.\d{3,}$/.test(value.replace(/^[-+]/,''))) return Number(value).toFixed(2);
    const [major, fraction = ''] = value.split('.');
    return major + '.' + fraction.padEnd(2, '0');
  };
  // Averages and extreme values are not additive, so use each group's
  // record count for its share. Recompute the grand total from the inputs.
  let total = 0,
    cents = 0n;
  if (method === 'min') total = Infinity;
  if (method === 'max') total = -Infinity;
  for (const row of data.rows) {
    if (count) {
      total++;
      continue;
    }
    const value = row[column] ?? '';
    const n = Number(value);
    if (money && (method === 'sum' || method === 'avg')) {
      const [major, fraction = ''] = value.trim().split('.');
      cents += BigInt(major + fraction.padEnd(2, '0'));
    }
    total = method === 'max' ? Math.max(total, n) : method === 'min' ? Math.min(total, n) : total + n;
  }
  if (method === 'avg') total /= data.rows.length;
  let finalValue = format(String(total));
  if (money && (method === 'avg' || sum) && data.rows.length) {
    const divisor = method === 'avg' ? BigInt(data.rows.length) : 1n;
    const n = ((cents < 0n ? -cents : cents) + divisor / 2n) / divisor;
    finalValue = (cents < 0n && n ? '-' : '') + String(n / 100n) + '.' + String(n % 100n).padStart(2, '0');
    total = Number(finalValue);
  }
  const denominator = sum ? total : data.rows.length;
  const rows = report.rows.map((row, index) => {
    const labels = row.slice(0, -1),
      key = JSON.stringify(labels);
    const matches = groups.get(key) ?? [];
    const value = row.at(-1)!,
      numerator = sum ? Number(value) : matches.length;
    const share =
      denominator && Number.isFinite(denominator) ? ((100 * numerator) / denominator).toFixed(2) + '%' : '—';
    return { labels, key, index, value: format(value), matches, share, numerator };
  });
  return {
    keys,
    rows,
    format,
    finalValue: data.rows.length ? finalValue : '—',
    column,
    denominator,
    shareLabel: sum ? (amount ? '金额' : '合计') + '占比' : '记录占比',
    label: count ? '计数' : measure + aggregateNames[method],
  };
}
