import { jsonObjectFields } from './result-model';

function decodeSegment(segment: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(segment) || segment.length % 4 === 1) throw new Error('JWT 包含无效的 Base64URL 数据。');
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - segment.length % 4) % 4);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(padded), char => char.charCodeAt(0)));
  return { text, fields: jsonObjectFields(text) };
}
export function decodeJwt(input: string): string {
  const parts = input.trim().replace(/^Bearer\s+/i, '').split('.');
  if (parts.length !== 3) throw new Error('请输入由三段组成的 JWT（header.payload.signature），不支持加密 JWE。');
  const { text: header } = decodeSegment(parts[0]), { text: payload, fields: claims } = decodeSegment(parts[1]);
  const dates: Record<string, string> = {};
  for (const key of ['iat', 'exp', 'nbf']) {
    const value = claims.has(key) ? JSON.parse(claims.get(key)!.raw) : undefined;
    if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value * 1000) <= 8.64e15) dates[key] = new Date(value * 1000).toISOString();
    else if (value !== undefined) dates[key] = '无效时间声明，请检查 NumericDate 类型和范围';
  }
  return `{\n  "notice": "仅解码，未验证签名、有效期或可信性。",\n  "header": ${header},\n  "payload": ${payload},\n  "dates": ${JSON.stringify(dates)},\n  "signature": ${JSON.stringify(parts[2])}\n}`;
}

export function convertRadix(input: string, options: Record<string, string>): string {
  const from = Number(options.from || 10), to = Number(options.to || 16);
  if (![2, 8, 10, 16].includes(from) || ![2, 8, 10, 16].includes(to)) throw new Error('仅支持 2、8、10、16 进制。');
  let text = input.trim(), sign = 1n;
  if (text.startsWith('-')) { sign = -1n; text = text.slice(1); } else if (text.startsWith('+')) text = text.slice(1);
  const prefixes: Record<number, string> = { 2: '0b', 8: '0o', 16: '0x' };
  if (prefixes[from] && text.toLowerCase().startsWith(prefixes[from])) text = text.slice(2);
  if (text.length > 4096) throw new Error('数字最多支持 4096 位。');
  const invalid = Array.from(text).findIndex(char => {
    const value = parseInt(char, 16);
    return !Number.isInteger(value) || value >= from;
  });
  if (!text) throw new Error('请输入有效的 ' + from + ' 进制整数。');
  if (invalid >= 0) {
    const offset = input.trim().length - text.length + invalid;
    const hint = /^0[box]/i.test(text) ? '请核对输入进制与前缀。' : '';
    throw new Error('第 ' + (offset + 1) + ' 位字符不属于 ' + from + ' 进制。' + hint);
  }
  return ((from === 10 ? BigInt(text) : BigInt(prefixes[from] + text)) * sign).toString(to);
}

export function transformText(input: string, options: Record<string, string>): string {
  const mode = options.mode || 'camel';
  if (mode === 'upper') return input.toUpperCase();
  if (mode === 'lower') return input.toLowerCase();
  const lines = input.replace(/\r\n?/g, '\n').split('\n');
  if (mode === 'dedupe') return [...new Set(lines)].join('\n');
  if (mode === 'sort') return lines.sort(new Intl.Collator('zh-CN', { numeric: true }).compare).join('\n');
  if (mode === 'trim') return lines.map(line => line.trim()).filter(Boolean).join('\n');
  return lines.map(line => {
    const words = line.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').split(/[\s_-]+/).filter(Boolean).map(word => word.toLowerCase());
    if (mode === 'snake') return words.join('_');
    if (mode === 'kebab') return words.join('-');
    if (mode === 'pascal') return words.map(word => word[0].toUpperCase() + word.slice(1)).join('');
    return words.map((word, index) => index ? word[0].toUpperCase() + word.slice(1) : word).join('');
  }).join('\n');
}

export function htmlEntities(input: string, options: Record<string, string>): string {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®' };
  if (options.mode === 'decode') return input.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (!entity.startsWith('#')) return Object.hasOwn(entities, entity) ? entities[entity] : match;
    const value = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    if (!Number.isInteger(value) || value < 1 || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) return '\ufffd';
    return String.fromCodePoint(value);
  });
  const encode: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return input.replace(/[&<>"']/g, char => encode[char]);
}

export function jsonToCsv(input: string, options: Record<string, string>): string {
  if (options.columnsReview === 'required') throw new Error('工作区缺少导出列，请先选择列或明确全选。');
  const rows: unknown = JSON.parse(input);
  if (!Array.isArray(rows) || !rows.every(row => row !== null && typeof row === 'object' && !Array.isArray(row))) throw new Error('请输入 JSON 对象数组，例如 [{"name":"Alice","age":28}]。');
  const records = rows as Record<string, unknown>[];
  function checkNumber(value: unknown, depth = 0): void {
    if (depth > 100) throw new Error('JSON 嵌套超过 100 层。');
    if (typeof value === 'number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) throw new Error('CSV 中存在超出安全精度的数字，请将大整数改为 JSON 字符串。');
    if (value && typeof value === 'object') Object.values(value).forEach(child => checkNumber(child, depth + 1));
  }
  checkNumber(records);
  const available = new Set<string>();
  for (const row of records) for (const k of Object.keys(row)) available.add(k);
  const columns = options.columns?.trim() ? [...new Set(options.columns.split(',').map(s => s.trim()))] : [...available];
  for (const name of columns) if (!available.has(name)) throw Error('找不到导出列：' + name);
  if (records.length * columns.length > 2_000_000)
    throw Error('共 ' + records.length + ' 行 × ' + columns.length + ' 列，超过 2,000,000 个单元格，请指定导出列或拆分记录。');
  const missing = options.missingMarker || '', empty = options.nullMarker || '';
  if (missing && missing === empty) throw Error('缺失与 null 的标记不能相同。');
  const delimiter = options.delimiter === 'tab' ? '\t' : ',';
  const cell = (value: unknown) => {
    let text = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
    if (options.excelSafe !== 'off' && /^[\s]*[=+\-@]/.test(text) && typeof value === 'string') text = "'" + text;
    return /["\r\n]/.test(text) || text.includes(delimiter) ? '"' + text.replace(/"/g, '""') + '"' : text;
  };
  const missingCell = cell(missing), nullCell = cell(empty);
  const output = [columns.map(cell).join(delimiter)];
  let budget = 16_000_000 - output[0].length;
  const append = (value: string) => {
    if ((budget -= value.length + 1) < 0) throw Error('表格超过 16,000,000 字符，请分批导出。');
    return value;
  };
  for (const row of records) {
    const line = columns.map(column => {
      const value = row[column];
      if (!Object.hasOwn(row, column)) return append(missingCell);
      if (value === null) return append(nullCell);
      const text = cell(value);
      if ((missing && text === missingCell) || (empty && text === nullCell)) throw Error('标记与已有字段值重复，请更换标记：' + column);
      return append(text);
    }).join(delimiter);
    output.push(line);
  }
  return output.join('\r\n');
}
