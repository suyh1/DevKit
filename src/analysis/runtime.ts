import { csv, type Opt } from './tabular';
export async function spring(input: string, o: Opt) {
  const { parse } = await import('yaml');
  type Source = '基础' | 'Profile' | '环境变量';
  const values = new Map<string, Partial<Record<Source, string>>>();
  const add = (path: string, source: Source, value: string) =>
    values.set(path, { ...values.get(path), [source]: value });
  function walk(node: unknown, path: string, source: Source) {
    if (node !== null && typeof node === 'object') {
      for (const [k, v] of Object.entries(node))
        walk(v, Array.isArray(node) ? path + '[' + k + ']' : path ? path + '.' + k : k, source);
    } else if (path) add(path, source, String(node ?? ''));
  }
  walk(parse(input), '', '基础');
  walk(parse(o.target), '', 'Profile');
  const env = new Map<string, string>();
  for (const line of o.env
    .split(/\r?\n|,(?=\s*[A-Za-z_][A-Za-z0-9_]*\s*=)/)
    .map((x) => x.trim())
    .filter(Boolean)) {
    const at = line.indexOf('=');
    if (at <= 0) throw Error('环境变量应为 KEY=value：' + line);
    env.set(line.slice(0, at).trim(), line.slice(at + 1));
  }
  for (const [k, v] of env) {
    const key = [...values.keys()].find(
      (name) =>
        name
          .toUpperCase()
          .replace(/-/g, '')
          .replace(/[.[\]]+/g, '_')
          .replace(/_$/, '') === k,
    );
    add(key ?? k.toLowerCase().replace(/_/g, '.'), '环境变量', v);
  }
  const raw = (k: string) => {
    const s = values.get(k);
    return env.get(k) ?? s?.环境变量 ?? s?.Profile ?? s?.基础;
  };
  const resolve = (s: string, seen: Set<string>): string =>
    s.replace(/\$\{([^}:]+)(?::([^}]*))?\}/g, (token, k: string, fallback: string | undefined) => {
      if (seen.has(k) || seen.size >= 32) return token;
      const v = raw(k) ?? fallback;
      return v === undefined ? token : resolve(v, new Set([...seen, k]));
    });
  return csv([
    ['键', '生效值', '来源', '基础 YAML', 'Profile YAML', '环境变量', '状态'],
    ...Array.from(values, ([k, v]) => {
      const text = resolve(raw(k) ?? '', new Set([k]));
      return [
        k,
        text,
        Object.keys(v).at(-1),
        v.基础,
        v.Profile,
        v.环境变量,
        text.includes('\${') ? '占位符未解析' : '已解析',
      ];
    }),
  ]);
}
