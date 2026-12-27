import type { Node } from 'yaml';

type Position = { line: number; raw: string };
export type Locations = Map<string, Position>;
export type SpringLocations = { base: Locations; profile: Locations; env: Locations };

async function yamlPositions(source: string) {
  const items: Locations = new Map();
  if (!source.trim()) return items;
  const { parseDocument, LineCounter, isMap, isSeq, isScalar, isNode } = await import('yaml');
  const lineCounter = new LineCounter();
  const doc = parseDocument(source, { lineCounter });
  if (doc.errors.length) return items;
  function walk(node: Node | null, key: string, position?: number) {
    if (isMap(node)) {
      for (const pair of node.items) {
        if (!isScalar(pair.key)) continue;
        const part = String(pair.key.value);
        walk(isNode(pair.value) ? pair.value : null, key ? key + '.' + part : part, pair.key.range?.[0]);
      }
    } else if (isSeq(node)) {
      node.items.forEach((child, i) => walk(isNode(child) ? child : null, key + '[' + i + ']'));
    } else if (key) {
      const start = node?.range?.[0] ?? position;
      if (start !== undefined)
        items.set(key, {
          line: lineCounter.linePos(position ?? start).line,
          raw: source.slice(start, node?.range?.[1] ?? start),
        });
    }
  }
  walk(doc.contents, '');
  return items;
}

export async function springLocations(input: string, target: string, env: string): Promise<SpringLocations> {
  const [base, profile] = await Promise.all([yamlPositions(input), yamlPositions(target)]);
  const variables: Locations = new Map();
  env.split(/\r?\n/).forEach((line, index) => {
    for (const part of line.split(/,(?=\s*[A-Za-z_][A-Za-z0-9_]*\s*=)/)) {
      const value = part.trim();
      const at = value.indexOf('=');
      if (at > 0) variables.set(value.slice(0, at).trim(), { line: index + 1, raw: value.slice(at + 1) });
    }
  });
  return { base, profile, env: variables };
}

export type SpringLayer = {
  label: string;
  side: 'input' | 'target' | 'env';
  value: string;
  at?: Position;
  name: string;
};
export function springLayers(row: string[], positions?: SpringLocations) {
  const [key, , effective, base, profile, env] = row;
  const variable = key
    .toUpperCase()
    .replace(/-/g, '')
    .replace(/[.[\]]+/g, '_')
    .replace(/_$/, '');
  const envName = positions?.env.has(variable)
    ? variable
    : (Array.from(positions?.env.keys() ?? []).find((s) => s.toLowerCase().replace(/_/g, '.') === key) ?? variable);
  const layers: SpringLayer[] = [
    { label: '基础', side: 'input', at: positions?.base.get(key), value: base, name: '基础 YAML' },
    { label: 'Profile', side: 'target', at: positions?.profile.get(key), value: profile, name: 'Profile YAML' },
    { label: '环境变量', side: 'env', at: positions?.env.get(envName), value: env, name: envName },
  ];
  return layers.filter((layer) => layer.value !== '' || layer.label === effective || layer.at);
}
