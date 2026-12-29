import { csv } from './csv';
import { jsonTree, rewriteScalars, type JsonNode } from '../result-model';
import { formatJson } from '../json-format';
import { parseCsv } from '../practical';
export type Opt = Record<string, string>;
export { csv };
export function tableDelimiter(input: string) {
  // Only separators outside quoted fields of the first logical record count.
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '\n' || char === '\r')) break;
    else if (!quoted && char === '\t') return '\t';
  }
  return ',';
}
export function table(input: string, strict = true, onRecord?: (first: number, last: number) => void) {
  const firstLines: number[] = [];
  const [header, ...rows] = parseCsv(input, tableDelimiter(input), !strict, 100_000, strict
    ? (first, last) => { firstLines.push(first); onRecord?.(first, last); }
    : onRecord);
  if (strict && (header.some((h) => !h.trim()) || new Set(header).size !== header.length))
    throw Error('表头含空列名或重复列名，请检查第 ' + firstLines[0] + ' 行');
  if (strict) {
    const invalid = rows.findIndex((row) => row.length !== header.length);
    if (invalid !== -1) throw Error('第 ' + (invalid + 2) + ' 条记录的列数与表头不符，请检查第 ' + firstLines[invalid + 1] + ' 行');
  }
  return { header, rows };
}
export function fieldNames(value: string) {
  if (!value.trim()) return [];
  const keys = value.includes('"') ? parseCsv(value, ',')[0] : value.split(/[,，]/).map(k => k.trim());
  return [...new Set(keys.filter(Boolean))];
}
export function fieldText(keys: string[]) {
  return keys.map(k => /[,"，\n\r]|^\s|\s$/.test(k) ? '"' + k.replaceAll('"', '""') + '"' : k).join(',');
}
function names(value: string) {
  const keys = fieldNames(value);
  if (!keys.length) throw Error('请至少指定一个字段');
  return keys;
}
function columns(header: string[], keys: string[]) {
  return keys.map((key) => {
    const i = header.indexOf(key);
    if (i < 0) throw Error('没有找到字段「' + key + '」。可用字段：' + header.join('、'));
    return i;
  });
}
export function indexByKeys(data: ReturnType<typeof table>, keys: string[]) {
  const indices = columns(data.header, keys),
    groups = new Map<string, string[][]>();
  for (const row of data.rows) {
    const key = JSON.stringify(indices.map((i) => row[i]));
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

export function reconcile(input: string, options: Opt) {
  function readSide(label: string, text: string) {
    try { return table(text); }
    catch (error) { throw Error(label + ' · ' + (error as Error).message); }
  }
  const left = readSide('左表', input),
    right = readSide('右表', options.target),
    keys = names(options.keys);
  for (const [side, data] of [['左表', left], ['右表', right]] as const) {
    const absent = keys.filter(key => !data.header.includes(key));
    if (absent.length) throw Error(side + '缺少业务键：' + absent.join('、'));
  }
  const a = indexByKeys(left, keys), b = indexByKeys(right, keys);
  const fields = [...new Set([...left.header, ...right.header])].filter((k) => !keys.includes(k));
  const lookup = (keys: string[]) => new Map(keys.map((key, i) => [key, i]));
  const lcols = lookup(left.header), rcols = lookup(right.header);
  const indices = fields.map((k) => [lcols.get(k) ?? -1, rcols.get(k) ?? -1]);
  const report: unknown[][] = [['状态', ...keys, '字段', '左表', '右表']];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const l = a.get(key) ?? [],
      r = b.get(key) ?? [],
      prefix = JSON.parse(key);
    if (l.length > 1 || r.length > 1) report.push(['重复键', ...prefix, '记录数', l.length, r.length]);
    else if (!l.length || !r.length)
      report.push([
        l.length ? '仅左表' : '仅右表',
        ...prefix,
        '整行',
        l.length ? JSON.stringify(l[0]) : '',
        r.length ? JSON.stringify(r[0]) : '',
      ]);
    else
      fields.forEach((field, i) => {
        const [x, y] = indices[i];
        if (l[0][x] !== r[0][y])
          report.push(['变更', ...prefix, field, l[0][x] ?? '（无此列）', r[0][y] ?? '（无此列）']);
      });
  }
  return csv(report);
}
export function health(input: string) {
  const { header, rows } = table(input, false),
    seen = new Map<string, number>();
  const report: unknown[][] = [['记录号', '问题', '字段或详情', '原始记录']];
  const labels = new Set<string>();
  const columns = header.map((name, index) => {
    const issue = !name.trim() ? '空列名' : labels.has(name) ? '重复列名' : '';
    labels.add(name);
    if (!issue) return name;
    const position = '第' + (index + 1) + '列';
    report.push([1, issue, position + ' ' + name, '']);
    return position;
  });
  rows.forEach((row, i) => {
    const original = JSON.stringify(row),
      add = (issue: string, detail: string) => report.push([i + 2, issue, detail, original]);
    if (row.length !== header.length) add('列数异常', row.length + ' 列 / 表头 ' + header.length + ' 列');
    if (row.length < columns.length) add('缺少单元格', columns.slice(row.length).join('、'));
    const blank = columns.filter((_, j) => j < row.length && !row[j].trim());
    if (blank.length) add('空值', blank.join('、'));
    if (seen.has(original)) add('重复', '首次出现于第 ' + seen.get(original) + ' 条记录');
    else seen.set(original, i + 2);
  });
  return csv(report);
}
export function pivotSource(input: string, headers: string) {
  if (headers !== 'none') return table(input);
  const data = table(input, false);
  const rows = [data.header, ...data.rows];
  const invalid = rows.findIndex(row => row.length !== data.header.length);
  if (invalid !== -1) throw Error('第 ' + (invalid + 1) + ' 条记录的列数与首条记录不符');
  return { header: data.header.map((_, i) => '第' + (i + 1) + '列'), rows };
}
export function pivot(input: string, o: Opt) {
  const { header, rows } = pivotSource(input, o.headers),
    keys = names(o.keys),
    group = columns(header, keys);
  const count = o.aggregate === 'count',
    column = count ? -1 : columns(header, [o.value])[0];
  const money = o.precision === 'money' && ['sum','avg'].includes(o.aggregate);
  const invalid: number[] = [];
  const buckets = new Map<string, { key: string[]; count: number; sum: number; cents: bigint; min: number; max: number }>();
  rows.forEach((row, i) => {
    const key = group.map((j) => row[j]),
      id = JSON.stringify(key);
    const b = buckets.get(id) ?? { key, count: 0, sum: 0, cents: 0n, min: Infinity, max: -Infinity };
    const n = count ? 1 : Number(row[column]);
    if (!count && (!row[column].trim() || !Number.isFinite(n) || (money && !/^[+-]?\d+(?:\.\d{1,2})?$/.test(row[column].trim())))) {
      if (invalid.length < 20) invalid.push(i + (o.headers === 'none' ? 1 : 2));
      return;
    }
    if (money) {
      const [major, minor = ''] = row[column].trim().split('.');
      b.cents += BigInt(major + minor.padEnd(2, '0'));
    }
    b.count++;
    b.sum += n;
    b.min = Math.min(b.min, n);
    b.max = Math.max(b.max, n);
    buckets.set(id, b);
  });
  if (invalid.length) throw Error('记录 ' + invalid.join('、') + ' 的「' + o.value + '」不是有效数值' + (money ? '（金额最多两位小数）' : '') + '，最多列出20处。');
  function asMoney(sum: bigint, n: number) {
    const cents = ((sum < 0n ? -sum : sum) + BigInt(Math.floor(n / 2))) / BigInt(n);
    return (sum < 0n && cents ? '-' : '') + String(cents / 100n) + '.' + String(cents % 100n).padStart(2, '0');
  }
  return csv([
    [...keys, count ? 'count' : o.aggregate + '(' + o.value + ')'],
    ...Array.from(buckets.values(), (b) => [
      ...b.key,
      money ? asMoney(b.cents, o.aggregate === 'avg' ? b.count : 1) : count
        ? b.count
        : o.aggregate === 'avg'
          ? b.sum / b.count
          : o.aggregate === 'min'
            ? b.min
            : o.aggregate === 'max'
              ? b.max
              : b.sum,
    ]),
  ]);
}
function parts(path: string) {
  const keys = path.split('.');
  if (keys.some((k) => !k || ['__proto__', 'prototype', 'constructor'].includes(k.replace(/\[\]$/, ''))))
    throw Error('无效字段路径：' + path);
  return keys;
}
function readPath(obj: unknown, keys: string[]): unknown {
  if (!keys.length) return obj;
  const [head, ...tail] = keys,
    name = head.replace(/\[\]$/, '');
  if (!obj || typeof obj !== 'object' || !Object.hasOwn(obj, name)) throw Error('缺少字段：' + name);
  const value = (obj as Record<string, unknown>)[name];
  if (head.endsWith('[]')) {
    if (!Array.isArray(value)) throw Error(name + ' 应为数组');
    return value.map((item) => readPath(item, tail));
  }
  return readPath(value, tail);
}
export function selectField(record: unknown, path: string) {
  return readPath(record, parts(path));
}
export function parseMappingInput(input: string) {
  // Mapping consumes the full document; field-tree display limits apply to the resulting preview.
  return jsonTree(input, { length: input.length, nodes: input.length, depth: Infinity });
}

// The mapping preview and transformation both select the original JSON tokens.
const byKey = new WeakMap<JsonNode, Map<string, JsonNode>>();
export function selectFieldText(record: JsonNode, path: string | string[]): string {
  const keys = typeof path === 'string' ? parts(path) : path;
  function select(node: JsonNode, index: number): string {
    if (index === keys.length) return node.raw;
    const part = keys[index], name = part.replace(/\[\]$/, '');
    // JSON.parse resolves duplicate property names to the last occurrence.
    let fields = byKey.get(node);
    if (!fields) {
      fields = new Map(node.children.map(item => [item.key, item.node]));
      byKey.set(node, fields);
    }
    const child = fields.get(name);
    if (!child) {
      if (node.kind === 'array' && name === 'length' && index + 1 === keys.length && part === name) return String(node.children.length);
      throw Error('缺少字段：' + name);
    }
    if (!part.endsWith('[]')) return select(child, index + 1);
    if (child.kind !== 'array') throw Error(name + ' 应为数组');
    return '[' + child.children.map(item => select(item.node, index + 1)).join(',') + ']';
  }
  return select(record, 0);
}

export function jsonMap(input: string, o: Opt) {
  const rules = JSON.parse(o.mapping),
    data = parseMappingInput(input);
  if (!rules || typeof rules !== 'object' || Array.isArray(rules) || !Object.keys(rules).length)
    throw Error('请输入非空的映射对象');
  type Fields = { [key: string]: Fields | string };
  function serialize(fields: Fields): string {
    return '{' + Object.entries(fields).map(([key, value]) =>
      JSON.stringify(key) + ':' + (typeof value === 'string' ? value : serialize(value))).join(',') + '}';
  }
  const compiled = Object.entries(rules).map(([dest, src]) => {
    if (typeof src !== 'string') throw Error('来源路径必须为字符串');
    const path = parts(dest), last = path.pop()!;
    return { dest, src, keys: parts(src), path, last };
  });
  const map = (record: JsonNode, index: number) => {
    const out: Fields = Object.create(null);
    for (const { dest, src, keys, path, last } of compiled) {
      let owner = out;
      for (const key of path) {
        if (typeof owner[key] === 'string') throw Error('目标路径冲突：' + dest);
        owner[key] ??= Object.create(null);
        owner = owner[key] as Fields;
      }
      if (Object.hasOwn(owner, last)) throw Error('目标路径冲突：' + dest);
      try { owner[last] = selectFieldText(record, keys); }
      catch (error) { throw Error('第 ' + (index + 1) + ' 条记录 ' + src + ' → ' + dest + '：' + (error as Error).message); }
    }
    return serialize(out);
  };
  const mapped = data.kind === 'array' ? '[' + data.children.map((child, i) => map(child.node, i)).join(',') + ']' : map(data, 0);
  return formatJson(mapped, { indent: '2' }, Infinity);
}
export async function pseudonym(input: string, o: Opt) {
  const keys = names(o.keys),
    { sha256 } = await import('@noble/hashes/sha2.js'),
    encoder = new TextEncoder(),
    aliases = new Map<string, string>();
  function replace(value: unknown, raw?: string) {
    if (value == null || value === '') return value;
    if (typeof value === 'object') throw Error('请选择具体的标量字段');
    const id = raw && typeof value === 'number' && (!Number.isSafeInteger(value) || String(value) !== raw)
      ? JSON.stringify([o.salt, 'number', raw]) : JSON.stringify([o.salt, value]);
    let alias = aliases.get(id);
    if (!alias) {
      alias =
        '匿名-' +
        Array.from(sha256(encoder.encode(id)).slice(0, 10), (n) => n.toString(16).padStart(2, '0')).join('');
      aliases.set(id, alias);
    }
    return alias;
  }
  if (/^\s*[[{]/.test(input)) {
    const root = parseMappingInput(input);
    const records = root.kind === 'array' ? root.children.map(c => c.node) : [root];
    const targets = new Set<JsonNode>();
    for (const key of keys) {
      const path = parts(key);
      for (const [index, row] of records.entries()) {
        let node = row;
        for (const part of path) {
          const fields = node.children.filter(c => c.key === part);
          if (fields.length !== 1) throw Error('第 ' + (index + 1) + ' 条记录' + (fields.length ? '字段重复：' : '缺少字段：') + key);
          node = fields[0].node;
        }
        if (node.kind !== 'value') throw Error('请选择具体的标量字段：' + key);
        targets.add(node);
      }
    }
    return rewriteScalars(input, root, node => targets.has(node) ? JSON.stringify(replace(JSON.parse(node.raw), node.raw)) : undefined);
  }
  const { header, rows } = table(input),
    selected = new Set(columns(header, keys));
  return csv([header, ...rows.map((row) => row.map((v, i) => (selected.has(i) ? replace(v) : v)))]);
}
