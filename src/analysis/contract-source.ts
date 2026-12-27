import type { Document, LineCounter } from 'yaml';

export const isOperation = (key: string) => /^(get|post|put|delete|options|patch|head|trace)$/.test(key);
type Key = { start: number; end: number; line: number };
export type ContractSource = {
  version: string;
  format: string;
  count: number;
  first?: string;
  operations: Map<string, Key>;
  paths: Map<string, Key>;
  root?: Key;
};
export type ContractIssue = { title: string; path: string; removed: boolean; issues: string[]; line: number };
export type ContractSummary = { left: ContractSource; right: ContractSource; changes: ContractIssue[]; added: string[] };

export async function contractSource(
  source: string,
  doc: Document,
  lines: LineCounter,
  data: { openapi: string; paths: Record<string, unknown> },
) {
  const { isMap, isScalar } = await import('yaml');
  const { openapi, paths } = data;
  const operations = new Map<string, Key>();
  const keys = new Map<string, Key>();
  const names: string[] = [];
  for (const [path, item] of Object.entries(paths)) {
    if (!item || typeof item !== 'object') continue;
    for (const method of Object.keys(item).filter(isOperation)) names.push(method.toUpperCase() + ' ' + path);
  }
  function position(node: unknown) {
    if (!isScalar(node) || !node.range) return;
    const [start, end] = node.range;
    return { start, end, line: lines.linePos(start).line };
  }
  const root = isMap(doc.contents)
    ? doc.contents.items.find((item) => isScalar(item.key) && item.key.value === 'paths')
    : undefined;
  if (isMap(root?.value))
    for (const entry of root.value.items) {
      if (!isScalar(entry.key)) continue;
      const path = String(entry.key.value);
      const pos = position(entry.key);
      if (pos) keys.set(path, pos);
      if (isMap(entry.value))
        for (const pair of entry.value.items) {
          if (!isScalar(pair.key)) continue;
          const method = String(pair.key.value);
          const key = position(pair.key);
          if (key && isOperation(method)) operations.set(method.toUpperCase() + ' ' + path, key);
        }
    }
  const summary: ContractSource = {
    version: String(openapi),
    format: contractFormat(source),
    count: names.length,
    first: names[0],
    operations,
    paths: keys,
    root: position(root?.key),
  };
  return { summary, names };
}
export function contractFormat(input: string) {
  if (!input.trim()) return '';
  if (input.trimStart().startsWith('{')) {
    try {
      JSON.parse(input);
      return 'JSON';
    } catch {
      /* YAML supports a flow mapping, too. */
    }
  }
  return 'YAML';
}
