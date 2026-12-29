import { describe, expect, it } from 'vitest';
import { transform } from '../tools';
import { transformText } from '../utilities';
import { timeRows } from '../time-conversion';
import { nextInvalidLine, timeValues } from './time-records';
import { groupedQueryPreview, urlTransfer, parameters } from './query-links';
import { unchangedEntities, unmatchedSurrogate } from './codec-links';
import { lineChanges } from './names';

describe('编码交接保留边界', () => {
  it('hands off original plus signs and escaped separators to form decoding', async () => {
    const query = 'name=a+b%2Bc%26d&x&name=2';
    const raw = 'https://u:p@example.org/p?' + query + '#fragment';
    const handoff = urlTransfer(raw, decodeURIComponent(raw));
    expect(handoff.query).toBe(query);
    expect(handoff.comparison).toEqual({ component: 'name=a+b+c&d&x&name=2', form: 'name=a b+c&d&x&name=2' });
    const address = JSON.parse(await transform('url-inspect', raw));
    expect(address.href).toBe('https://example.org/p?' + query + '#fragment');
    expect(urlTransfer(encodeURIComponent(raw), raw).query).toBe(query);
    const pairs = JSON.parse(await transform('query-string', handoff.query, { mode: 'pairs' }));
    expect(pairs).toEqual([['name','a b+c&d'], ['x',''], ['name','2']]);
  });
  it('previews the exact grouped rewrite including numeric keys, bare keys and reordered duplicates', async () => {
    const input = 'z=1&3&z=2&1=+%2B&n=';
    const grouped = await transform('query-string', input, { mode: 'decode' });
    const rewritten = await transform('query-string', grouped, { mode: 'encode' });
    expect(groupedQueryPreview(parameters(input))).toEqual({ query: rewritten, bare: 1, reordered: true });
    expect(groupedQueryPreview(parameters('a=&a=2&b=1')).reordered).toBe(false);
  });
  it('retains the correct repeated parameter across page boundaries', () => {
    const source = 'https://example.org/?' + Array.from({ length: 26 }, (_, i) => 'item=' + i).join('&');
    for (const n of [24, 25, 26]) {
      const row = parameters(source, true)[n - 1];
      expect(row.occurrence).toBe(n);
      expect(source.slice(row.from, row.to)).toBe('item=' + (n - 1));
    }
  });
  it('reports retained entities and lone UTF-16 surrogates without splitting emoji', () => {
    expect(unchangedEntities('&lt;😊&custom;&amp;&#10;')).toEqual([{ offset: 6, token: '&custom;' }]);
    expect(unmatchedSurrogate('😊a\ud800')).toBe(3);
    expect(unmatchedSurrogate('😊')).toBeUndefined();
  });
});

describe('按输入位置复查', () => {
  it('retains duplicates, removed lines and trimmed values across pages', () => {
    const input = Array.from({ length: 79 }, (_, i) => String(i)).join('\r\n') + '\r\n2\r\n3';
    const changes = (text: string, mode: string) => lineChanges(text, transformText(text, { mode }), mode);
    const report = changes(input, 'dedupe');
    expect(report).toMatchObject({ first: 80, last: 81, removed: 2 });
    expect(report?.rows?.[80].result).toBe('已删除');
    expect(changes('2\n2\n1\n2', 'sort')).toMatchObject({ moved: 3, first: 1, last: 3 });
    expect(changes(' \n one \r\ntwo', 'trim')).toMatchObject({ removed: 1, trimmed: 1 });
  });
  it('finds the next invalid timestamp without bridging gaps at the page boundary', () => {
    const input = ['wrong', ...Array(49).fill('0'), 'bad', '1'].join('\r\n');
    const { rows } = timeValues(timeRows(input, 's', 'UTC'), 's');
    expect(nextInvalidLine(rows, 0)).toBe(1);
    expect(nextInvalidLine(rows, 1)).toBe(51);
    expect(nextInvalidLine(rows, 51)).toBe(1);
    expect(rows[51].delta).toBeUndefined();
  });
});
