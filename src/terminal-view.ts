import type { IBufferLine, IDisposable, Terminal } from '@xterm/xterm';

export type TerminalMark = { row: number; column: number; length: number; active?: boolean };

// A string offset in a translated line is not necessarily a cell index.
// Consult xterm for joined graphemes, empty cells and full-width characters.
export function textCells(line: Pick<IBufferLine, 'length' | 'getCell'>, column: number, length: number) {
  if (!Number.isSafeInteger(column) || column < 0 || !Number.isSafeInteger(length) || length < 1) return;
  let offset = 0,
    start = -1,
    end = 0;
  for (let x = 0; x < line.length && offset < column + length; x++) {
    const cell = line.getCell(x);
    if (!cell || !cell.getWidth()) continue;
    offset += cell.getChars().length || 1;
    if (offset <= column) continue;
    if (start < 0) start = x;
    end = x + cell.getWidth();
  }
  if (start >= 0 && end > start) return { column: start, length: end - start };
}

// Each toolbar gets its own disposable visual layer. No terminal object,
// connector, credentials or input channel crosses the component boundary.
export function terminalView(current: () => Terminal | null, hint: (text: string) => void) {
  let rendered: IDisposable[] = [];
  const clear = () => {
    for (const item of rendered) item.dispose();
    rendered = [];
  };
  let marks: TerminalMark[] = [];
  function draw() {
    clear();
    const terminal = current();
    if (!terminal || !marks.length) return;
    const buffer = terminal.buffer.active;
    if (buffer.type !== 'normal') return;
    const cursor = buffer.baseY + buffer.cursorY;
    for (const mark of marks) {
      if (!Number.isInteger(mark.row) || mark.row < buffer.viewportY || mark.row >= buffer.viewportY + terminal.rows) continue;
      const line = buffer.getLine(mark.row);
      const range = line && textCells(line, mark.column, mark.length);
      if (!range) continue;
      const marker = terminal.registerMarker(mark.row - cursor);
      if (!marker) continue;
      rendered.push(marker);
      const layer = terminal.registerDecoration({
        marker,
        x: range.column,
        width: range.length,
        layer: 'top',
        backgroundColor: mark.active ? '#ffd56c' : '#455b79',
        foregroundColor: mark.active ? '#152139' : '#ffffff',
      });
      if (layer) rendered.push(layer);
    }
  }
  const view = {
    lines: () => {
      const buffer = current()?.buffer.active;
      return buffer ? Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true) ?? '') : [];
    },
    reveal(row: number, column: number, length: number) {
      const terminal = current();
      if (!terminal || !Number.isInteger(row) || row < 0 || row >= terminal.buffer.active.length) return;
      if (row < terminal.buffer.active.viewportY || row >= terminal.buffer.active.viewportY + terminal.rows)
        terminal.scrollToLine(Math.max(0, row - Math.floor(terminal.rows / 2)));
      terminal.select(column, row, length);
    },
    focus: () => current()?.focus(),
    hint,
    mark(ranges: TerminalMark[]) {
      if (!Array.isArray(ranges)) return;
      marks = ranges.slice(0, current()?.buffer.active.length ?? 0);
      draw();
    },
    cells(row: number, column: number, length: number) {
      const line = current()?.buffer.active.getLine(row);
      return line && textCells(line, column, length);
    },
    watch(changed: () => void) {
      const terminal = current();
      if (!terminal) return () => {};
      let timer: ReturnType<typeof setTimeout> | undefined;
      const refresh = () => {
        if (timer === undefined)
          timer = setTimeout(() => {
            timer = undefined;
            changed();
          }, 120);
      };
      const changes = [terminal.onScroll(draw), terminal.onWriteParsed(refresh), terminal.onResize(refresh)];
      return () => {
        clearTimeout(timer);
        for (const item of changes) item.dispose();
        clear();
      };
    },
  };
  return {
    view,
    dispose: () => {
      marks = [];
      clear();
    },
  };
}
