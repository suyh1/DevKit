import { expect, it } from 'vitest';
import { convertRadix } from '../utilities';
import { digitCount, radixRows, radixValue } from './radix-values';
it('groups from the low bits without copying separators or rounding', () => {
  const input = '9007199254740993';
  const main = convertRadix(input, { from: '10', to: '16' });
  const [hex, binary] = radixRows(input, main, '10', '16', true);
  expect(hex.display).toBe('20 0000 0000 0001');
  expect(convertRadix(hex.value, { from: '16', to: '10' })).toBe(input);
  expect(binary.value).toBe('1' + '0'.repeat(52) + '1');
});
it('retains signs and leading zeros as entered and counts only digits', () => {
  expect(digitCount(' -0x000fF ', '16')).toBe(5);
  expect(digitCount('+0b0011', '2')).toBe(4);
  expect(digitCount('0bad', '16')).toBe(4);
  expect(radixValue('-aafff', true)).toEqual({ value: '-AAFFF', display: '-A AFFF', length: 5 });
});
it('derives auxiliary representations from a valid original at the exact length limit', () => {
  const input = 'f'.repeat(4096);
  const main = convertRadix(input, { from: '16', to: '2' });
  const [bits, octal, integer] = radixRows(input, main, '16', '2', false);
  expect(bits.display).toBe('1'.repeat(16384));
  expect(octal.length).toBe(5462);
  expect(integer.value).toBe(BigInt('0x' + input).toString(10));
});
