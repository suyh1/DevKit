import { rootCertificates } from 'node:tls';
import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { transform } from '../tools';
import { checksumPaths } from '../FileChecksums';
import ResultView from '../ResultView';
import { stateRbacVerify } from './creative-tools';
import { analyzeFile } from './file-analysis';
import { runAnalysis } from './run';
import { uuid7 } from './upgrades';

it('can inspect a second certificate in a bundle and gives an explicit index bound', async () => {
  const pem = new File([rootCertificates.slice(0,2).join('\n')], 'bundle.pem');
  const second = await analyzeFile('cert-inspect', pem, {certificateIndex:'2'});
  const expected = await analyzeFile('cert-inspect',new File([rootCertificates[1]], 'single.pem'), {});
  expect(second.rows).toBe(expected.rows);
  expect(second.summary).toContain('2 / 2');
  await expect(analyzeFile('cert-inspect',pem,{certificateIndex:'3'})).rejects.toThrow('1 到 2');
});

it('rejects partial generation counts and time overflows', async () => {
  for (const input of ['1.5','1x','0x10','1e2']) {
    expect(() => runAnalysis('snowflake',input,{mode:'generate'})).toThrow();
    await expect(transform('uuid',input)).rejects.toThrow();
    expect(() => uuid7(input)).toThrow();
  }
  expect(() => runAnalysis('snowflake','1',{mode:'generate',preset:'custom',epoch:'0',seqBits:'16'})).toThrow('时间超出');
  expect(() => uuid7('-1')).toThrow('数量');
});

it('resolves CSP self using the page origin and reports ignored directives', async () => {
  const report = await runAnalysis('cors-csp',"script-src 'self'; script-src 'none'",{mode:'csp',origin:'https://app.example.org/index',testUrl:'https://app.example.org/main.js'});
  expect(report).toContain('第 2 项重复');
  expect(report).toContain('允许加载');
});

it('distinguishes dead chains, cycles and terminal states; keeps RBAC order', () => {
  const report = stateRbacVerify('initial: start\nfinals: done\nstart -> a: next\na -> b: wait\nb -> a: retry\nstart -> end: stop', {});
  expect(report).toContain('无终态路径,start');
  expect(report).toContain('无终态死循环,a');
  expect(report).toContain('死胡同状态,end');
  const roles = { reader: ['parent'] };
  const rules = [{effect:'allow',role:'reader',resource:'*',action:'read'}, {effect:'deny',role:'parent',resource:'data',action:'read'}];
  expect(stateRbacVerify(JSON.stringify({roles,rules}),{mode:'rbac',target:'reader|data|read'})).toContain('#1(allow:reader), #2(deny:parent)');
});

it('preflights complete paths before calculating and conceals generated passwords', async () => {
  const file = new File([], 'a.txt');
  Object.defineProperty(file,'webkitRelativePath',{value:'top/invalid\nsub/a.txt'});
  expect(() => checksumPaths([file])).toThrow('相对路径');
  const text = await transform('password','',{length:'256',count:'100'});
  expect(text.split('\n')).toHaveLength(100);
  const html = renderToStaticMarkup(<ResultView toolId="password" text={text} source="" onCopy={() => {}} />);
  expect(html).not.toContain(text.split('\n')[0]);
  expect(html.match(/复制第 /g)).toHaveLength(50);
});

it('handles pasted Bearer prefixes and optional per-row ULID diagnostics', async () => {
  const jwt = 'Bearer ' + btoa('{}').replace(/=/g,'') + '.' + btoa('{"exp":"bad"}').replace(/=/g,'') + '.';
  expect(await transform('jwt',jwt)).toContain('无效时间声明');
  const ids = JSON.parse(await transform('ulid','bad\n00000000000000000000000000',{mode:'parse',invalid:'report'}));
  expect(ids[0].error).toContain('第 1 行');
  expect(ids[1].timestamp).toBe(0);
});
