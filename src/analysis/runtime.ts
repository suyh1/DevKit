import { csv, type Opt } from './tabular';
export async function spring(input: string, o: Opt) {
  const { parse } = await import('yaml');
  type Source = '基础' | 'Profile' | '环境变量';
  const values = new Map<string, Partial<Record<Source, string>>>();
  const add = (path: string, source: Source, value: string) => {
    const current = values.get(path);
    if (current && Object.hasOwn(current, source)) throw Error(source + '中同一路径重复定义：' + path);
    values.set(path, { ...current, [source]: value });
  };
  function walk(node: unknown, path: string, source: Source) {
    if (node !== null && typeof node === 'object') {
      for (const [k, v] of Object.entries(node))
        walk(v, Array.isArray(node) ? path + '[' + k + ']' : path ? path + '.' + k : k, source);
    } else if (path) add(path, source, String(node ?? ''));
  }
  walk(parse(input), '', '基础');
  walk(parse(o.target ?? ''), '', 'Profile');
  const env = new Map<string, string>();
  for (const line of (o.env ?? '')
    .split(/\r?\n|,(?=\s*[A-Za-z_][A-Za-z0-9_]*\s*=)/)
    .map((x) => x.trim())
    .filter(Boolean)) {
    const at = line.indexOf('=');
    if (at <= 0) throw Error('环境变量应为 KEY=value：' + line);
    env.set(line.slice(0, at).trim(), line.slice(at + 1));
  }
  const byEnv = new Map<string, string[]>();
  for (const path of values.keys()) {
    const name = path.toUpperCase().replace(/-/g, '').replace(/[.[\]]+/g, '_').replace(/_$/, '');
    const candidates = byEnv.get(name) || [];
    candidates.push(path);
    byEnv.set(name, candidates);
  }
  for (const [k, v] of env) {
    const candidates = byEnv.get(k);
    if (candidates && candidates.length > 1) throw Error('环境变量 ' + k + ' 对应多个路径：' + candidates.join('、'));
    add(candidates?.[0] ?? k.toLowerCase().replace(/_/g, '.'), '环境变量', v);
  }
  const raw = (k: string) => {
    const s = values.get(k);
    return env.get(k) ?? s?.环境变量 ?? s?.Profile ?? s?.基础;
  };
  let diagnostic = '', remaining = 8_000_000, steps = 200_000;
  const resolve = (s: string, seen: Set<string>): string =>
    s.replace(/\$\{([^}:]+)(?::([^}]*))?\}/g, (token, k: string, fallback: string | undefined) => {
      const v = raw(k) ?? fallback;
      if (seen.has(k) || seen.size >= 32 || v === undefined) {
        diagnostic ||= (seen.has(k) ? '循环引用' : v === undefined ? '缺少变量' : '超过嵌套限制') + '：' + [...seen, k].join(' → ');
        return token;
      }
      if (--steps < 0 || (remaining -= v.length) < 0) throw Error('占位符展开过大，请检查重复引用。');
      return resolve(v, new Set([...seen, k]));
    });
  return csv([
    ['键', '生效值', '来源', '基础 YAML', 'Profile YAML', '环境变量', '状态'],
    ...Array.from(values, ([k, v]) => {
      diagnostic = '';
      const text = resolve(raw(k) ?? '', new Set([k]));
      return [
        k,
        text,
        Object.keys(v).at(-1),
        v.基础,
        v.Profile,
        v.环境变量,
        text.includes('\${') ? '占位符未解析 ' + diagnostic : '已解析',
      ];
    }),
  ]);
}
