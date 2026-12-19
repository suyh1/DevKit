import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { gzipSync } from 'node:zlib';
import { transform } from './tools';
import { digestFormatError, permissionValue } from './tool-experience';
import { changelog } from './analysis/dependencies';
import { flexDeclarations, flexStyle, flexCss } from './visual-tools';
import { jsonTree } from './result-model';
import ToolResult from './ToolResult';

it('distinguishes XML comments and CDATA from declarations', async () => {
  const doc = '<r><!-- <!ENTITY example> --><![CDATA[<!DOCTYPE literal>]]></r>';
  expect(await transform('xml',doc)).toContain('<!DOCTYPE literal>');
  await expect(transform('xml','<!-- ok --><!DOCTYPE r><r/>')).rejects.toThrow('DTD');
});
it('keeps JSON token positions and diagnoses path syntax before repeated queries', async () => {
  const source = ' { "x": [true, {}, 9007199254740993 ] } ';
  const { start, end } = jsonTree(source).children[0].node.children[2].node;
  expect(source.slice(start,end)).toBe('9007199254740993');
  await expect(transform('json-path',source,{path:'$.x[?]'})).rejects.toThrow('第 4 个字符');
  await expect(transform('properties','x=a\\\n b\nx=c')).rejects.toThrow(/第 3 行.*第 1 行/);
});
it('retains hash-like words in subjects and normalizes the commit type', () => {
  const report = changelog('deadbeef description\nFIX: issue', {source:'subject'});
  expect(report).toContain('deadbeef description');
  expect(report).toContain('问题修复');
});
it('separates invalid HTTP status values from omissions and preserves repeated version labels', async () => {
  await expect(transform('http-status','604')).rejects.toThrow('100–599');
  await expect(transform('http-status','599')).rejects.toThrow('库未找到');
  const result = JSON.parse(await transform('semver','1.5.0\n1.5.0\n1.0.0',{range:'^1.0.0'}));
  expect(result['匹配（降序）']).toEqual(['1.5.0','1.5.0','1.0.0']);
});
it('decodes UTF-8 across gzip chunks and points to malformed escapes and digits', async () => {
  const input = '来源📦'.repeat(20_000);
  expect(await transform('gzip',gzipSync(input).toString('base64'),{mode:'decompress'})).toBe(input);
  await expect(transform('url','a%2B%xx',{mode:'decode'})).rejects.toThrow('第 5 个字符');
  await expect(transform('unicode','\\u0061\\uZZZZ',{mode:'decode'})).rejects.toThrow('位置 6');
  await expect(transform('radix','-0b123',{from:'2'})).rejects.toThrow('第 5 位');
});
it('avoids copying a nonexistent broadcast, shares the permissions parser and checks digest syntax', async () => {
  const data = await transform('ipv4','10.0.0.0/31');
  const view = renderToStaticMarkup(<ToolResult id="ipv4" source="" text={data} options={{}} expected="" onExpected={() => {}} onCopy={() => {}} />);
  expect(view).not.toContain('复制 广播地址');
  expect(permissionValue('-rwsr-xr-x')).toBe(0o4755);
  expect(digestFormatError('1234','x3','hex')).toContain('十六进制');
  expect(digestFormatError('1234','FF','hex')).toContain('长度');
  expect(digestFormatError('AHM=','AHM','base64')).toContain('填充');
  expect(flexDeclarations(flexStyle({width:'315'}))).toBe(flexCss({width:'315'}));
});
