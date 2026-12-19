import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { invisible, intervals } from './diagnostics';
import { markdown } from './content';
import { logAnalyze, routeMatch, secretScan } from './dev-tools-extra';
import { traceStitch } from './creative-tools';
import { Calendar } from './Charts';
import { timeRows } from '../time-conversion';
import { zonedCron } from './zoned-cron';
import ToolResult from '../ToolResult';
import ResultView from '../ResultView';

it('does not split astral symbols and can suppress line breaks without losing positions', () => {
  const report = invisible('\n😀1234567\u200B1234567😀', {lineBreaks:'off'});
  expect(report).toContain('2,9,10');
  expect(report).not.toContain('LF');
  expect(report.split('😀')).toHaveLength(3);
});

it('resolves slug collisions and reports unclosed fences', () => {
  const report = markdown('# Title\n# Title-1\n# Title\n[ref](#title-2)\n~~~\n~~~text\n# Code');
  expect(report).not.toContain('无效页内锚点');
  expect(report).toContain('5,代码围栏未闭合');
});

it('finds rejected log lines and keeps nginx regex quantifiers', () => {
  expect(logAnalyze('level=INFO msg=done\n\nunrecognized',{format:'logfmt',view:'unparsed'})).toContain('3,unrecognized');
  const rules = 'location ~ ^/item/[0-9]{2}$ { }';
  expect(routeMatch(rules,{mode:'nginx',target:'/item/7\n/item/42'})).toMatch(/未命中[\s\S]*命中/);
  expect(() => routeMatch('# sample\nlocation ~ [',{mode:'nginx',target:'/'})).toThrow('第 2 行');
});

it('keeps block offset line numbers and diagnoses ambiguous upstream spans', () => {
  const sample = '-----BEGIN PRIVATE KEY-----\nsample\n-----END PRIVATE KEY-----';
  expect(secretScan(sample + '\n ' + sample,{})).toContain('4,2,高');
  const span = {traceId:'foo',spanId:'one',timestamp:'2026-03-01T00:00:00Z'};
  const Log = (data: unknown[]) => data.map(item => JSON.stringify(item)).join('\n');
  expect(traceStitch(Log([span,span,{...span,spanId:'child',parentId:'one'}]),{})).toContain('上游有多个同名');
  expect(() => traceStitch(Log([{...span,durationMs:'bad'}]),{})).toThrow('耗时无效');
});

it('paginates JSON differences and regex groups', () => {
  const text = JSON.stringify(Array.from({length:501},(_,i) => ({kind:'added',path:'path'+i})));
  const diff = renderToStaticMarkup(<ToolResult id="diff" text={text} source="" expected="" onCopy={() => {}} onExpected={() => {}} options={{mode:'json'}} />);
  expect(diff).toContain('501 项结构差异');
  expect(diff).not.toContain('path100');
  const matches = Array.from({length:201},(_,i) => ({index:i,match:'a',groups:[]}));
  const regex = renderToStaticMarkup(<ResultView toolId="regex" source={'a'.repeat(201)} text={JSON.stringify({matches,count:201})} onCopy={() => {}} />);
  expect(regex.match(/<mark /g)).toHaveLength(100);
});

it('checks true calendar dates for intervals and Cron, with explicit fraction diagnostics', () => {
  const bad = '2026-02-29T00:00:00Z';
  expect(() => intervals(bad + '/2026-05-01T00:00:00Z',{target:''})).toThrow('第 1 组');
  expect(() => zonedCron('* * * * *',{start:bad,count:'1',zone:'UTC'})).toThrow('日期无效');
  expect(timeRows('2026-02-28T00:00:00.123456Z\nbad','ms','UTC')).toMatch(/毫秒后的位数已截断[\s\S]*第 2 行/);
  const output = '序号,UTC\n1,2026-01-01T00:00:00Z\n2,2026-01-01T01:00:00Z';
  expect(renderToStaticMarkup(<Calendar output={output} zone="UTC" />)).toContain('1 日 · 2 次');
});
