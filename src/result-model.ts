export type JsonNode = { raw: string; start: number; end: number; kind: 'object' | 'array' | 'value'; children: { key: string; node: JsonNode }[] };

export function jsonTree(text: string, limits: { length: number; nodes: number; depth?: number } = { length: 300_000, nodes: 8000 }, topOnly = false): JsonNode {
  if (text.length > limits.length) throw new Error(`结构化处理支持 ${limits.length.toLocaleString('en-US')} 字符以内的内容，请缩小输入。`);
  JSON.parse(text);
  // Keep a single look-ahead token. The native parser already checked grammar.
  const tokens = /"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\]:,]/g;
  let next = tokens.exec(text), budget = limits.nodes;
  function take() {
    if (!next) throw Error('JSON 记录意外结束。');
    const token = next;
    next = tokens.exec(text);
    return token;
  }
  function parse(depth: number): JsonNode | undefined {
    if (--budget < 0 || depth > (limits.depth ?? 100)) throw new Error('结构化预览节点过多，请使用源码视图。');
    const first = take();
    const start = first.index!;
    const opening = first[0];
    // Request forms only need root field spans. Count every descendant against
    // the same limits, but skip allocating its node and decoding its key.
    const keep = !topOnly || depth <= 1;
    if (opening !== '{' && opening !== '[') return keep ? { kind: 'value', raw: opening, start, end: start + opening.length, children: [] } : undefined;
    const children: JsonNode['children'] = [];
    const end = opening === '{' ? '}' : ']';
    while (next?.[0] !== end) {
      const token = opening === '{' ? take()[0] : undefined;
      if (opening === '{') take();
      const node = parse(depth + 1);
      if (node) children.push({ key: token === undefined ? String(children.length) : JSON.parse(token) as string, node });
      if (next?.[0] === ',') take();
    }
    const closing = take();
    if (!keep) return;
    return { kind: opening === '{' ? 'object' : 'array', raw: text.slice(start, closing.index! + 1), start, end: closing.index! + 1, children };
  }
  return parse(0)!;
}

// Visit values in source order. Unmodified scalars keep their spelling and precision.
export function rewriteScalars(text: string, root: JsonNode, rewrite: (node: JsonNode, key: string) => string | undefined) {
  let cursor = 0;
  const chunks: string[] = [];
  function visit(node: JsonNode, field: string) {
    if (node.kind === 'value') {
      const next = rewrite(node, field);
      if (next !== undefined && next !== node.raw) {
        chunks.push(text.slice(cursor, node.start), next);
        cursor = node.end;
      }
    } else for (const { key, node: child } of node.children) visit(child, node.kind === 'array' ? field : key);
  }
  visit(root, '');
  return cursor ? chunks.join('') + text.slice(cursor) : text;
}

export function jsonObjectFields(text: string, topOnly = false): Map<string, JsonNode> {
  const root = jsonTree(text, { length: 2_000_000, nodes: 100_000 }, topOnly);
  if (root.kind !== 'object') throw new Error('配置必须为 JSON 对象。');
  const fields = new Map<string, JsonNode>();
  for (const { key, node } of root.children) {
    if (fields.has(key)) throw new Error(`配置存在重复字段：${key}，请在配置 JSON 中修正。`);
    fields.set(key, node);
  }
  return fields;
}

// Editing one form field must leave every other JSON token (including large numbers) untouched.
export function patchJsonField(text: string, key: string, value: string): string {
  const source = text || '{}', fields = jsonObjectFields(source), field = fields.get(key);
  const next = JSON.stringify(value);
  if (field) return source.slice(0, field.start) + next + source.slice(field.end);
  const end = source.lastIndexOf('}');
  return source.slice(0, end) + `${fields.size ? ',' : ''}\n  ${JSON.stringify(key)}: ${next}\n` + source.slice(end);
}

export function nodePath(parent: string, key: string, array: boolean): string {
  return array ? `${parent}[${key}]` : `${parent}[${JSON.stringify(key)}]`;
}

export type DiffRow = { left: string; right: string; leftLine?: number; rightLine?: number; kind: 'same' | 'change' | 'hunk' };
export function diffRows(patch: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let leftLine = 0, rightLine = 0;
  const lines = patch.split('\n');
  for (let position = 0; position < lines.length; position++) {
    const line = lines[position];
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) { leftLine = Number(hunk[1]); rightLine = Number(hunk[2]); rows.push({ left: line, right: '', kind: 'hunk' }); }
    else if ((leftLine || rightLine) && (line.startsWith('-') || line.startsWith('+'))) {
      const removed: string[] = [], added: string[] = [];
      while (position < lines.length && /^[+-]/.test(lines[position])) {
        const current = lines[position++];
        (current[0] === '-' ? removed : added).push(current.slice(1));
      }
      position--;
      for (let index = 0; index < Math.max(removed.length, added.length); index++) rows.push({ left: removed[index] ?? '', right: added[index] ?? '', leftLine: index < removed.length ? leftLine++ : undefined, rightLine: index < added.length ? rightLine++ : undefined, kind: 'change' });
    } else if (leftLine && line.startsWith(' ')) rows.push({ left: line.slice(1), right: line.slice(1), leftLine: leftLine++, rightLine: rightLine++, kind: 'same' });
  }
  return rows;
}
