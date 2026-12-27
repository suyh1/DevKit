import { jsonTree, type JsonNode } from '../result-model';

export function tokenSections(output: string) {
  // Parse the worker's projection without serializing claim values again.
  // Parsing the whole payload as a JS object would round numeric identifiers.
  const root = jsonTree(output, { length: 8_000_000, nodes: 200_012, depth: 101 });
  function part(name: string, kind: JsonNode['kind']) {
    const item = root.children.find(({ key }) => key === name)?.node;
    if (!item || item.kind !== kind) throw Error('请重新解码原始令牌。');
    return item;
  }
  const dates = new Map<string, string>();
  for (const { key, node } of part('dates', 'object').children) {
    if (['iat', 'nbf', 'exp'].includes(key) && node.kind === 'value' && node.raw.startsWith('"')) {
      dates.set(key, JSON.parse(node.raw));
    }
  }
  const signature = part('signature', 'value').raw;
  if (!signature.startsWith('"')) throw Error('请重新解码原始令牌。');
  return {
    header: part('header', 'object'),
    payload: part('payload', 'object'),
    dates,
    signature: JSON.parse(signature) as string,
  };
}

export function tokenRows(node: JsonNode, query: string, dates?: Map<string, string>) {
  return node.children
    .map(({ key, node }, i) => {
      const raw = node.raw;
      const literal = node.kind === 'value' && raw.startsWith('"') ? (JSON.parse(raw) as string) : undefined;
      const display =
        literal && literal.trim() === literal && !/[\u0000-\u001f]/u.test(literal) ? literal : raw;
      return { key, index: i + 1, display, raw, when: dates?.get(key) };
    })
    .filter(
      ({ key, display, raw, when }) =>
        !query || [key, display, raw, when].some((value) => value?.toLowerCase().includes(query)),
    );
}
