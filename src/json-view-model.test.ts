import { expect, it } from 'vitest';
import { jsonTree } from './result-model';
import { inspectRow, inspectionStart, findValueRow, indexJson, initialExpansion, jsonPointerSelection, jsonTreePage, matchingRows, readJsonPreview, treePageStart, visibleJsonRows } from './json-view-model';
import { jsonMap } from './analysis/tabular';

it('restores a selected child before displaying a remounted inspection tree', () => {
  const tree = jsonTree('{"id":1,"items":[{"name":"first"},{"name":"second"}]}');
  const rows = indexJson(tree);
  const selected = rows.at(-1)!;
  const initial = inspectionStart(tree, selected);
  const shown = visibleJsonRows(rows, initial.open, '');
  expect(jsonTreePage(shown, initial.start).active).toBe(selected);
  expect(selected.path).toBe('$.items[1].name');
});

it('keeps source offsets, paths and identical keys distinct when finding a nested value', () => {
  const text = '{"x.y":[{"id":6432738691796608475,"id":1e+09,"中文":null}]}';
  const rows = indexJson(jsonTree(text));
  expect(rows.filter(row => row.key === 'id').map(row => text.slice(row.node.start, row.node.end)))
    .toEqual(['6432738691796608475', '1e+09']);
  const found = matchingRows(rows, '1e+09');
  expect(rows.filter(row => found.has(row.node.start)).map(row => row.path))
    .toEqual(['$', '$["x.y"]', '$["x.y"][0]', '$["x.y"][0].id']);
  expect(readJsonPreview(text.slice(0, -1))).toBeNull();
});

it('opens small wrappers within a twenty-row budget and leaves large arrays collapsed', () => {
  const tree = jsonTree(JSON.stringify({ data: { record: { title: '订单' } }, items: Array(1000).fill('值') }));
  const rows = indexJson(tree);
  const open = initialExpansion(tree);
  expect(rows.filter(row => open.has(row.node.start)).map(row => row.key)).toEqual(['$', 'data', 'record']);
  expect(initialExpansion(tree.children[1].node).size).toBe(0);
});

it.each([0, 30, 99, 100, 101, 1000, 6000, 7999])('pages %i array entries without losing the root or the last value', count => {
  const root = jsonTree(JSON.stringify(Array.from({ length: count }, (_, i) => i)));
  const rows = indexJson(root);
  expect(visibleJsonRows(rows, initialExpansion(root), '')).toHaveLength(1);
  const visible = visibleJsonRows(rows, new Set([root.start]), '');
  const pages = Math.max(1, Math.ceil(count / 100));
  const offsets: number[] = [];
  for (let page = 0; page < pages; page++) {
    const first = visible[treePageStart(page)];
    const view = jsonTreePage(visible, first.node.start);
    expect(view.page).toBe(page);
    expect(view.pages).toBe(pages);
    expect(view.active).toBe(first);
    expect(view.items.length).toBeLessThanOrEqual(page ? 100 : 101);
    offsets.push(...view.items.map(row => row.node.start));
  }
  expect(offsets).toEqual(rows.map(row => row.node.start));
  const last = jsonTreePage(visible, rows.at(-1)!.node.start);
  expect(last.active.path).toBe(count ? `$[${count - 1}]` : '$');
  expect(last.page).toBe(pages - 1);
});

it('preserves cross-page ancestry, duplicate offsets and raw tokens through filtering and folding', () => {
  const root = jsonTree('[' + '0,'.repeat(99) + '{"child":9007199254740993,"child":1e+09}]');
  const rows = indexJson(root);
  const parent = rows[100];
  const last = rows.at(-1)!;
  const open = new Set([root.start, parent.node.start]);
  const expanded = visibleJsonRows(rows, open, '');
  expect(jsonTreePage(expanded, parent.node.start).page).toBe(0);
  const second = jsonTreePage(expanded, last.node.start);
  expect(second.page).toBe(1);
  expect(second.items.map(row => row.node.raw)).toEqual(['9007199254740993', '1e+09']);
  expect(second.active.parent).toBe(parent);
  expect(second.active.path).toBe('$[99].child');
  open.delete(parent.node.start);
  const collapsed = visibleJsonRows(rows, open, '');
  expect(jsonTreePage(collapsed, parent.node.start).pages).toBe(1);
  expect(visibleJsonRows(rows, open, '1e+09').map(row => row.path)).toEqual(['$', '$[99]', '$[99].child']);
  expect(visibleJsonRows(rows, open, 'child')).toHaveLength(4);
  expect(visibleJsonRows(rows, open, 'missing')).toEqual([]);
  expect(visibleJsonRows(rows, open, '')).toEqual(collapsed);
});

it('preserves numeric tokens in mapping results as well as in the selected field preview', () => {
  const out = jsonMap('{"orders":[{"id":6432738691796608475},{"id":1e+09}]}', { mapping: '{"data.ids":"orders[].id"}' });
  expect(out).toContain('6432738691796608475');
  expect(out).toContain('1e+09');
});

it('applies the tree depth budget to viewing while preserving deeply nested mapped values', () => {
  const nested = '['.repeat(110) + '42' + ']'.repeat(110);
  const input = '{"data":' + nested + '}';
  expect(readJsonPreview(input)).toBeNull();
  expect(JSON.parse(jsonMap(input, { mapping: '{"deep":"data"}' })).deep).toEqual(JSON.parse(nested));
});

it('opens the parent chain for response validation paths without guessing duplicate fields', () => {
  const root = jsonTree('{"list":[{"a/b":{"~name":5},"id":1,"id":2}]}');
  const rows = indexJson(root);
  const pick = (pointer: string) => {
    const chosen = jsonPointerSelection(root, pointer);
    return visibleJsonRows(rows, chosen.open, '').find(row => row.node.start === chosen.start)?.path;
  };
  expect(pick('/list/0/a~1b/~0name')).toBe('$' + '.list[0]["a/b"]["~name"]');
  expect(pick('/list/0/id')).toBe('$.list[0]');
  expect(pick('/list/0/missing')).toBe('$.list[0]');
  expect(pick('')).toBe('$');
});

it('links exact tokens to the correct occurrence and escapes individual pointer segments', () => {
  const text = '{"a/b~":[{"id":1,"id":9007199254740993}],"b":0}';
  const node = jsonTree(text);
  const rows = indexJson(node);
  const {start, open} = inspectionStart(node);
  expect(start).toBe(text.indexOf('['));
  expect(open.has(start)).toBe(true);
  const match = findValueRow(rows, text.indexOf('9007') + 2);
  expect(match.node.raw).toBe('9007199254740993');
  expect(inspectRow(match, rows.indexOf(match))).toMatchObject({pointer:'/a~1b~0/0/id', index:4});
  expect(inspectRow(rows[0],0).pointer).toBe('');
});

it('starts a single-key JSON tree on the only child without opening large arrays', () => {
  const root = jsonTree('{"offline":true}');
  expect(inspectionStart(root)).toEqual({start:root.children[0].node.start,open:new Set([root.start])});
  const withList = jsonTree(JSON.stringify({items:Array(11).fill(true)}));
  expect([...inspectionStart(withList).open]).toEqual([withList.start]);
});
