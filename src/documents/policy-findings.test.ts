import {expect,it} from 'vitest';
import {corsCsp} from '../analysis/geo-security-extra';
import {policyLines} from '../analysis/policy-lines';
import {policyFindings} from './policy-findings';
const opts = { mode:'csp',origin:'https://app.example.org',resource:'script-src',testUrl:'https://cdn.example.org/main.js'};
function inspect(text:string, options: Record<string,string>=opts) {
  const lines=policyLines(text,options.mode==='cors');
  return policyFindings(corsCsp(text,options),lines,options);
}
it('allows a matching external resource while retaining the inline script risk separately',()=>{
  const script = "script-src 'self' 'unsafe-inline'\r\n   https://cdn.example.org;";
  const text = "Content-Security-Policy: default-src 'self';  "+script+" img-src 'self'";
  const data=inspect(text);
  expect(data).toMatchObject({result:'允许加载',reason:'匹配 https://cdn.example.org',rule:'script-src'});
  expect(text.slice(data.match!.from,data.match!.to)).toBe(script);
  expect(data.main).toMatchObject([{status:'高',line:data.match}]);
  expect(data.extra).toHaveLength(3);
  expect(inspect(text,{...opts,testUrl:'https://unlisted.example.com/file'}).result).toBe('被 CSP 拦截');
});
it('uses only the first CSP occurrence and preserves original item positions',()=>{
  const text="Content-Security-Policy-Report-Only: ; Script-Src 'none';;script-src *; script-src 'self' ";
  const data=inspect(text);
  expect(data.result).toBe('被 CSP 拦截');
  expect(data.match?.index).toBe(1);
  expect(data.extra.slice(0,2).map(item=>item.line?.index)).toEqual([3,4]);
  expect(data.extra[0].text).toContain('第 4 项重复');
});
it('explains self, fallback, unrestricted and audit-only outcomes',()=>{
  const local={...opts,resource:'img-src',testUrl:'https://app.example.org/img.png'};
  expect(inspect("img-src 'self'",local).reason).toBe('同源匹配');
  expect(inspect("default-src 'self'",local).rule).toBe('default-src');
  expect(inspect("style-src 'none'",local).match).toBeUndefined();
  expect(inspect("img-src 'self'",{...local,testUrl:''}).result).toBe('');
});
it('links the failing CORS check to the effective original header without losing colons',()=>{
  const text='Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Origin: https://app.example.org\r\nAccess-Control-Allow-Headers: *\r\nAccess-Control-Allow-Methods: POST';
  const data=inspect(text,{...opts,mode:'cors',method:'POST',reqHeaders:'Authorization'});
  expect(data.result).toBe('浏览器拦截');
  expect(data.match?.index).toBe(2);
  expect(data.main[0].line?.sources).toEqual(['https://app.example.org']);
  expect(data.main.at(-1)?.text).toContain('Authorization');
});
