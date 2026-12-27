import type { ChangeSet } from '@codemirror/state';

export function lowerBound(a: Uint32Array, value: number) {
  let lo = 0,
    hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (a[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// CodeMirror represents CRLF as a single line break. Keep file offsets intact for
// the worker, UTF-8 inspector, and copying selected text from the original source.
export function editorPositions(text: string) {
  const skipped = Uint32Array.from(text.matchAll(/\r\n/g), (match) => match.index! + 1);
  const doc = (offset: number) => offset - lowerBound(skipped, offset);
  const originals = skipped.map((at, index) => at - index);
  function source(offset: number) {
    return offset + lowerBound(originals, offset + 1);
  }
  return {
    source,
    doc,
    marks: ({ from, to }: { from: number; to: number }) => [{ from: doc(from), to: doc(to), active: true }],
  };
}

// In-place edits must not convert untouched line endings in files with mixed CRLF and LF.
export function editOriginal(text: string, changes: ChangeSet) {
  const { source } = editorPositions(text);
  const endings = text.match(/\r\n?|\n/)?.[0] ?? '\n';
  let next = '',
    at = 0;
  changes.iterChanges((from, to, _x, _y, inserted) => {
    const begin = source(from),
      end = source(to);
    next += text.slice(at, begin) + inserted.toString().replace(/\n/g, endings);
    at = end;
  });
  return next + text.slice(at);
}
