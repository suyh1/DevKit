import { jsonTree, nodePath, type JsonNode } from './result-model';

export function readJsonPreview(text: string, limits?: { length: number; nodes: number }) {
  try { return jsonTree(text, limits); }
  catch { return null; }
}

export function fieldPath(parent: string, key: string, array = false) {
  return !array && /^[A-Za-z_$][\w$]*$/.test(key) ? parent + '.' + key : nodePath(parent, key, array);
}

export type ViewRow = {
  node: JsonNode; key: string; path: string; depth: number; parent: ViewRow | null;
};

export function indexJson(root: JsonNode) {
  const rows: ViewRow[] = [];
  function visit(row: ViewRow) {
    rows.push(row);
    for (const { key, node } of row.node.children) {
      visit({ node, key, parent: row, depth: row.depth + 1, path: fieldPath(row.path, key, row.node.kind === 'array') });
    }
  }
  visit({ node: root, key: '$', path: '$', depth: 0, parent: null });
  return rows;
}

export function initialExpansion(root: JsonNode) {
  const expanded = new Set<number>();
  let room = 19;
  const pending = [root];
  for (const node of pending) {
    if (!node.children.length || node.children.length > room || (node !== root && node.kind === 'array')) continue;
    expanded.add(node.start);
    room -= node.children.length;
    pending.push(...node.children.map(child => child.node));
  }
  return expanded;
}

export function matchingRows(rows: ViewRow[], query: string) {
  const matches = new Set<number>();
  for (const row of rows) {
    if (!row.key.toLowerCase().includes(query) &&
        !(row.node.kind === 'value' && row.node.raw.toLowerCase().includes(query))) continue;
    for (let ancestor: ViewRow | null = row; ancestor && !matches.has(ancestor.node.start); ancestor = ancestor.parent) {
      matches.add(ancestor.node.start);
    }
  }
  return matches;
}
