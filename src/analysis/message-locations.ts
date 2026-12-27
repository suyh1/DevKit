import { jsonTree } from '../result-model';
import { lineIndex } from '../documents/source-range';

export type ChunkSpan = { offset: number; source: number; size: number };
export type MessageLocations = {
  headEnd?: number;
  headerLines: number[];
  bodyLine?: number;
  body?: string;
  sections: number[];
  fields?: { label: string; value: string; line: number }[];
  chunks: { line: number; length: number; offset: number }[];
};
export const messageLocations = (): MessageLocations => ({ headerLines: [], sections: [], chunks: [] });

// Keep the parser's byte offsets for chunked bodies. The content of a chunk may
// start in the middle of a decoded source line (or even a UTF-8 code point).
function utf8Offsets(s: string) {
  const table = new Uint32Array(s.length + 1);
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    table[i] = bytes;
    const value = s.codePointAt(i)!;
    if (value > 65535) {
      table[++i] = bytes;
      bytes += 4;
    } else bytes += value < 128 ? 1 : value < 2048 ? 2 : 3;
  }
  table[s.length] = bytes;
  return table;
}
export function bodyPosition(raw: string, body: string, firstLine: number, chunks: ChunkSpan[], location: MessageLocations) {
  if (!chunks.length) {
    const lines = lineIndex(raw);
    return (offset: number) => firstLine - 1 + lines.line(offset);
  }
  const encoded = new TextEncoder().encode(raw);
  const breaks = [0];
  for (let n = 0; n < encoded.length; n++) if (encoded[n] === 10) breaks.push(n + 1);
  function lastAt<T>(list: T[], at: number, key: (item: T) => number) {
    let lo = 0,
      hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (key(list[mid]) > at) hi = mid;
      else lo = mid + 1;
    }
    return Math.max(0, lo - 1);
  }
  const sourceLine = (at: number) => firstLine + lastAt(breaks, at, (n) => n);
  const offsets = utf8Offsets(body);
  location.chunks = chunks.map(({ source, size, offset }) => ({ line: sourceLine(source), length: size, offset }));
  return (position: number) => {
    const at = offsets[position] ?? 0;
    const span = chunks[lastAt(chunks, at, (chunk) => chunk.offset)];
    return sourceLine(span.source + at - span.offset);
  };
}
export function messageFields(body: string, locate: (offset: number) => number) {
  try {
    const root = jsonTree(body, { length: 2_000_000, nodes: 100_000 });
    if (root.kind === 'value') return;
    let from = root.start + 1;
    return root.children.map(({ key, node }, index) => {
      const at = root.kind === 'array' ? node.start : body.indexOf('"', from);
      from = node.end;
      return { label: root.kind === 'array' ? '[' + index + ']' : key, value: node.raw, line: locate(at < 0 ? node.start : at) };
    });
  } catch {
    return undefined;
  } // Keep the existing source and complete JSON view available.
}
