import { expect, it } from 'vitest';
import { jsonTree } from './result-model';
import { indexJson, initialExpansion, matchingRows, readJsonPreview } from './json-view-model';
import { jsonMap } from './analysis/tabular';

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
