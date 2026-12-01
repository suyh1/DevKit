import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { Options } from '../tools';
import { geoSignature, validateGeoOptions } from './geo-options';
import * as reference from '../geo-config';

type Recorded = { fn: 'validateGeoOptions' | 'geoSignature'; args: [Options] | [string, Options]; ok?: unknown; error?: string };

it('matches the original coordinate settings and signatures through the shipped Wasm', () => {
  const corpus = readFileSync('rust/geo-config-rs/cases.jsonl', 'utf8').trim().split(/\r?\n/);
  for (const line of corpus) {
    const row: Recorded = JSON.parse(line);
    const run = row.fn === 'geoSignature'
      ? () => geoSignature(...row.args as [string, Options])
      : () => validateGeoOptions(...row.args as [Options]);
    if (row.error) expect(run).toThrow(row.error);
    else expect(run()).toEqual(row.ok);
  }
});

it('retains UTF-16, extension identity and accessor order in real workspace objects', () => {
  const extension = Symbol('extension');
  const opaque = { anything: 6n };
  let reads = 0;
  const options = Object.create({ inherited: true });
  options[extension] = opaque;
  options['\ud800'] = opaque;
  Object.defineProperty(options, '__proto__', { enumerable: true, value: 'user data' });
  Object.defineProperty(options, 'lon', { enumerable: true, get() {
    reads++;
    return '\ud800';
  } });
  const result = validateGeoOptions(options);
  expect(reads).toBe(1);
  expect(Reflect.ownKeys(result)).toEqual(Reflect.ownKeys(reference.validateGeoOptions(options)));
  expect(Reflect.get(result, extension)).toBe(opaque);
  expect(result['\ud800']).toBe(opaque);
  expect(Object.hasOwn(result, '__proto__')).toBe(true);
  for (const text of ['a\ud800', '\udfff'.repeat(200), '🙂'.repeat(100)]) {
    for (const mode of ['circle', 'convert', 'extract']) {
      const fields = { mode, lon: text, centerLon: text, lat: '', radius: text };
      expect(geoSignature(text, fields)).toBe(reference.geoSignature(text, fields));
      expect(validateGeoOptions(fields)).toEqual(reference.validateGeoOptions(fields));
    }
  }
  expect(() => validateGeoOptions({ lon: '\ud800'.repeat(201) })).toThrow('坐标或半径输入过长。');
});

it('preserves original coercion order for untyped precision values', () => {
  const calls: string[] = [];
  const precision = { [Symbol.toPrimitive](hint: string) { calls.push(hint); return '2'; } };
  const old = { decimals: precision } as unknown as Options;
  expect(validateGeoOptions(old).decimals).toBe(precision);
  expect(calls).toEqual(['string', 'number']);
  calls.length = 0;
  expect(() => validateGeoOptions({ ...old, mode: 'bad' })).toThrow('经纬度选项 mode 无效。');
  expect(calls).toEqual([]);
});
