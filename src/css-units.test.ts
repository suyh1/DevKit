import { expect, it } from 'vitest';
import { cssBasis, cssUnits, dimensionRows, equation, inverseDimensions, unitPreview } from './css-units';
import { clampValues } from './analysis/upgrades';

const root = { from: 'px', to: 'rem', base: '16', viewport: '0' };
it('keeps decimal values aligned with their calculation and copied result', () => {
  const values = cssUnits('16px\n24px\n-8\n1.5px\n64px', root);
  expect(values).toBe('1rem\n1.5rem\n-0.5rem\n0.09375rem\n4rem');
  expect(equation('  1.5 px', values.split('\n')[3], root)).toBe('1.5 px ÷ 16 = 0.09375 rem');
  expect(() => cssBasis({ ...root, base: '0' })).toThrow('字体基准');
  const ratio = { ...root, from: 'em', to: 'vw', viewport: '1000' };
  expect(equation('-2em', cssUnits('-2em', ratio), ratio)).toBe('-2 em × 16 ÷ (1000 ÷ 100) = -3.2 vw');
});
it('preserves text around a single edit, including line ends, indentation and trailing blank lines', () => {
  const input = ' \r\n  16px\r\n   -8 px   \r\n 1.5\r\n\r\n';
  const source = dimensionRows(input);
  expect(source.lines.length).toBe(3);
  expect(source.replace(1, '-8.5', 'px')).toBe(input.replace('-8', '-8.5'));
  expect(source.replace(2, '2px', 'px')).toBe(input.replace('1.5', '2px'));
  expect(source.replace(0, '+.5', 'px')).toBe(input.replace('16', '+.5'));
  expect(() => cssUnits(source.replace(1, '2rem', 'px'), root)).toThrow('第 2 行');
});
it('reverses generated small dimensions without introducing invalid exponent input', () => {
  const output = cssUnits('0.00000016px\n-1.5px', root);
  expect(output).toBe('1e-8rem\n-0.09375rem');
  const reverse = inverseDimensions(output, 'rem');
  expect(cssUnits(reverse, { ...root, from: 'rem', to: 'px' })).toBe('1.6e-7px\n-1.5px');
});
it('caps only the preview of oversized descending type, retaining the actual endpoints for CSS', () => {
  const c = clampValues({ fromWidth: '320', toWidth: '1280', fromSize: '160', toSize: '100' });
  expect(c.css).toBe('clamp(100px, 180px - 6.25vw, 160px)');
  expect(c.slope * c.w1 + c.intercept).toBe(160);
  expect(c.slope * c.w2 + c.intercept).toBe(100);
});

it('copies every valid row across the page boundary without shifting invalid edits', () => {
  const lines = Array.from({ length: 45 }, (_, index) => (index + 1) * 16 + 'px');
  lines[29] = 'bad';
  const result = unitPreview(lines, root);
  expect(result.firstError).toBe(29);
  expect(result.count).toBe(44);
  expect(result.values.slice(28, 31)).toEqual(['29rem', '', '31rem']);
  expect(result.text.split('\n').slice(28, 31)).toEqual(['29rem', '31rem', '32rem']);
  expect(() => cssUnits(lines.join('\n'), root)).toThrow('第 30 行');
  lines[29] = '480px';
  expect(unitPreview(lines, root).text).toBe(cssUnits(lines.join('\n'), root));
});
