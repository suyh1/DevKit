import { expect, it } from 'vitest';
import { decodeJwt } from '../utilities';
import { tokenRows, tokenSections } from './token-claims';

const part = (raw: string) => Buffer.from(raw, 'utf8').toString('base64url');
function example(payload: string) {
  return decodeJwt(part('{"alg":"HS256"}') + '.' + part(payload) + '.sample');
}
it('leaves the original JSON tokens in claim order, including large numeric IDs and empty strings', () => {
  const raw = '{"sub":9007199254740993739,"email":"","name":" Alice ","data":[1,2]}';
  const { header, payload, dates, signature } = tokenSections(example(raw));
  expect(payload.raw).toBe(raw);
  expect(tokenRows(payload, '').map((row) => row.display)).toEqual([
    '9007199254740993739',
    '""',
    '" Alice "',
    '[1,2]',
  ]);
  expect(tokenRows(header, 'hs256')).toMatchObject([{ key: 'alg', raw: '"HS256"' }]);
  expect(dates.size).toBe(0);
  expect(signature).toBe('sample');
});
it('associates UTC interpretations with their original claims after filtering', () => {
  const { payload, dates } = tokenSections(example('{"iat":0,"exp":-0.25,"__proto__":"x","nbf":"abc"}'));
  expect(tokenRows(payload, '1970', dates)).toMatchObject([
    { index: 1, key: 'iat', when: '1970-01-01T00:00:00.000Z' },
  ]);
  expect(tokenRows(payload, 'exp', dates)).toMatchObject([
    { index: 2, key: 'exp', when: '1969-12-31T23:59:59.750Z' },
  ]);
  expect(tokenRows(payload, 'nbf', dates)[0].when).toContain('无效时间');
  expect(tokenRows(payload, '__proto__', dates)[0].when).toBeUndefined();
  expect(() => tokenSections('{"header":null}')).toThrow('重新解码');
});
