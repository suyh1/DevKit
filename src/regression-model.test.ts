import { describe, expect, it } from 'vitest';
import { compareRuns, fingerprint, inspectReport, junit, parseCases, parseSummary, summary, type ResultRow } from './regression-model';

describe('逐行集合回归', () => {
  it('keeps quoted CSV values, empty cells and public case IDs separate', () => {
    const rows = parseCases('\uFEFF_caseId,token,name\r\none,"a,b",\r\ntwo,,"quoted ""value"""', 'csv');
    expect(rows[0].fields).toEqual([['token','a,b'],['name','']]);
    expect(rows[1].fields).toEqual([['token',''],['name','quoted "value"']]);
    expect(rows[1].key).toBe(parseCases('[{"name":"Bob","_caseId":"two","token":"other"}]', 'json')[0].key);
    expect(parseCases('[{"ok":false,"amount":0}]', 'json')[0].fields).toEqual([['ok','false'],['amount','0']]);
    for (const bad of ['a,a\n1,2', 'baseUrl\nvalue', '_caseId\n1\n1', 'a,b\n2', 'token\n'+'x'.repeat(8193), 'id\n'+'1\n'.repeat(201)])
      expect(() => parseCases(bad, 'csv')).toThrow();
    for (const bad of ['[{"a":"a"},{"b":3}]', '[{"v":{}}]', '[null]', '[{"a":1,"a":2}]', '[]', '[{"a":1e999}]'])
      expect(() => parseCases(bad, 'json')).toThrow();
  });
  const row = (step: string, status: ResultRow['status']): ResultRow =>
    ({ caseKey: 'single', step: fingerprint(step), rule: fingerprint('2026'), status, ms: 4 });
  it('preserves skipped and unexecuted rows across repeated partial runs and isolates ambiguous pairs', () => {
    const prior = summary('orders', 'fixture', [row('1', 'skip'), row('2', 'pending'), row('3', 'cancelled'), row('4', 'fail')]);
    const duplicate = { ...prior, rows: [...prior.rows, row('4', 'pass')] };
    const parsed = inspectReport(JSON.stringify(duplicate));
    expect(() => parseSummary(JSON.stringify(duplicate))).toThrow(/重复/);
    for (const [before, after] of [[prior, parsed.run!], [parsed.run!, prior]]) {
      const result = compareRuns(before, after);
      expect(result.comparable).toBe(3);
      expect(result.changes.map(item => item.split(' · ')[0])).toEqual(['跳过', '未运行', '已取消']);
      expect(result.duplicates).toHaveLength(1);
      expect(result.duplicates[0]).toContain('未配对');
    }
  });
  it('only exposes version, time and aggregate count from incompatible files', () => {
    const newer = { schema: 'devkit-regression-v2', at: '2026-01-03T00:00:00.000Z', rows: [{ status: 'pass', secret: 'HEADER_VALUE' }] };
    expect(inspectReport(JSON.stringify(newer))).toEqual({ version: 2, at: newer.at, total: 1 });
    expect(() => inspectReport(JSON.stringify({ ...newer, schema: 'devkit-regression-v1' }))).toThrow();
    expect(() => inspectReport(JSON.stringify({ ...newer, schema: 'unrelated' }))).toThrow();
  });
  it('compares stable IDs across ordering, environment and rule changes', () => {
    const a = summary('project', 'local', [row('a','pass'),row('b','fail'),row('c','pass'),row('d','pass')]);
    const b = summary('project', 'qa', [row('c','pending'),row('b','pass'),row('a','fail'),{...row('d','fail'), rule:fingerprint('changed')}]);
    expect(compareRuns(a, {...a,rows:[...a.rows].reverse()}).changes).toEqual([]);
    const report = compareRuns(a, parseSummary(JSON.stringify(b)));
    expect(report.crossEnvironment).toBe(true);
    const unkeyed = (status: ResultRow['status']) => summary('project','qa',[{...row('a',status), caseKey:'row-1'}]);
    expect(compareRuns(unkeyed('fail'), unkeyed('pass'))).toMatchObject({changes:[], comparable:0, unmatched:[1,1]});
    expect(report.changes.map(x=>x.split(' · ')[0])).toEqual(['新增失败','恢复','未运行','规则已变更']);
    expect(() => compareRuns(a, summary('other','local',b.rows))).toThrow();
    expect(() => parseSummary(JSON.stringify({...b, rows:[...b.rows, b.rows[0]]}))).toThrow();
    expect(() => parseSummary(JSON.stringify({...b, rows:[{...b.rows[0], status:'constructor'}]}))).toThrow();
  });
  it('only retains summary fields and exports valid JUnit with skipped and cancelled cases', () => {
    const run = summary('secret-project','secret-env',[row('a','fail'),row('b','skip'),row('c','cancelled')]);
    const clean = parseSummary(JSON.stringify({ ...run, token:'SAMPLE_TOKEN', rows:run.rows.map(r=>({...r, raw:'AUTH_SECRET'})) }));
    expect(JSON.stringify(clean)).not.toMatch(/secret-|SAMPLE_TOKEN|AUTH_SECRET/);
    const xml = junit({...clean,collection:'<&"'});
    expect(xml).toContain('name="&lt;&amp;&quot;"');
    expect(xml).toContain('tests="3" failures="1" skipped="2"');
    expect(xml.match(/<testcase/g)).toHaveLength(3);
  });
});
