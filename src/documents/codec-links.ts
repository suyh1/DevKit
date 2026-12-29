import { lowerBound } from '../editor-positions';
export { editorPositions } from '../editor-positions';
import { htmlEntities } from '../utilities';

export type Codec = 'base64' | 'url' | 'gzip' | 'unicode' | 'html';
export type Span = { from: number; to: number };
export type Picked = Span & { side: 'plain' | 'code' };
export const size = (value: number) => value.toLocaleString('zh-CN');
export const signed = (value: number) => (value > 0 ? '+' : '') + size(value);
export const hex = (value: number, places = 2) => value.toString(16).padStart(places, '0').toUpperCase();
const encoder = new TextEncoder();
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function utf8Width(point: number) {
  return point < 128 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
}
export function textSize(text: string, clusters = false) {
  let characters = 0,
    bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const point = text.codePointAt(i)!;
    if (point > 0xffff) i++;
    bytes += utf8Width(point);
    characters++;
  }
  let count = characters;
  if (clusters && /[^\x20-\x7e]/.test(text)) {
    count = 0;
    for (const _ of graphemes.segment(text)) count++;
  }
  return { characters, bytes, count, units: text.length };
}

export function gzipSize(code: string) {
  const base = code.replace(/\s/g, '');
  return { bytes: Math.floor((base.replace(/=+$/, '').length * 3) / 4), length: base.length };
}

export function codeUnits(text: string) {
  return Array.from({ length: text.length }, (_, i) => {
    const value = text.charCodeAt(i);
    return {
      value: hex(value, 4),
      label:
        value >= 0xd800 && value <= 0xdbff ? '高位代理项' : value >= 0xdc00 && value <= 0xdfff ? '低位代理项' : '码元',
    };
  });
}

const unicodeEscape = /\\u(?:\{[\da-f]{1,6}\}|[\da-f]{4})/iy;
const entity = /&(?:#x[\da-f]+|#\d+|[a-z]+);/iy;
// For each source UTF-16 boundary, store its position in the actual encoded
// sequence. Do not re-encode the result: %3d, = and numeric HTML entities can
// have identical meanings but different lengths in a user-supplied document.
function offsets(id: Codec, plain: string, code: string, bom: number) {
  const map = new Uint32Array(plain.length + 1);
  let i = 0,
    j = bom;
  while (i < plain.length) {
    const point = plain.codePointAt(i)!;
    let width = point > 0xffff ? 2 : 1;
    let chars = width;
    if (id === 'base64') chars = utf8Width(point);
    if (id === 'url' && code[j] === '%') chars = utf8Width(point) * 3;
    if (id === 'unicode' && code[j] === '\\') {
      unicodeEscape.lastIndex = j;
      const token = unicodeEscape.exec(code)?.[0];
      if (token) {
        chars = token.length;
        if (token[2] !== '{') width = 1;
      }
    }
    if (id === 'html' && code[j] === '&') {
      entity.lastIndex = j;
      const token = entity.exec(code)?.[0];
      if (token && htmlEntities(token, { mode: 'decode' }) !== token) chars = token.length;
    }
    map.fill(j, i, i + width);
    i += width;
    j += chars;
  }
  map[plain.length] = j;
  return map;
}
function bounded(range: Span, length: number) {
  const from = Math.min(length - 1, Math.max(range.from, 0));
  return { from, to: Math.min(length, Math.max(from + 1, range.to)) };
}

export function codecLinks(id: Codec, plain: string, code: string, decoded: boolean) {
  if (!plain || !code || id === 'gzip') return null;
  const base = id === 'base64';
  const spaced = base && /\s/.test(code);
  const chars = spaced ? Uint32Array.from(code.matchAll(/\S/g), (m) => m.index!) : undefined;
  const length = chars?.length ?? code.length;
  const clean = (index: number) => (chars ? lowerBound(chars, index) : index);
  const raw = (index: number) => (chars ? (chars[index] ?? code.length) : Math.min(index, length));
  // UTF-8 TextDecoder consumes a leading BOM. It still owns the first three bytes.
  const bom = base && decoded && [0, 1, 2, 3].map((n) => code[raw(n)]).join('') === '77u/' ? 3 : 0;
  const bytes = base ? encoder.encode(plain) : undefined;
  const map = offsets(id, plain, code, bom);
  const segments = graphemes.segment(plain);
  function select(pick: Picked) {
    let range: Span = pick;
    if (pick.side === 'code') {
      const part = bounded({ from: clean(pick.from), to: clean(pick.to) }, length);
      const first = base ? Math.floor(part.from / 4) * 3 : part.from;
      const after = base ? Math.ceil(part.to / 4) * 3 : part.to;
      range = { from: lowerBound(map, first + 1) - 1, to: lowerBound(map, after) };
    }
    range = bounded(range, plain.length);
    const start = segments.containing(range.from)!;
    const end = segments.containing(range.to - 1)!;
    const text = { from: start.index, to: end.index + end.segment.length };
    const first = map[text.from],
      after = map[text.to];
    // Base64 blocks cover 3 bytes. Selection can overlap adjacent characters.
    const encoded = base
      ? {
          from: raw(Math.floor(first / 3) * 4),
          to: raw(Math.min(length, Math.ceil(after / 3) * 4) - 1) + 1,
        }
      : { from: first, to: after };
    return {
      text,
      encoded,
      value: plain.slice(text.from, text.to),
      token: code.slice(encoded.from, encoded.to),
      first,
      after,
    };
  }
  const initial =
    id === 'unicode'
      ? plain.search(/[\uD800-\uDBFF][\uDC00-\uDFFF]/)
      : id === 'url'
        ? plain.indexOf('?')
        : id === 'html'
          ? plain.search(/[<>&'"]/)
          : 0;
  return { select, initial: Math.max(0, initial), bytes, bom, segments, map };
}
export type CodecIndex = NonNullable<ReturnType<typeof codecLinks>>;
export type CodecSelection = ReturnType<CodecIndex['select']>;

export function nearby(index: CodecIndex, at: number, count = 14) {
  const result: { value: string; at: number }[] = [];
  const segments = index.segments;
  for (let i = 0; i < count / 2 && at > 0; i++) at = segments.containing(at - 1)!.index;
  for (let i = 0; i < count; i++) {
    const next = segments.containing(at);
    if (!next) break;
    result.push({ value: next.segment, at });
    at += next.segment.length;
  }
  return result;
}

export function unchangedEntities(code: string) {
  const retained = [];
  for (const match of code.matchAll(/&[a-z][a-z0-9]*;/gi)) {
    if (htmlEntities(match[0], { mode: 'decode' }) === match[0])
      retained.push({ offset: match.index!, token: match[0] });
  }
  return retained;
}

export function unmatchedSurrogate(text: string) {
  for (let index = 0; index < text.length; index++) {
    const point = text.codePointAt(index)!;
    if (point > 0xffff) index++;
    else if (point >= 0xd800 && point <= 0xdfff) return index;
  }
}
