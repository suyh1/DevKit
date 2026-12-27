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

/** Select the closest existing value. Missing properties resolve to their
 * parent, and duplicate object members never silently select a sibling. */
export function jsonPointerSelection(root: JsonNode, pointer: string) {
  let current = root;
  const open = new Set<number>();
  if (pointer && pointer.startsWith('/')) {
    for (const token of pointer.slice(1).split('/')) {
      const name = token.replaceAll('~1', '/').replaceAll('~0', '~');
      const children = current.children.filter(child => child.key === name);
      open.add(current.start);
      if (children.length !== 1) break;
      current = children[0].node;
    }
  }
  return { start: current.start, open };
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

// Filter the entire index before paging. A child on another page still knows
// its original parent, path and offset, even for duplicate keys.
export function visibleJsonRows(rows: ViewRow[], open: ReadonlySet<number>, query: string) {
  if (query) {
    const matches = matchingRows(rows, query);
    return rows.filter(row => matches.has(row.node.start));
  }
  const shown = new Set<number>();
  return rows.filter(row => {
    if (row.parent && !shown.has(row.parent.node.start)) return false;
    if (open.has(row.node.start)) shown.add(row.node.start);
    return true;
  });
}

// The root is displayed on the first page in addition to its 100 rows, so a
// flat array's page boundaries match its indices even at exact multiples.
const treePageSize = 100;
export const treePageStart = (page: number) => page === 0 ? 0 : page * treePageSize + 1;

export function jsonTreePage(visible: ViewRow[], selected: number) {
  const index = Math.max(0, visible.findIndex(row => row.node.start === selected));
  const pages = Math.max(1, Math.ceil((visible.length - 1) / treePageSize));
  const page = Math.floor(Math.max(0, index - 1) / treePageSize);
  const start = treePageStart(page);
  return { page, pages, start, active: visible[index], items: visible.slice(start, treePageStart(page + 1)) };
}

// The editor uses the row ordinal as well as the display path. Identical
// object keys may have different source locations and original number tokens.
export type JsonSelection = { node: JsonNode; key: string; path: string; index: number; pointer: string };
export function inspectRow(row: ViewRow, index: number): JsonSelection {
  const parts: string[] = [];
  for (let step: ViewRow | null = row; step?.parent; step=step.parent) {
    parts.push(step.key.replaceAll('~','~0').replaceAll('/','~1'));
  }
  return { node:row.node, key:row.key, path:row.path, index, pointer:parts.reverse().map(v=>'/'+v).join('') };
}
export function inspectionStart(node:JsonNode, selected?: ViewRow) {
  const open = new Set([node.start]);
  if (selected) {
    for (let parent = selected.parent; parent; parent = parent.parent) open.add(parent.node.start);
    return { start: selected.node.start, open };
  }
  const array = node.children.find(child=>child.node.kind==='array'&&child.node.children.length>0&&child.node.children.length<=10)?.node;
  if (array) open.add(array.start);
  return { start: (array??node.children[0]?.node??node).start, open };
}
export function findValueRow(rows:ViewRow[],offset:number){
  let left=0,right=rows.length;
  while(left<right){
    const mid=(left+right)>>>1;
    if(rows[mid].node.start<=offset)left=mid+1;
    else right=mid;
  }
  const current=rows[Math.max(0,left-1)];
  if(current&&offset<current.node.end&&current.node.kind==='value')return current;
  return rows[left]??current;
}
