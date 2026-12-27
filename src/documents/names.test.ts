import { expect, it } from 'vitest';
import { namingInfo, spellingPreview } from './names';
import { transformText } from '../utilities';

it('previews the current first line only for small naming samples', () => {
  const inputs = 'HTTPServer_port\r\nUserInfo';
  expect(spellingPreview(inputs, 'camel').map((v) => v.text)).toEqual(['httpServerPort', 'HttpServerPort']);
  expect(spellingPreview(inputs, 'dedupe')).toEqual([]);
  expect(spellingPreview('a\nb\nc\nd', 'snake')).toEqual([]);
});
it('distinguishes changed pairs from output line counts, retaining blank lines', () => {
  const input = 'item_1\r\nitem2\r\n\r\nitem2';
  const check = (mode: string) => namingInfo(input, transformText(input, { mode }), mode);
  expect(check('camel')).toMatchObject({ source: 4, result: 4, changed: 1 });
  expect(check('camel').rows?.[2]).toEqual({ name: '', result: '', line: 3 });
  expect(check('dedupe')).toEqual({ source: 4, result: 3 });
  expect(check('sort')).toEqual({ source: 4, result: 4 });
  expect(namingInfo('', '', 'camel').rows).toEqual([]);
  expect(namingInfo('x\n'.repeat(1000), 'x\n'.repeat(1000), 'camel').rows).toBeUndefined();
});
