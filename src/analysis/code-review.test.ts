import { expect, it } from 'vitest';
import { transform } from '../tools';
import { parseCsv } from '../practical';
import { sbom, npmDiff, ignorePaths } from './dependencies';
import { har, cache, cookie } from './network';
import { astSearch } from './content';
import { inserts, curlConfig } from './upgrades';
import { analyzeFile } from './file-analysis';
import { lineCounts } from '../line-counts';

it('keeps repeated relative paths in order and diagnoses roots', async () => {
  const rows = parseCsv(await ignorePaths('*.log', { target:'a.log\n./a.log\nC:/src/test.log' }), ',');
  expect(rows.map(row => row[1])).toEqual(['结果','忽略','忽略','无效路径']);
});
it('detects changed local links and distinguishes component names with slashes', () => {
  const lock = (resolved: string) => JSON.stringify({packages:{'node_modules/p':{link:true,resolved}}});
  expect(npmDiff(lock('packages/a'),{target:lock('packages/b')})).toContain('packages/b');
  const bom = (group: string, name: string) => JSON.stringify({bomFormat:'CycloneDX',components:[{type:'library',group,name,version:'1'}]});
  expect(sbom(bom('a/b','c'),{target:bom('a','b/c')})).toMatch(/移除[\s\S]*新增/);
});
it('supports AST root placeholders and reports extra statements', async () => {
  expect(await astSearch('let x = foo(42)', {pattern:'foo($X)'})).toContain('$X = 42');
  await expect(astSearch('a()', {pattern:'a();\nb()'})).rejects.toThrow('第 2 行');
});
it('keeps HAR entries with missing timing after known starts and counts unknowns', () => {
  const input = JSON.stringify({log:{entries:[{}, {startedDateTime:'2026-01-01T00:00:00Z',time:0,response:{bodySize:0}}]}});
  const result = parseCsv(har(input,{}),',');
  expect(result[1].at(-1)).toBe('2');
  expect(result[2].slice(3,6)).toEqual(['','','']);
  expect(har(input,{sort:'domain'})).toContain('未知域名,2,0,0,1,1');
});
it('explains cache fallback and checks positive Max-Age against fixed time', async () => {
  const received = '2026-01-01T00:00:00Z', at = '2026-01-01T00:00:30Z';
  expect(cache('Age: bad\nCache-Control: max-age=-1', {received,at})).toMatch(/Age 无效[\s\S]*max-age 无效/);
  const url = 'https://www.example.com';
  expect(await cookie('bad\n\nSet-Cookie: id=x; Max-Age=30',{url,origin:url,page:url,setAt:received,at})).toMatch(/格式错误[\s\S]*不发送[\s\S]*已过期/);
});
it('merges sparse sample properties without making common keys optional', async () => {
  const input = JSON.stringify(Array.from({length:500}, (_,i) => ({id:i,['a'+i]:i})));
  const out = await transform('json-code',input,{language:'ts'});
  expect(out).toMatch(/id: number/);
  expect(out).toContain('a499?');
  expect(JSON.parse(await transform('type-json','record Entry(int count, String name) {}',{ language:'java',rootName:'Entry'}))).toHaveProperty('count');
});
it('prevents ambiguous INSERT columns and repeated request headers', async () => {
  expect(() => inserts('[{"id":1}]',{ columns:'missing' })).toThrow('缺少列');
  expect(() => curlConfig('curl https://example.com -H "X: 1" -H "x: 2"')).toThrow('重复');
  const request = JSON.stringify({url:'https://example.com',headers:{Authorization:'Bearer sample'}});
  expect(await transform('http-code',request,{maskHeaders:'on'})).not.toContain('Bearer sample');
});
it('counts mixed line breaks and detects signatures without file name suffix', async () => {
  const content = 'a\nb\r \r\n';
  expect(lineCounts(content)).toEqual({lines:4,nonEmptyLines:2,lineEndings:{crlf:1,lf:1,cr:1}});
  expect((await analyzeFile('encoding-repair',new File([content],'a.txt'),{})).rows).toContain('CRLF,1');
  const gif = new File(['GIF89a' + '0'.repeat(100)],'picture');
  expect((await analyzeFile('file-signature',gif,{})).summary).toContain('无扩展名');
});
