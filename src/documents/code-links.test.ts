import { describe, it, expect } from 'vitest';
import { runAnalysis, type AnalysisDetails } from '../analysis/run';
import { cache, cookie } from '../analysis/network';
import { cookieChecks } from '../analysis/cookie-checks';
import { cacheReading } from '../analysis/response-time';
import { jsonToTypescript, type GeneratedType } from '../generators';
import { typeCandidates, typesToJson, type SampleField } from '../type-samples';
import { generatedCode, jsonFields, sourceFields } from './type-links';
import { pairedSql, keywordAt } from './sql-links';
import { lineTarget } from '../editor-jump';
import { createRequestReader, generatorMethod } from '../http-builder';
import { httpCode } from '../http-code';
import { upgrade } from '../analysis/upgrades';
describe('document positions and retained source', () => {
  it('uses the physical operation key in each OpenAPI document, including quoted YAML keys', async () => {
    const input = 'openapi: 3.0.3\npaths:\n  /things:\n    "get": {}\n    post: {}\n';
    const target = '{"openapi":"3.0.3","paths":{"/things":{"post":{},"put":{}}}}';
    const details: AnalysisDetails = {};
    const text = await runAnalysis('openapi-diff', input, { target }, details);
    expect(await runAnalysis('openapi-diff', input, { target })).toBe(text);
    const { left, right, added, changes } = details.contract!;
    const key = left.operations.get('GET /things')!;
    expect(input.slice(key.start, key.end)).toContain('get');
    expect(key.line).toBe(4);
    expect(right.operations.get('POST /things')?.line).toBe(1);
    expect(added).toEqual(['PUT /things']);
    expect(changes.some((c) => c.removed)).toBe(true);
  });
  it('accounts for age before receipt, observation time and midnight exactly once', () => {
    const received = '2026-01-31T23:59:00Z';
    const text = cache('Cache-Control: max-age=600\nAge: 60\nETag: "weekend"', { received, at: '2026-02-01T00:03:30Z' });
    const reading = cacheReading(text, received);
    expect(reading).toMatchObject({
      initial: 60,
      remaining: 270,
      age: 330,
      elapsed: 270,
      conditional: ['If-None-Match: "weekend"'],
    });
    expect(reading.expiry).toBe('2026-02-01 00:08:00 UTC');
  });
  it('directs cookie failures to their own fields without including cookie values', async () => {
    const source = 'sid=private; Secure; Path=/admin; SameSite=Strict\n\nother=private; SameSite=None';
    const options = {
      origin: 'https://app.example.org/',
      url: 'http://app.example.org/home',
      page: 'https://elsewhere.net/',
      method: 'POST',
      at: '2026-01-01T00:00:00Z',
    };
    const verdicts = cookieChecks(await cookie(source, options), source, options);
    expect(verdicts.map((v) => v.line)).toEqual([1, 3]);
    expect(verdicts[0].errors.map((e) => e.target)).toEqual(expect.arrayContaining(['url', 'page']));
    expect(verdicts[1].errors.map((e) => e.target)).toContain('input');
    expect(JSON.stringify(verdicts)).not.toContain('private');
  });
  it('keeps repeated keys in nested arrays distinct from the root and the TS sample', () => {
    const input = '{"id":"1","child":[{"id":1},{"id":2}],"__proto__":3}';
    const trace: GeneratedType[] = [];
    const result = jsonToTypescript(
      input,
      { rootName: 'Parent', value: 'include' },
      JSON.stringify(JSON.parse(input), null, 2),
      trace,
    );
    const code = generatedCode(result, trace, false);
    const top = code.index.byPath(['id']),
      inner = code.index.byPath(['child', 'id']);
    expect(top?.owner).toBe('Parent');
    expect(inner?.owner).toBeTruthy();
    expect(inner?.owner).not.toBe(top?.owner);
    const fields = jsonFields(code.instance, true);
    expect(fields.fields.filter((f) => f.path.join('.') === 'child.id')).toHaveLength(2);
    expect(fields.index.byPath(['__proto__'])).toBeDefined();
  });
  it('matches CRLF source offsets and retains omitted optional fields', async () => {
    const source = 'type Address = { city: string }\r\ninterface User {\r\n  address: Address;\r\n  id?: string;\r\n}';
    const options = { language: 'ts', rootName: 'User', optional: 'exclude' };
    expect(await typeCandidates(source, options)).toEqual(['Address', 'User']);
    const trace: SampleField[] = [];
    const result = await typesToJson(source, options, trace);
    const fields = sourceFields(source, trace);
    expect(fields.byPath(['id'])).toMatchObject({ line: 4, skipped: true, optional: true });
    expect(fields.byPath(['address', 'city'])?.line).toBe(1);
    expect(jsonFields(result).index.byPath(['id'])).toBeUndefined();
  });
  it('links actual SQL keywords per statement, ignoring literals and comments', () => {
    const left = "select 'join' from a -- join\njoin b on a.id=b.id;\nselect * from x join y on y.id=x.id;";
    const right = "SELECT\n  'join'\nFROM\n  a -- join\n  JOIN b ON a.id=b.id;\nSELECT * FROM x\nJOIN y ON y.id=x.id;";
    const pairs = pairedSql(left, right, 'postgresql');
    expect(pairs.filter((p) => p.input.word === 'JOIN').map((p) => [p.input.line, p.output.line])).toEqual([
      [2, 5],
      [3, 7],
    ]);
    expect(keywordAt(pairs, 'output', right.lastIndexOf('JOIN') + 1, 7)?.input.statement).toBe(2);
  });
  it('keeps relative jumps and rejects a missing target or an out-of-range line', () => {
    expect(lineTarget('+2:3', 3, 8)).toEqual({ line: 5, column: 3 });
    expect(lineTarget('50%', 1, 80)?.line).toBe(40);
    expect(lineTarget('0', 1, 8)).toBeUndefined();
    expect(lineTarget('9', 1, 8)).toBeUndefined();
    expect(lineTarget('', 1, 8)).toBeUndefined();
  });
  it('detaches GET and HEAD payloads without rounding integers or dropping other fields', () => {
    const source =
      '{"method":"POST","url":"https://example.org/a","body":{"id":900719925474099312},"headers":{"Cookie":"example"}}';
    const read = createRequestReader(true);
    const get = generatorMethod(read(source), 'GET');
    const head = generatorMethod(read(get.source), 'HEAD', get.detached);
    const post = generatorMethod(read(head.source), 'POST', head.detached);
    for (const s of [get, head]) {
      expect(s.source).not.toContain('9007199');
      expect(httpCode(s.source, { style: 'axios' })).not.toContain('"data"');
    }
    expect(post.source).toBe(source);
    expect(post.detached).toBeUndefined();
  });
  it('keeps the cURL draft intact when redacting preview headers', async () => {
    const output = await upgrade(
      'http-code',
      "curl 'https://example.org/?q=visible' -H 'Authorization: Bearer demo' --data-raw 'ok=body'",
      { style: 'axios', maskHeaders: 'on' },
    );
    const separator = output.indexOf('\n\n');
    expect(JSON.parse(output.slice(0, separator)).headers.Authorization).toBe('Bearer demo');
    const code = output.slice(separator + 2);
    expect(code).toContain('visible');
    expect(code).toContain('ok=body');
    expect(code).toContain('<redacted>');
    expect(code).not.toContain('Bearer demo');
  });
});
