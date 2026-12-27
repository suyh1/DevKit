import type { Node } from 'yaml';

export type ConfigLine = { pointer: string; line: number; type: string };
const escapePart = (name: string) => name.replaceAll('~', '~0').replaceAll('/', '~1');
const pointer = (base: string, key: string) => base + '/' + escapePart(key);

function tomlLines(text: string) {
  let scope = '',
    block = '';
  const rows: ConfigLine[] = [];
  const ordinal = new Map<string, number>();
  const keyPattern = /(?:[A-Za-z0-9_-]+|"(?:\\.|[^"\\])*"|'[^']+')/g;
  function path(raw: string) {
    const keys = raw.match(keyPattern) ?? [];
    return keys
      .map((part) => '/' + escapePart(part.startsWith('"') ? JSON.parse(part) : part.startsWith("'") ? part.slice(1, -1) : part))
      .join('');
  }
  for (const [i, value] of text.split('\n').entries()) {
    const line = value.trim();
    if (block) {
      if (line.includes(block)) block = '';
      continue;
    }
    if (!line || line.startsWith('#')) continue;
    const table = /^(\[{1,2})\s*(.*?)\s*\]{1,2}\s*(?:#.*)?$/.exec(line);
    if (table) {
      scope = path(table[2]);
      const array = table[1] === '[[';
      if (array) {
        const current = ordinal.get(scope) ?? 0;
        if (!current) rows.push({ pointer: scope, line: i + 1, type: '数组' });
        ordinal.set(scope, current + 1);
        scope += '/' + current;
      }
      rows.push({ pointer: scope, line: i + 1, type: '对象' });
      continue;
    }
    const property = /^((?:[^="'#]|"(?:\\.|[^"\\])*"|'[^']+')+)=(.*)$/.exec(line);
    if (!property) continue;
    const val = property[2].trim();
    if (/^("""|''')/.test(val) && !val.slice(3).includes(val.slice(0, 3))) block = val.slice(0, 3);
    rows.push({ pointer: scope + path(property[1]), line: i + 1, type: val[0] === '[' ? '数组' : val[0] === '{' ? '对象' : '' });
  }
  return rows;
}

export async function configurationLines(text: string, format: string): Promise<ConfigLine[]> {
  if (!text.trim() || text.length > 240_000) return [];
  if (format === 'toml') return tomlLines(text);
  const { parseDocument, LineCounter, isNode, isSeq, isMap, isScalar } = await import('yaml');
  const lineCounter = new LineCounter();
  const source = parseDocument(text, { lineCounter, intAsBigInt: true, schema: 'core' });
  if (source.errors.length) return [];
  const rows: ConfigLine[] = [];
  function walk(value: Node | null, path: string, position?: number, depth = 0) {
    if (depth > 100 || rows.length > 12000) return;
    const start = position ?? value?.range?.[0];
    if (start != null && path) {
      const scalar = isScalar(value) ? value.value : null;
      const type = isSeq(value)
        ? '数组'
        : isMap(value)
          ? '对象'
          : scalar === null
            ? '空值'
            : typeof scalar === 'string'
              ? '字符串'
              : typeof scalar === 'boolean'
                ? '布尔值'
                : '数字';
      rows.push({ pointer: path, line: lineCounter.linePos(start).line, type });
    }
    if (isSeq(value))
      value.items.forEach((child, i) => walk(isNode(child) ? child : null, pointer(path, String(i)), undefined, depth + 1));
    if (isMap(value))
      for (const item of value.items) {
        if (isScalar(item.key))
          walk(isNode(item.value) ? item.value : null, pointer(path, String(item.key.value)), item.key.range?.[0], depth + 1);
      }
  }
  walk(source.contents, '');
  return rows;
}

export async function pairedConfigLines(input: string, source: string, output: string, target: string) {
  const [a, b] = await Promise.all([configurationLines(input, source), configurationLines(output, target)]);
  const right = new Map(b.map((row) => [row.pointer, row]));
  return a.flatMap((row) => {
    const peer = right.get(row.pointer);
    return peer ? [{ ...row, type: row.type || peer.type, output: peer.line }] : [];
  });
}
