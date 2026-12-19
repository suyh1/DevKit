import { expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { transform } from '../tools';
import { formatJson } from '../json-format';
import { fieldText, health, jsonMap, pivot, reconcile } from './tabular';
import { localeRows } from './content';
import { spring } from './runtime';
import { analyzeFile } from './file-analysis';

it('quotes comma-delimited keys, separates missing cells from explicit blanks', () => {
  expect(reconcile('"a,b",value\n1,x', { keys: fieldText(['a,b']), target: '"a,b",value\n1,y' })).toContain('变更,1,value,x,y');
  const report = health('a,a,\nx,');
  for (const group of ['重复列名','空列名','缺少单元格','空值']) expect(report).toContain(group);
});

it('uses exact cents and rounds averages away from zero, reports invalid records together', () => {
  const options = { keys: 'a', value: 'b', aggregate: 'avg', precision: 'money' };
  expect(pivot('a,b\nA,-0.10\nA,-0.11', options)).toContain('A,-0.11');
  expect(pivot('a,b\nA,0.10\nA,0.20', { ...options, aggregate: 'sum' })).toContain('A,0.30');
  expect(() => pivot('a,b\nA,x\nB,1.234', options)).toThrow('2、3');
});

it('compiles field mappings and reports the record and both paths on failure', () => {
  const options = { mapping: '{"a":"b.c"}' };
  expect(jsonMap('{"b":{"c":1,"c":2}}', options)).toContain('"a": 2');
  expect(() => jsonMap('[{"b":{"c":2}},{}]', options)).toThrow('第 2 条记录 b.c → a');
});

it('keeps literal dot keys and nested locales distinct and identifies bad ICU side', async () => {
  const rows = await localeRows('{"a.b":1,"a":{"b":["ok"]}}', { target:'{"a":{"b":["{"]}}' });
  expect(rows[1][0]).toBe('["a.b"]');
  expect(rows[2].slice(0,2)).toEqual(['a.b[0]',expect.stringContaining('译文')]);
});

it('blocks ambiguous environment keys and diagnoses cycles', async () => {
  await expect(spring('a-b: 1\nab: 2', { env:'AB=3' })).rejects.toThrow('多个路径');
  expect(await spring('a: ${b}\nb: ${a}', {})).toContain('a → b → a');
});

it('reads the directory from the ZIP tail without loading file bodies', async () => {
  const zip = new JSZip().file('large', new Uint8Array(100_000));
  const file = new File([await zip.generateAsync({ type:'arraybuffer' })], 'test.zip');
  const slice = vi.spyOn(file, 'slice');
  const full = vi.spyOn(file, 'arrayBuffer');
  expect((await analyzeFile('zip-inventory', file, {})).rows).toContain('large');
  expect(full).not.toHaveBeenCalled();
  expect(slice.mock.calls[0][0]).toBe(file.size - 65557);
});

it('keeps JSON literals intact and groups diagnostics for YAML and JSON Lines', async () => {
  expect(formatJson('[{},[],1.00e-4,true,null]', {})).toBe('[\n  {},\n  [],\n  1.00e-4,\n  true,\n  null\n]');
  await expect(transform('yaml','a: 1\na: 2\nb: 1\nb: 2')).rejects.toThrow(/第 2 行[\s\S]*第 4 行/);
  await expect(transform('json-lines','x\n\n{}\ny\n')).rejects.toThrow(/第 1 行[\s\S]*第 4 行/);
});

it('preserves selected CSV columns and ambiguous decimal spellings and escapes formulas on request', async () => {
  expect(JSON.parse(await transform('csv-json','id,n,label\n123,2,1.00000000000000001', { types:'infer', keepColumns:'1' }))).toEqual([{id:'123', n:2, label:'1.00000000000000001'}]);
  await expect(transform('csv-json','id,id\n1,2')).rejects.toThrow('第 2 列与第 1 列');
  expect(await transform('markdown-table','|x|y|\n|---|---|\n|=1+2|-3|',{mode:'delimited',excelSafe:'on'})).toBe("x,y\n'=1+2,-3");
});

it('counts duplicate schema keys only once per record and locates both env declarations', async () => {
  expect(JSON.parse(await transform('json-schema','[{"x":1,"x":2},{}]')).items.required).toEqual([]);
  await expect(transform('env','ID=1\n\nID=3')).rejects.toThrow(/第 3 行.*第 1 行/);
});
