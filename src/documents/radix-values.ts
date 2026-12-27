import { convertRadix } from '../utilities';
export const bases = ['2', '8', '10', '16'];
export const baseNames: Record<string, string> = { 2: '二进制', 8: '八进制', 10: '十进制', 16: '十六进制' };
export function digitCount(value: string, base: string) {
  const digits = value.trim().replace(/^[+-]/, '');
  const prefix: Record<string, string> = { 2: '0b', 8: '0o', 16: '0x' };
  return digits.length - (digits.slice(0, 2).toLowerCase() === prefix[base] ? 2 : 0);
}
export function radixValue(text: string, group: boolean) {
  const value = text.toUpperCase();
  const digits = value.replace(/^-/, '');
  const offset = digits.length % 4 || 4;
  const parts = [digits.slice(0, offset)];
  if (group) for (let n = offset; n < digits.length; n += 4) parts.push(digits.slice(n, n + 4));
  return {
    value,
    length: digits.length,
    display: group ? (value.startsWith('-') ? '-' : '') + parts.join(' ') : value,
  };
}
export function radixRows(input: string, output: string, from: string, to: string, group: boolean) {
  // Use the original operand. A 4096-digit input can produce more than
  // 4096 binary digits and therefore cannot itself become a new input.
  return [to, ...bases.filter((base) => base !== from && base !== to)].map((base) => ({
    base,
    name: baseNames[base],
    ...radixValue(base === to ? output : convertRadix(input, { from, to: base }), group),
  }));
}
