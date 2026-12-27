// CodeMirror's document positions are UTF-16 offsets. Track CRLF as one line
// ending when indexing the original imported text.
export function lineIndex(text: string) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\r' && text[i + 1] === '\n') i++;
    if (text[i] === '\n' || text[i] === '\r') starts.push(i + 1);
  }
  function line(at: number) {
    let a = 0,
      b = starts.length;
    while (a < b) {
      const n = (a + b) >>> 1;
      if (starts[n] <= at) a = n + 1;
      else b = n;
    }
    return Math.max(a, 1);
  }
  return { line, starts };
}

export function shortPath(path: string) {
  return path.replace(/\["([A-Za-z_$][\w$]*)"\]/g, '.$1');
}

// Center an explicit document location within its own editor. At the start
// of a wrapped line, reserve space for the whole line when it fits.
export function locationScroll(
  panel: Pick<HTMLElement, 'scrollHeight' | 'clientHeight'>,
  row: { from: number; height: number },
  anchor: number,
) {
  if (panel.scrollHeight <= panel.clientHeight) return { y: 'nearest' } as const;
  if (anchor !== row.from) return { y: 'center' } as const;
  return { y: 'start', yMargin: Math.max(0, (panel.clientHeight - row.height) / 2) } as const;
}
