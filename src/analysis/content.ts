import { csv } from './csv';
import type { Opt } from './tabular';
export type DesignToken = { path: string[]; name: string; value: string; references: string[] };
export function tokens(input: string, o: Opt, items?: DesignToken[]) {
  const out: Record<string, string> = Object.create(null);
  const clean = (x: string) =>
    x
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\d_-]+/gu, '-');
  const links = new Map<string, string[]>();
  function walk(value: unknown, path: string[]) {
    const obj = value as Record<string, unknown>;
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      if ('$value' in obj) return walk(obj.$value, path);
      if (typeof obj.value === 'number' && typeof obj.unit === 'string')
        return walk(obj.value + obj.unit, path);
      for (const [k, v] of Object.entries(obj)) if (!k.startsWith('$')) walk(v, [...path, k]);
      return;
    }
    if (!path.length || (typeof value !== 'string' && typeof value !== 'number'))
      throw Error('不支持的令牌：' + path.join('.'));
    const key = '--' + path.map(clean).join('-');
    if (key in out) throw Error('变量名称冲突：' + key);
    const targets: string[] = [];
    out[key] = String(value).replace(/\{([^{}]+)\}/gu, (_, name: string) => {
      const target = '--' + name.split('.').map(clean).join('-');
      targets.push(target);
      return 'var(' + target + ')';
    });
    if (targets.length) links.set(key, targets);
    items?.push({ path, name: key, value: out[key], references: targets });
  }
  walk(JSON.parse(input), []);
  const checked = new Set<string>(), active = new Set<string>();
  function validate(key: string) {
    if (checked.has(key)) return;
    if (!Object.hasOwn(out, key) || active.has(key)) {
      const type = active.has(key) ? '循环引用' : '引用不存在';
      throw Error(type + '：' + [...active, key].join(' → '));
    }
    if (active.size >= 256) throw Error('令牌引用链超过 256 层');
    active.add(key);
    for (const target of links.get(key) ?? []) validate(target);
    active.delete(key);
    checked.add(key);
  }
  for (const key of links.keys()) validate(key);
  return o.format === 'json'
    ? JSON.stringify(out, null, 2)
    : ':root {\n' +
        Object.entries(out)
          .map(([k, v]) => '  ' + k + ': ' + v + ';')
          .join('\n') +
        '\n}';
}
function flat(value: unknown, path: (string | number)[] = [], result = new Map<string, unknown>()) {
  if (Array.isArray(value) && value.length) value.forEach((v, i) => flat(v, [...path, i], result));
  else if (value && typeof value === 'object' && Object.keys(value).length)
    for (const [key, v] of Object.entries(value)) flat(v, [...path, key], result);
  else result.set(JSON.stringify(path), value);
  return result;
}
export async function locale(input: string, o: Opt) {
  return csv(await localeRows(input, o));
}
export async function localeRows(input: string, o: Opt) {
  const { parse } = await import('@formatjs/icu-messageformat-parser');
  const signatures = new Map<string, string>();
  const args = (s: string) => {
    const cached = signatures.get(s);
    if (cached !== undefined) return cached;
    const out = new Set<string>();
    const walk = (nodes: ReturnType<typeof parse>) => {
      for (const node of nodes) {
        if (node.type > 0 && 'value' in node) out.add(node.value + ':' + node.type);
        if ('options' in node) Object.values(node.options).forEach((x) => walk(x.value));
        if ('children' in node) walk(node.children);
      }
    };
    walk(parse(s, { ignoreTag: true }));
    const signature = [...out].sort().join(', ');
    signatures.set(s, signature);
    return signature;
  };
  const a = flat(JSON.parse(input)),
    b = flat(JSON.parse(o.target)),
    rows: unknown[][] = [['键路径', '问题', '原文', '译文']];
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(k),
      y = b.get(k),
      type = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
    let issue = !a.has(k) ? '多余键' : !b.has(k) ? '缺失键' : type(x) !== type(y) ? '类型变化' : '';
    if (!issue && typeof x === 'string' && typeof y === 'string') {
      let side = '原文';
      try {
        const before = args(x);
        side = '译文';
        const after = args(y);
        if (before !== after) issue = 'ICU 参数不一致：' + before + ' → ' + after;
      } catch (e) {
        issue = 'ICU 语法错误：' + side + ' ' + (e as Error).message;
      }
    }
    if (issue) {
      const path = (JSON.parse(k) as (string | number)[]).map((part, i) =>
        typeof part === 'number' || !part || /[.\[\]"\\]/.test(part)
          ? '[' + JSON.stringify(part) + ']' : (i ? '.' : '') + part).join('');
      rows.push([path, issue, JSON.stringify(x), JSON.stringify(y)]);
    }
  }
  return rows;
}
export function markdown(input: string) {
  const headings = new Map<string, number>(),
    anchors = new Set<string>(),
    links: [number, string][] = [],
    rows: unknown[][] = [['行', '问题', '详情']];
  const lines = input.split(/\r?\n/);
  let fence = '', fenceLine = 0,
    level = 0,
    cols = 0;
  const cells = (s: string) =>
    s
      .trim()
      .replace(/^\||\|$/g, '')
      .split(/(?<!\\)\|/).length;
  lines.forEach((line, i) => {
    const marker = /^\s{0,3}(\x60{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      cols = 0;
      if (!fence) { fence = marker; fenceLine = i + 1; }
      else if (marker.startsWith(fence) && line.trim() === marker) fence = '';
      return;
    }
    if (fence) return;
    const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const n = heading[1].length,
        title = heading[2];
      if (level && n > level + 1) rows.push([i + 1, '标题跳级', 'H' + level + ' → H' + n]);
      level = n;
      const slug = title
          .toLowerCase()
          .replace(/[^\p{L}\p{N}\s_-]/gu, '')
          .replace(/\s/g, '-'),
        cnt = headings.get(slug) ?? 0;
      if (cnt) rows.push([i + 1, '重复标题', title]);
      let suffix = cnt;
      while (anchors.has(suffix ? slug + '-' + suffix : slug)) suffix++;
      anchors.add(suffix ? slug + '-' + suffix : slug);
      headings.set(slug, suffix + 1);
    }
    for (const m of line.matchAll(/\[[^\]]*\]\(#([^)]+)\)/g)) links.push([i + 1, m[1]]);
    if (/^\s*\|?\s*:?-{3,}:?\s*\|/.test(line)) {
      cols = cells(line);
      if (i > 0 && cells(lines[i - 1]) !== cols) rows.push([i, '表头列数异常', '分隔行有 ' + cols + ' 列']);
    } else if (cols && line.includes('|')) {
      if (cells(line) !== cols) rows.push([i + 1, '表格列数异常', cells(line) + ' / ' + cols]);
    } else cols = 0;
  });
  if (fence) rows.push([fenceLine, '代码围栏未闭合', fence]);
  for (const [line, link] of links) {
    let id = link;
    try {
      id = decodeURIComponent(link);
    } catch {
      /* invalid anchor */
    }
    if (!anchors.has(id)) rows.push([line, '无效页内锚点', '#' + link]);
  }
  return csv(rows);
}
export type SyntaxRange = {start:number;end:number;type:string};
export type SyntaxMatch = SyntaxRange & {line:number;column:number;bindings:(SyntaxRange & {name:string})[]};
export async function astSearch(input: string, o: Opt, hits?:SyntaxMatch[]) {
  const { parse } = await import('@babel/parser'),
    opts = { sourceType: 'unambiguous', plugins: ['typescript', 'jsx'] } as const;
  const ast = (s: string) => parse(s, { ...opts, plugins: [...opts.plugins] });
  const tree = ast(input),
    pattern = ast(o.pattern).program.body;
  if (pattern.length > 1) {
    const loc = pattern[1].loc?.start;
    throw Error('仅接受一个表达式或语句，多余语句在第 ' + loc?.line + ' 行第 ' + ((loc?.column ?? 0) + 1) + ' 列');
  }
  if (pattern.length !== 1) throw Error('请输入一个表达式或语句作为模板');
  const template = pattern[0].type === 'ExpressionStatement' ? pattern[0].expression : pattern[0];
  type Node = Record<string, unknown>;
  const ignore = new Set([
    'start',
    'end',
    'loc',
    'extra',
    'leadingComments',
    'trailingComments',
    'innerComments',
    'comments',
    'errors',
    'tokens',
  ]);
  function matches(p: unknown, v: unknown, captures: Map<string, unknown>, variables = true): boolean {
    if (p === null || typeof p !== 'object') return p === v;
    if (!v || typeof v !== 'object') return false;
    if (Array.isArray(p))
      return (
        Array.isArray(v) && p.length === v.length && p.every((n, i) => matches(n, v[i], captures, variables))
      );
    const node = p as Node;
    if (
      variables &&
      node.type === 'Identifier' &&
      typeof node.name === 'string' &&
      /^\$\w+$/.test(node.name)
    ) {
      if (captures.has(node.name)) return matches(captures.get(node.name), v, captures, false);
      captures.set(node.name, v);
      return true;
    }
    return Object.keys(node).every(
      (k) => ignore.has(k) || matches(node[k], (v as Node)[k], captures, variables),
    );
  }
  const rows: unknown[][] = [['行', '列', '匹配代码', '捕获']];
  const wildcard = template.type === 'Identifier' && /^\$\w+$/.test(template.name);
  let remaining = 8_000_000;
  const range=(node:Node):SyntaxRange=>({start:Number(node.start),end:Number(node.end),type:String(node.type)});
  function snippet(n: Node) {
    const from = Number(n.start), to = Number(n.end);
    if ((remaining -= to - from) < 0) throw Error('匹配片段总长度超过 800 万字符，请缩小模板或输入。');
    return input.slice(from, to);
  }
  function visit(value: unknown) {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    const node = value as Node;
    const captures = (wildcard ? typeof node.type === 'string' : node.type === template.type)
      ? new Map<string, unknown>() : null;
    if (captures && matches(template, node, captures)) {
      const loc = node.loc as { start: { line: number; column: number } };
      hits?.push({
        ...range(node), line:loc.start.line, column:loc.start.column + 1,
        bindings:[...captures].map(([name, value])=>({name,...range(value as Node)}))
      });
      rows.push([
        loc.start.line,
        loc.start.column + 1,
        snippet(node),
        [...captures].map(([k, v]) => k + ' = ' + snippet(v as Node)).join('\n'),
      ]);
    }
    for (const [k, v] of Object.entries(node)) if (!ignore.has(k)) visit(v);
  }
  visit(tree.program);
  return csv(rows);
}
