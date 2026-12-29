import type { Opt } from './tabular';
export class GridInputError extends Error {
  constructor(readonly line: number, readonly column: number, message: string) {
    super('第 ' + line + ' 行第 ' + column + ' 列，' + message);
  }
}
export function readGrid(input: string, o: Opt) {
  const rows = input
    .trim()
    .split(/\r?\n/)
    .map((s) => s.trim().split(/\s+/));
  const width = rows[0].length,
    tracks = o.tracks.trim().split(/\s+/).map(Number);
  const invalid = tracks.findIndex((n) => !Number.isFinite(n) || n <= 0);
  if (invalid >= 0) throw Error('第 ' + (invalid + 1) + ' 列宽度比例必须大于零');
  const firstLine = (input.slice(0, input.length - input.trimStart().length).match(/\n/g)?.length ?? 0) + 1;
  if (width !== tracks.length)
    throw new GridInputError(firstLine, Math.min(width, tracks.length) + 1, '每列需要一个大于零的宽度比例，当前有 ' + tracks.length + ' 个比例');
  const gap = Number(o.gap);
  if (!Number.isFinite(gap) || gap < 0) throw Error('间距必须为非负数');
  const bounds = new Map<string, number[]>();
  rows.forEach((row, y) => {
    if (row.length !== width) throw new GridInputError(y + firstLine, Math.min(row.length, width) + 1, '列数不一致，应有 ' + width + ' 列');
    row.forEach((name, x) => {
      if (name === '.') return;
      if (!/^[a-zA-Z_][\w-]*$/.test(name)) throw new GridInputError(y + firstLine, x + 1, '区域名请使用英文标识符或 .');
      const b = bounds.get(name) ?? [x, y, x, y, 0];
      b[0] = Math.min(b[0], x);
      b[2] = Math.max(b[2], x);
      b[3] = y;
      b[4]++;
      bounds.set(name, b);
    });
  });
  for (const [name, [x, y, r, b, n]] of bounds)
    if ((r - x + 1) * (b - y + 1) !== n) {
      for (let row = y; row <= b; row++)
        for (let col = x; col <= r; col++)
          if (rows[row][col] !== name) throw new GridInputError(row + firstLine, col + 1, '区域 ' + name + ' 必须为一个矩形');
    }
  return { rows, tracks, gap, bounds };
}

export function grid(input: string, o: Opt) {
  const { rows, tracks, gap, bounds } = readGrid(input, o);
  return (
    '.grid {\n  display: grid;\n  gap: ' +
    gap +
    'px;\n  grid-template-columns: ' +
    tracks.map((n) => n + 'fr').join(' ') +
    ';\n  grid-template-areas:\n' +
    rows.map((row) => '    "' + row.join(' ') + '"').join('\n') +
    ';\n}\n' +
    [...bounds.keys()].map((n) => '.' + n + ' { grid-area: ' + n + '; }').join('\n')
  );
}
