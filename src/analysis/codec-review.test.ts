import { expect, it } from 'vitest';
import { transform } from '../tools';
import { base64File } from '../base64-file';
import { makeQr, qrMetrics } from '../visual-tools';
import { httpRaw } from './dev-tools-extra';
import { parseCustomBinary } from './binary-struct';

it('keeps CRLF in chunk payloads and handles empty and truncated chunks', () => {
  const head = 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n';
  expect(JSON.parse(httpRaw(head + '6\r\n中\r\nx\r\n0\r\n\r\n', {})).body).toBe('中\r\nx');
  expect(JSON.parse(httpRaw(head + '0\r\n\r\n', {})).body).toBe('');
  expect(() => httpRaw(head + '5\r\nxy', {})).toThrow('截断');
  const multi = '--ABCD\nContent-Disposition: form-data; name="x"\n\nDo--ABCDnot\n--ABCDmore\n--ABCD--';
  expect(JSON.parse(httpRaw(multi,{})).parts[0].preview).toBe('Do--ABCDnot\n--ABCDmore');
});

it('reports the missing field even when the preceding integer ends exactly at EOF', () => {
  const rows = parseCustomBinary(Uint8Array.of(1), '[{"type":"u8"},{"type":"u32le","name":"tail"}]').fields;
  expect(rows[1]).toMatchObject({name:'tail',length:0,note:expect.stringContaining('4 B')});
  const long = parseCustomBinary(new Uint8Array(4096), '[{"type":"bytes"}]').fields[0];
  expect(long.length).toBe(4096);
  expect(long.note).toContain('2048');
});

it('decodes across Base64 chunks and rejects oversized data before allocating output', async () => {
  const text = 'abc'.repeat(30000);
  expect(await base64File('data:text/plain;base64,'+btoa(text)).text()).toBe(text);
  expect(() => base64File('AAAA'.repeat(5_333_334))).toThrow('16 MB');
  await expect(transform('base64','/w==',{mode:'decode'})).rejects.toThrow('还原文件');
});

it('does not resolve inherited entity names or leak URL credentials through href', async () => {
  expect(await transform('html','&constructor; &amp;lt;',{mode:'decode'})).toBe('&constructor; &lt;');
  const text = await transform('url-inspect','https://person:password123@example.com/a?id=1&id=2');
  expect(text).not.toMatch(/person|password123/);
  expect(JSON.parse(text).href).toBe('https://example.com/a?id=1&id=2');
});

it('preserves pair ordering, accumulates repeated keys and sorts numbers naturally', async () => {
  expect(JSON.parse(await transform('query-string','a=1&b=2&a=3',{mode:'pairs'}))).toEqual([['a','1'],['b','2'],['a','3']]);
  expect(JSON.parse(await transform('query-string','a=1&'.repeat(5000))).a).toHaveLength(5000);
  expect(await transform('text','item12\nitem3',{mode:'sort'})).toBe('item3\nitem12');
  expect(() => makeQr('文'.repeat(1000),{})).toThrow('3000 字节');
});

it('keeps exported QR modules aligned with a quiet zone on every edge', () => {
  for (const level of ['L', 'M', 'Q', 'H']) {
    for (const input of ['https://example.org/', '本地诊断🔍'.repeat(12)]) {
      const modules = makeQr(input, { level }).getModuleCount();
      for (const size of [256, 384, 512, 1024]) {
        const { cell, origin } = qrMetrics(modules, size);
        const far = size - origin - cell * modules;
        expect(cell).toBeGreaterThan(0);
        expect(Number.isInteger(cell)).toBe(true);
        expect(Number.isInteger(origin)).toBe(true);
        expect(Math.min(origin, far)).toBeGreaterThanOrEqual(4 * cell);
        expect(Math.abs(origin - far)).toBeLessThanOrEqual(1);
      }
    }
  }
});
