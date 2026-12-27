import { describe, expect, it } from 'vitest';
import { transform } from '../tools';
import { codecLinks, codeUnits, editorPositions, gzipSize, textSize } from './codec-links';
import { addressParts, parameters, queryPart } from './query-links';

describe('correspondence between text and whole encoded runs', () => {
  it('shows bytes instead of inferring a fixed four-symbol block for each letter', async () => {
    const plain = '你好，开发者！Hello, DevKit.';
    const code = await transform('base64', plain);
    const index = codecLinks('base64', plain, code, false)!;
    expect([textSize(plain).characters, index.bytes?.length, code.length]).toEqual([21, 35, 48]);
    expect(index.bytes?.slice(0, 3)).toEqual(Uint8Array.from([0xe4, 0xbd, 0xa0]));
    expect(index.select({ side: 'plain', from: 0, to: 1 })).toMatchObject({ token: '5L2g', first: 0, after: 3 });
    const raw = 'ab你cd';
    const wrapped = (await transform('base64', raw)).replace(/^(.{4})/, '$1 \n');
    const block = codecLinks('base64', raw, wrapped, true)!;
    expect(block.select({ side: 'plain', from: 2, to: 3 }).token).toBe(wrapped.slice(0, 10));
    expect(block.select({ side: 'code', from: 7, to: 8 }).value).toBe('你c');
    expect(codecLinks('base64', '你', '77u/ 5L2g', true)!.select({ side: 'plain', from: 0, to: 0 })).toMatchObject({
      token: '5L2g',
      first: 3,
      after: 6,
    });
  });
  it('preserves quote style, plus and original percent spelling, through both directions', async () => {
    const code = 'a+b%3f%E4%BD%A0&%3D';
    const url = codecLinks('url', await transform('url', code, { mode: 'decode' }), code, true)!;
    expect(url.select({ side: 'plain', from: 1, to: 2 }).token).toBe('+');
    expect(url.select({ side: 'code', from: 4, to: 4 })).toMatchObject({ value: '?', token: '%3f' });
    expect(url.select({ side: 'code', from: 7, to: 9 })).toMatchObject({ value: '你', token: '%E4%BD%A0' });
    const original = '&amp;lt; &#x1f604; &#34; &unknown; &gt;';
    const html = codecLinks('html', await transform('html', original, { mode: 'decode' }), original, true)!;
    expect(html.select({ side: 'plain', from: 0, to: 1 }).token).toBe('&amp;');
    expect(html.select({ side: 'code', from: 11, to: 13 }).value).toBe('😄');
    expect(html.select({ side: 'plain', from: 8, to: 9 }).token).toBe('&#34;');
    expect(html.select({ side: 'code', from: original.length, to: original.length }).token).toBe('&gt;');
  });
  it('matches the whole emoji sequence when a surrogate or a joiner is selected', async () => {
    expect(codeUnits('😄').map((x) => x.value)).toEqual(['D83D', 'DE04']);
    const family = '👨‍👩‍👧‍👦';
    expect(textSize(family, true)).toMatchObject({ count: 1, characters: 7, units: 11 });
    const code = await transform('unicode', '甲' + family + 'x');
    const match = codecLinks('unicode', '甲' + family + 'x', code, false)!;
    for (const pick of [
      { side: 'plain', from: 3, to: 4 },
      { side: 'code', from: 13, to: 15 },
    ] as const) {
      expect(match.select(pick)).toMatchObject({ value: family, token: code.slice(6, -1) });
    }
    expect(codecLinks('unicode', 'a😄b', 'a\\u{1f604}b', true)!.select({ side: 'plain', from: 2, to: 3 }).token).toBe(
      '\\u{1f604}',
    );
  });
  it('separates compressed bytes, plain bytes and transfer lengths', async () => {
    const text = '你好，DevKit！\n离线压缩，离线解压。\n你好，DevKit！';
    const zipped = await transform('gzip', text, { mode: 'compress' });
    expect(textSize(text)).toMatchObject({ bytes: 68, characters: 32 });
    // Native compression providers can emit different valid DEFLATE streams.
    const desktop = 'H4sIAAAAAAAAA3uyd8HTpXvf7+lxSS3zzix5v6eR6/my3c937X/a1/18z0qgBIT7YvlioMjjhiauJxg6AJaSvYFEAAAA';
    expect(gzipSize(desktop)).toEqual({ bytes: 69, length: 92 });
    expect(await transform('gzip', desktop, { mode: 'decompress' })).toBe(text);
    expect(gzipSize(zipped)).toEqual({ bytes: atob(zipped).length, length: zipped.length });
    expect(await transform('gzip', zipped, { mode: 'decompress' })).toBe(text);
  });
  it('maps line breaks without altering clipboard or file data', () => {
    const pos = editorPositions('aa\r\nbb\r\nc');
    expect([pos.source(3), pos.source(6), pos.doc(4), pos.doc(8)]).toEqual([4, 8, 3, 6]);
  });
});

describe('query and URL source offsets', () => {
  it('keeps repeated keys, literal plus, empty strings, missing equals, and source spans distinct', () => {
    const text = '  ?q=a+b&%74ag=one&empty=&tag=two&optional&plus=%2B  ';
    const rows = parameters(text);
    expect(rows.map((r) => [r.key, r.value, r.occurrence])).toEqual([
      ['q', 'a b', 1],
      ['tag', 'one', 1],
      ['empty', '', 1],
      ['tag', 'two', 2],
      ['optional', '', 1],
      ['plus', '+', 1],
    ]);
    expect(rows[2].rawValue).toBe('');
    expect(rows[4].rawValue).toBeUndefined();
    expect(rows[1].total).toBe(2);
    for (const row of rows) expect(text.slice(row.from, row.to)).toBe(row.pair);
  });
  it('excludes userinfo, distinguishes IPv6 and port, stops query at the fragment', () => {
    const url = ' https://demo:sample@[::1]:8443/x?q=1#details?ignored ';
    expect(queryPart(url, true).text).toBe('q=1');
    const parts = addressParts(url);
    expect(Object.values(parts).map((part) => part && url.slice(part.from, part.to))).toEqual([
      'https:',
      '[::1]',
      '8443',
      '/x',
      '?q=1',
      '#details?ignored',
    ]);
    expect(parameters('https://a.test/#fragment?q=1', true)).toEqual([]);
    expect(addressParts('https://[::1]').port).toBeUndefined();
  });
});
