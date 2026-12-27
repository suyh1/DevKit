import { expect, it } from 'vitest';
import { jsonTree } from '../result-model';
import { jsonLines, markdownTable } from '../record-tools';
import { markerFor, delimitedRows, selectedColumns, reorderColumns } from './sheet-preview';
import { presence, schemaFields, schemaProblems } from './schema-fields';
import { pairedSettings, escapes } from './setting-values';
import { lineRecordIndex, recordLinks } from './record-links';
import { tableSelection, currentCells } from './markdown-selection';

it('uses physical row numbers after CRLF, escaped quotes, skipped lines and embedded returns', () => {
  const raw = '\ufeffid,notes\r\n1,"abc,\r\n""def"""\r\n\r\n2,tail\r\n';
  const sheet = delimitedRows(raw, {});
  expect(sheet.lines).toEqual([
    { first: 2, last: 3 },
    { first: 5, last: 5 },
  ]);
  expect(sheet.rows).toEqual([
    ['1', 'abc,\r\n"def"'],
    ['2', 'tail'],
  ]);
  expect(currentCells(raw, sheet.lines[0], 'markdown', 'comma')).toEqual([
    { from: 0, to: 1 },
    { from: 2, to: '1,"abc,\n""def"""'.length },
  ]);
  expect(currentCells(raw, sheet.lines[1], 'markdown', 'comma')).toEqual([
    { from: 0, to: 1 },
    { from: 2, to: 6 },
  ]);
});
it('keeps empty strings, missing fields, literal marker words, inherited members, and null distinct', () => {
  expect(markerFor({ name: '' }, 'name')).toBe('空字符串');
  expect(markerFor({ name: 'null' }, 'name')).toBe('');
  expect(markerFor({ name: null }, 'name')).toBe('null');
  expect(markerFor({}, 'toString')).toBe('缺失');
  const columns = ['x', 'y', 'z'];
  expect(reorderColumns(columns, 2, 0)).toEqual(['z', 'x', 'y']);
  expect(selectedColumns('y, y, x', columns)).toEqual(['y', 'x']);
  expect(columns).toEqual(['x', 'y', 'z']);
});
it('finds schema fields on the original object, including optional nested entries and exact numbers', () => {
  const sample = jsonTree('[{"value":9007199254740993,"more":{"name":"Sue"}},{"value":0}]');
  const schema = {
    type: 'array',
    items: {
      type: 'object',
      required: ['value'],
      properties: { value: { type: 'integer' }, more: { type: 'object', properties: { name: { type: 'string' } } } },
    },
  };
  const rows = schemaFields(sample, JSON.stringify(schema));
  expect(rows[0].required).toBe(true);
  expect(rows[0].values[0].node.raw).toBe('9007199254740993');
  expect(rows[1].nested).toBe(true);
  expect(rows[2].parent).toBe(rows[1].id);
  expect(rows[1].required).toBe(false);
  expect(presence(rows[1])).toContain('只在第 1 个样本');
  expect(schemaProblems(['/a issue', '/a/b/c nested', '/a/b second']).map((r) => r.pointer)).toEqual([
    '/a/b/c',
    '/a/b',
    '/a',
  ]);
});
it('maps fields by original spelling and range, retaining quoted numbers and escaped characters', () => {
  const props = pairedSettings(
    'a.b=line\\\n   2\nwelcome=\\u4f60',
    '{\n"welcome":"你",\n"a.b":"line2"\n}',
    'properties',
  );
  expect(props[0]).toMatchObject({ key: 'a.b', first: 1, last: 2, jsonLine: 3 });
  expect(props[1]).toMatchObject({ value: '你', first: 3, last: 3, jsonLine: 2 });
  expect(escapes('\\n\\u4f60\\\\').map((r) => r.value)).toEqual(['换行', '你', '\\']);
  expect(pairedSettings('PORT=3000', '{"PORT":"3000"}', 'env')[0].jsonValue).toBe('"3000"');
});
it('matches line 3 to array index 1 and preserves integers in both directions', () => {
  const first = '{"id":9007199254740993}';
  const input = first + '\r\n\r\n{"id":2}\r\n';
  const data = recordLinks(input, false);
  expect(data.skipped).toBe(1);
  expect(data.records[1]).toMatchObject({ first: 3, last: 3, index: 1 });
  expect(data.records[0].raw).toBe(first);
  expect(lineRecordIndex(data.records, first.length + 2, 2)).toBe(1);
  expect(() => jsonLines(input, { blank: 'error' })).toThrow('第 2 行');
  const out = jsonLines(input, {});
  expect(recordLinks(out, true).records.map((r) => r.raw)).toEqual([first, '{"id":2}']);
  expect(jsonLines(out, { mode: 'lines' })).toBe(first + '\n{"id":2}\n');
});
it('highlights Markdown and CSV at field boundaries, including escaped pipes, quotes and literal backslashes', () => {
  const input = '编号,备注\n001,"开发,测试"\n002,A|B\n003,"\\|"\n004,"a""b"';
  const md = markdownTable(input, {});
  const table = tableSelection(input, md, {});
  expect(table.escape).toBe(1);
  expect(table.sheet.rows.map((row) => row[1])).toEqual(['开发,测试', 'A|B', '\\|', 'a"b']);
  for (const line of table.source) {
    const cells = currentCells(line, { first: 1, last: 1 }, 'delimited', 'comma');
    expect(cells).toHaveLength(2);
    expect(line.slice(cells[0].from, cells[0].to).trim()).toMatch(/^00\d$/);
  }
  const tsv = markdownTable(md, { mode: 'delimited', delimiter: 'tab' });
  expect(tsv.split('\n')[1]).toBe('001\t开发,测试');
  expect(tsv.split('\n')[2]).toBe('002\tA|B');
});
