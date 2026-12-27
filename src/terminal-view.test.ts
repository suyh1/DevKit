import type { IBufferLine, Terminal } from '@xterm/xterm';
import { expect, it, vi } from 'vitest';
import { textCells, terminalView } from './terminal-view';

function sample(chars: string[], widths: number[]) {
  return {
    length: chars.length,
    getCell: (i: number) => ({ getChars: () => chars[i], getWidth: () => widths[i] }),
    translateToString: () => chars.join(''),
  } as unknown as IBufferLine;
}
it('maps UTF-16 string ranges to terminal cells, including joined marks, CJK and blank columns', () => {
  const line = sample(['中', '', '文', '', '', 'e\u0301', 'A', 'B'], [2, 0, 2, 0, 1, 1, 1, 1]);
  expect(textCells(line, 0, 2)).toEqual({ column: 0, length: 4 });
  expect(textCells(line, 4, 1)).toEqual({ column: 5, length: 1 });
  expect(textCells(line, 5, 2)).toEqual({ column: 6, length: 2 });
  expect(textCells(line, 10, 2)).toBeUndefined();
  expect(textCells(line, -1, 2)).toBeUndefined();
});
it('limits a sample tool to a read-only view, marks visible rows only and disposes its layer', () => {
  const marker = { dispose: vi.fn() },
    layer = { dispose: vi.fn() };
  const active = { length: 3, viewportY: 1, baseY: 2, cursorY: 0, type: 'normal', getLine: () => sample(['a', 'b'], [1, 1]) };
  const terminal = {
    rows: 1,
    buffer: { active },
    registerMarker: vi.fn(() => marker),
    registerDecoration: vi.fn(() => layer),
    select: vi.fn(),
    focus: vi.fn(),
    scrollToLine: vi.fn(),
    write: vi.fn(),
  } as unknown as Terminal;
  const sampleTool = terminalView(() => terminal, vi.fn());
  expect(sampleTool.view.lines()).toEqual(['ab', 'ab', 'ab']);
  expect(sampleTool.view).not.toHaveProperty('write');
  sampleTool.view.mark([0, 1, 2].map((row) => ({ row, column: 0, length: 1 })));
  expect(terminal.registerMarker).toHaveBeenCalledWith(-1);
  expect(terminal.registerDecoration).toHaveBeenCalledTimes(1);
  sampleTool.view.reveal(0, 1, 1);
  expect(terminal.select).toHaveBeenCalledWith(1, 0, 1);
  sampleTool.dispose();
  expect(marker.dispose).toHaveBeenCalledOnce();
  expect(layer.dispose).toHaveBeenCalledOnce();
});
