import type { Opt } from './tabular';
export function readGrid(input: string, o: Opt) {
  const rows = input
    .trim()
    .split(/\r?\n/)
    .map((s) => s.trim().split(/\s+/));
  const width = rows[0].length,
    tracks = o.tracks.trim().split(/\s+/).map(Number);
  if (width !== tracks.length || tracks.some((n) => !Number.isFinite(n) || n <= 0))
    throw Error('每列需要一个大于零的宽度比例');
  const gap = Number(o.gap);
  if (!Number.isFinite(gap) || gap < 0) throw Error('间距必须为非负数');
  const bounds = new Map<string, number[]>();
  rows.forEach((row, y) => {
    if (row.length !== width) throw Error('第 ' + (y + 1) + ' 行列数不一致');
    row.forEach((name, x) => {
      if (name === '.') return;
      if (!/^[a-zA-Z_][\w-]*$/.test(name)) throw Error('区域名请使用英文标识符或 .');
      const b = bounds.get(name) ?? [x, y, x, y, 0];
      b[0] = Math.min(b[0], x);
      b[2] = Math.max(b[2], x);
      b[3] = y;
      b[4]++;
      bounds.set(name, b);
    });
  });
  for (const [name, [x, y, r, b, n]] of bounds)
    if ((r - x + 1) * (b - y + 1) !== n) throw Error('区域 ' + name + ' 必须为一个矩形');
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
