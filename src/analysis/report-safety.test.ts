import { expect, it } from 'vitest';
import { pseudonym } from './tabular';
import { jsonToCsv } from '../utilities';
import { reproAnonymize } from './creative-tools';
import { contract } from './network';
import { byAnalysis } from './catalog';
import { otpBinding, otpDebug } from './geo-security-extra';
import { templateRender } from './dev-tools-extra';

it('只替换指定路径，长整数和数字拼写不被改写，不同大数不共用替名', async () => {
  const src = '[{"person":{"name":"Ada"},"order":9007199254740993,"score":1.00e3},{"person":{"name":"Ada"},"order":9007199254740992}]';
  const masked = await pseudonym(src, { keys: 'person.name', salt: 'example' });
  expect(masked).toContain('"order":9007199254740993,"score":1.00e3');
  expect(masked).not.toContain('Ada');
  const rows = JSON.parse(await pseudonym(src, { keys: 'order' }));
  expect(rows[0].order).not.toBe(rows[1].order);
  await expect(pseudonym('{"a":1,"a":2}', { keys: 'a' })).rejects.toThrow('重复');
});

it('默认正文不含可逆字典，数值字段还原不丢精度，字典不会级联替换', () => {
  const src = '{"name":"Ada","order":9007199254740993,"price":5.20}';
  const body = reproAnonymize(src, byAnalysis.get('repro-anonymize')!.options);
  const dict = reproAnonymize(src, { outputPart: 'dict' });
  expect(body).not.toMatch(/Ada|9007199254740993|DEVKIT_REPRO_DICT/);
  expect(reproAnonymize(body, { mode: 'restore', target: dict })).toBe(src);
  expect(reproAnonymize('A B ABC', { mode: 'restore', target: '{"A":"B","B":"C","ABC":"XY"}' })).toBe('B C XY');
});

it('JSON 字段名、普通长数字和同名已有字符串不碰撞，手机号按数值还原', () => {
  const src = '{"note":13812345678,"price":13812345678.50,"demo":"demo","name":"Ada","label":"name_1"}';
  const options = {terms:'demo'};
  const body = reproAnonymize(src, options);
  const dict = reproAnonymize(src, { ...options, outputPart: 'dict' });
  expect(body).toContain('"price":13812345678.50');
  expect(body).toContain('"demo":"ENTITY_1"');
  expect(JSON.parse(body).note).not.toBe(13812345678);
  expect(reproAnonymize(body, { mode:'restore', target:dict })).toBe(src);
});

it('稀疏导出预检查矩阵，允许指定列并区分 null、缺字段和空串', () => {
  const src = JSON.stringify(Array.from({length: 10_000}, (_, i) => ({ ['k' + i]: i })));
  expect(() => jsonToCsv(src, {})).toThrow('10' + '000 行 × 10000 列');
  expect(jsonToCsv(src, { columns: 'k0' }).split('\r\n')).toHaveLength(10001);
  expect(jsonToCsv('[{"a":null},{},{"a":""}]', { missingMarker: '-', nullMarker: 'NULL' })).toBe("a\r\nNULL\r\n'-\r\n");
  expect(() => jsonToCsv('[{"a":"NULL"}]', { nullMarker: 'NULL' })).toThrow('标记');
});

it('列出请求类型移除、未覆盖组合与外部引用', async () => {
  const spec = (content: object) => JSON.stringify({ openapi: '3.0.3', paths: { '/orders': { post: { requestBody: { content }, responses: {} } } } });
  const json = { 'application/json': { schema: { allOf: [{}] } } };
  const report = await contract(spec({ ...json, 'application/xml': {} }), { target: spec(json) });
  expect(report).toContain('请求类型移除 application/xml');
  expect(report).toContain('检查不完整');
  await expect(contract(spec({x: { $ref: 'first.yaml' }}), { target: spec({x: { $ref: 'second.yaml' }}) })).rejects.toThrow(/first.yaml[\s\S]*second.yaml/);
});

it('批量模板限制循环和结果长度并定位记录错误', () => {
  expect(() => templateRender('id,id\n1,2', {target:'{{id}}'})).toThrow('重复');
  expect(() => templateRender('[{"a":1},{}]', {target:'{{a}}'})).toThrow('第 2 条记录缺少字段：a');
  expect(templateRender('[{"a":1},{}]', {target:'{{#if a}}{{a}}{{else}}-{{/if}}'})).toBe('1\n-');
  const nested = '{{#each items}}'.repeat(8) + 'x' + '{{/each}}'.repeat(8);
  expect(() => templateRender('{"items":[1,2,3,4,5,6]}', {target:nested})).toThrow('步');
  expect(() => templateRender(JSON.stringify({ items: Array(100).fill(1) }), { target: '{{#each items}}' + 'a'.repeat(41000) + '{{/each}}' })).toThrow('字符');
});

it('动态码报告只含有效参数与快照时间，绑定链接需要独立操作', () => {
  const secret = byAnalysis.get('otp-debug')!.sample;
  for (const mode of ['hotp', 'totp']) {
    const input = 'otpauth://' + mode + '/demo?secret=' + secret + '&period=60&counter=1';
    const report = otpDebug(input, { timestamp: '59' });
    expect(report).not.toContain(secret);
    expect(report).not.toContain('otpauth://');
    expect(report).toContain('优先采用链接参数');
    if (mode === 'totp') expect(report).toContain('截止 1970-01-01T00:01:00.000Z');
    expect(otpBinding(input, {})).toContain('secret=' + secret);
  }
});
