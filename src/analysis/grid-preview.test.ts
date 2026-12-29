import { expect, test } from 'vitest';
import { normalized } from '../documents/type-links';
import { grid } from './visual';
import { handleRange, moveGridLine, previewGrid } from './grid-preview';

const settings = { tracks: '1 2', gap: '12' };

test('grid links rectangles and independent empty cells to editor offsets and generated CSS', () => {
  const source = normalized('\r\n  head head\r\n  side .\r\n  side .\r\n');
  const { areas, rows } = previewGrid(source, settings).model!;
  const css = grid(source, settings).split('\n');
  expect(areas.map((a) => [source.slice(a.from, a.to), a.width, a.height])).toEqual([
    ['head', 2, 1], ['side', 1, 2], ['.', 1, 1], ['.', 1, 1],
  ]);
  expect(areas.map((a) => css[a.line - 1].trim())).toEqual([
    '.head { grid-area: head; }', '.side { grid-area: side; }', '"side ."', '"side .";',
  ]);
  expect(handleRange(rows, 0)).toEqual([2, 4]);
  expect(handleRange([rows[0]], 0)).toBeUndefined();
  expect(handleRange([['.', '.'], rows[0], rows[1], rows[2]], 0)).toEqual([3, 5]);
});

test('track motion preserves the pair and unrelated columns, including small fractional tracks', () => {
  const tracks = [1, 2, 3, 4];
  expect(moveGridLine(tracks, 1, -500)).toEqual([1, 0.01, 4.99, 4]);
  expect(moveGridLine(tracks, 1, 5)).toEqual([1, 4.99, 0.01, 4]);
  expect(moveGridLine([0.0001,0.0002], 0, 0)).toEqual([0.00003, 0.00027]);
  expect(moveGridLine(tracks, 0, NaN)).toBe(tracks);
  expect(tracks).toEqual([1, 2, 3, 4]);
});

test('large grids preview whole rows only and retain the correct declaration line', () => {
  const source = 'x . .\n'.repeat(200);
  const options = { tracks: '1 2 3', gap: '180' };
  const { model, message } = previewGrid(source, options);
  expect(model?.rows).toHaveLength(166);
  expect(model?.gap).toBe(100);
  expect(message).toContain('498');
  const css = grid(source, options).split('\n');
  expect(css[model!.areas[0].line - 1]).toBe('.x { grid-area: x; }');
  expect(css[2]).toContain('180px');
  expect(previewGrid('x', { ...options, tracks: '1 '.repeat(501) }).model).toBeUndefined();
});

test.each(['x x\nx y', 'x y\nz', 'x 0'])('rejects invalid layouts consistently with export (%s)', (input) => {
  const { model, message } = previewGrid(input, settings);
  expect(model).toBeUndefined();
  expect(() => grid(input, settings)).toThrow(message);
});

test.each([
  ['\n  head head\n  side 1', 3, 2, '1'],
  ['head head\nhead main', 2, 2, 'main'],
  ['head head\nside', 2, 2, ''],
  ['head head\nside main extra', 2, 3, 'extra'],
] as const)('points to the source cell or insertion point of an invalid grid', (input, line, col, token) => {
  const { issue, message } = previewGrid(input, settings);
  expect(message).toContain('第 ' + line + ' 行第 ' + col + ' 列');
  expect(issue?.line).toBe(line);
  expect(input.slice(issue?.from, issue?.to)).toBe(token);
  if (!token) expect(issue?.from).toEqual(input.length);
});
