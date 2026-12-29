import { ConfirmationProvider } from '../Confirmation';
import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import InspectorDesk from './InspectorDesk';
import { transform } from '../tools';
import { runAnalysis, type AnalysisDetails } from './run';
import { analyzeFile } from './file-analysis';
import { inspectBinaryStruct, parseHexInput } from './binary-struct';
import { structurePoints, bitString, sizeDefinition } from './structure-fields';
import { signatureFields, byteRange } from './file-evidence';
import { exampleResponse, explanation, statusEntries } from '../status-reference';

describe('reference lists and file evidence', () => {
  it('keeps family lookup distinct from substring matching and separates examples from explanations', async () => {
    const clientErrors = JSON.parse(await transform('http-status', '4XX'));
    expect(clientErrors).toHaveLength(12);
    expect(clientErrors.some((x: { code: number }) => x.code === 504)).toBe(false);
    for (const item of statusEntries) {
      expect(explanation(item)).not.toMatch(/HTTP\/1\.1/);
      expect(exampleResponse(item).split('\r\n')[0]).toBe('HTTP/1.1 ' + item.code + ' ' + item.name);
      if (item.code < 200 || item.code === 204 || item.code === 304) expect(exampleResponse(item).split('\r\n\r\n')[1]).toBe('');
    }
  });
  it('reports original version lines and npm comparator reasons without changing exported JSON', async () => {
    const versions = '2.0.0\r\n1.4.0\r\n1.5.0-beta.1\r\n\r\n1.4.0\r\nnope',
      options = { range: '^1.2.3' },
      details: AnalysisDetails = {};
    const text = await transform('semver', versions, options, undefined, details);
    expect(text).toBe(await transform('semver', versions, options));
    expect(details.versions?.bounds).toEqual([['≥ 1.2.3', '< 2.0.0']]);
    expect(details.versions?.matched.map((r) => r.line)).toEqual([2, 5]);
    const rest = details.versions?.rejected;
    expect(rest?.find((r) => r.line === 1)?.reason).toContain('主版本');
    expect(rest?.find((r) => r.line === 3)?.reason).toContain('预发布');
    expect(rest?.find((r) => r.line === 6)?.valid).toBe(false);
  });
  it('provides a keyboard target for failed inspections without adding an extra tab stop', () => {
    const noop = () => {};
    for (const id of ['encoding-repair', 'file-signature', 'binary-struct'] as const) {
      const html = renderToStaticMarkup(createElement(ConfirmationProvider, { children: createElement(InspectorDesk, {
        id, file: new File(['<'], 'sample.dat'), error: '无法解析文件', busy: false,
        pick: noop, paste: false, text: '', onText: noop, options: {}, option: noop, run: noop, cancel: noop,
      }) }));
      expect(html).toMatch(/role="alert"[^>]*tabindex="-1">无法解析文件/i);
      expect(html).toContain('查看结果');
    }
  });
  it('preserves exact source, trailing CRLF and the selected target byte order', async () => {
    const file = new File(['ä½ å¥½\r\nok\r\n\r\n'], 'a.dat');
    const report = await analyzeFile('encoding-repair', file, { repair: 'latin1', dest: 'utf-16be' });
    expect(report.repair).toMatchObject({ crlf: 3, lf: 0, cr: 0, original: await file.text() });
    expect(report.sourceText).toBe('你好\r\nok\r\n\r\n');
    const bytes = await report.blob!.arrayBuffer();
    expect(Array.from(new Uint8Array(bytes, 0, 2))).toEqual([254, 255]);
    expect(new TextDecoder('utf-16be').decode(bytes)).toBe(report.sourceText);
  });
  it('highlights only byte ranges present in the evidence', () => {
    const encode = (s: string) => new TextEncoder().encode(s);
    const gif = signatureFields(encode('GIF89axyz'), 'gif')[0];
    expect(byteRange(gif)).toBe('0x0000–0x0005');
    expect(signatureFields(encode('GIF'), 'gif')[0].length).toBe(3);
    expect(signatureFields(encode('other'), 'gif')).toEqual([]);
    const data = parseHexInput(
      '89 50 4E 47 0D 0A 1A 0A 00 00 00 0D 49 48 44 52 00 00 00 80 00 00 00 80 08 02 00 00 00 00 00 00 00',
    );
    expect(signatureFields(data, 'png')[0].length).toBe(8);
    const { structure } = inspectBinaryStruct(data.buffer as ArrayBuffer, {});
    const fields = structurePoints('png', structure!.fields);
    expect(fields.find((f) => f.name === '图像宽高')).toMatchObject({ start: 16, length: 8, value: '128 × 128 px' });
  });
  it('keeps a scalar preview tied to its big endian byte order', () => {
    const report = inspectBinaryStruct(new Uint8Array([0, 16]).buffer, { template: 'custom', spec: sizeDefinition });
    const value = report.structure!.fields[0];
    expect(value.value).toBe('16');
    expect(bitString(value.hex)).toBe('00000000 00010000');
  });
  it('tracks wire lines through multibyte chunked payloads, even without a newline in the decoded JSON', async () => {
    const text =
      'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Type: application/json\r\n\r\nb\r\n{"x":"中",\r\n6\r\n"y":2}\r\n0\r\n\r\n';
    const details: AnalysisDetails = {};
    const plain = await runAnalysis('http-raw', text, {});
    expect(await runAnalysis('http-raw', text, {}, details)).toBe(plain);
    expect(details.message).toMatchObject({
      headEnd: 3,
      headerLines: [2, 3],
      bodyLine: 5,
      fields: [
        { label: 'x', line: 6 },
        { label: 'y', line: 8 },
      ],
    });
  });
  it('does not count omitted events or multipart boundary lines as selected records', async () => {
    const details: AnalysisDetails = {};
    await runAnalysis('http-raw', 'data: a\r\n\r\nignored\r\n\r\n\r\ndata: b\r\n\r\n', { mode: 'sse' }, details);
    expect(details.message!.sections).toEqual([1, 6]);
    await runAnalysis(
      'http-raw',
      '--part\nContent-Disposition: form-data; name="a"\n\nx\n--part\nContent-Type: text/plain\n\ny\n--part--',
      { mode: 'multipart' },
      details,
    );
    expect(details.message!.sections).toEqual([2, 6]);
  });
});
