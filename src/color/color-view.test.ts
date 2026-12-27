import { describe, expect, it } from 'vitest';
import {
  colorFormats,
  contrastReport,
  gradientCss,
  hexColor,
  mixColors,
  parseColor,
  shadeColors,
} from '../colors';
import {
  editableColor,
  fromHsv,
  mirrorStops,
  moveStop,
  readColor,
  restoreFavorites,
  sampleColors,
  samplePoint,
  toHsv,
} from './color-view';

describe('color input and sampling', () => {
  it('leaves invalid input empty and preserves native picker alpha', () => {
    expect(readColor('invalid-color').color).toBeUndefined();
    expect(editableColor(parseColor('#00FF0080'))).toBe('rgb(0 255 0 / 50.2%)');
  });
  it('samples original coordinates rather than CSS-scaled pixels', () => {
    const canvas = { width: 640, height: 240 };
    expect(sampleColors).toHaveLength(8);
    expect(sampleColors[Math.floor((120 / canvas.width) * sampleColors.length)]).toBe('#147D64');
    expect(samplePoint(canvas, 429.5, 196.7)).toEqual({ x: 429, y: 196 });
    expect(samplePoint(canvas, -2, 240)).toEqual({ x: 0, y: 239 });
  });
  it('maps HSV plane positions exactly and round trips primaries, grey and alpha', () => {
    const color = parseColor('#147D64');
    const point = toHsv(color);
    expect(point.h).toBeCloseTo(165.7143, 4);
    expect(point.s).toBe(0.84);
    expect(1 - point.v).toBeCloseTo(0.509804, 6);
    for (const value of [...sampleColors, '#F00000', '#000000', '#808080', '#FFFFFF', '#44AA8880']) {
      const c = parseColor(value);
      expect(hexColor(fromHsv(toHsv(c), c.a))).toBe(value);
    }
  });
  it('restores ordered favorites after newer entries and reports overflow without counting duplicates', () => {
    const original = Array.from({ length: 40 }, (_, i) => '#' + i.toString(16).padStart(6, '0').toUpperCase());
    expect(restoreFavorites([], original)).toEqual({ colors: original, skipped: 0 });
    const result = restoreFavorites(['#FF0000', original[4]], original);
    expect(result.skipped).toBe(1);
    expect(result.colors).toHaveLength(40);
    expect(result.colors.slice(0, 4)).toEqual(['#FF0000', original[4], original[0], original[1]]);
  });
});
describe('color tool targets', () => {
  const start = parseColor('#147D64'),
    white = parseColor('#FFFFFF');
  it('accepts all seven ordered stops and refuses an eighth', () => {
    const seven = sampleColors.slice(0, 7).map(parseColor);
    expect(gradientCss(seven, 135, 'linear', [0, 15, 30, 45, 60, 80, 100])).toContain('#147D64 15%');
    expect(() => gradientCss([...seven, white])).toThrow(/2–7/);
  });
  it('mirrors non-equidistant stops in order and keeps edited positions within their neighbours', () => {
    const values = [12, 40, 79.25].map((position, i) => ({ position, id: String(i), value: sampleColors[i] }));
    const mirrored = mirrorStops(values);
    expect(mirrored.map((s) => s.position)).toEqual([20.75, 60, 88]);
    expect(mirrorStops(mirrored)).toEqual(values);
    expect(moveStop(values, '1', 93)[1].position).toBe(79.25);
    expect(moveStop(values, '1', 0)[1].position).toBe(12);
    expect(moveStop(values, '1', NaN)).toBe(values);
  });
  it('compares every opaque matrix color against itself without rounding the rating', () => {
    for (const color of shadeColors(start)) expect(contrastReport(color, color).ratio).toBe(1);
    expect(contrastReport(start, white).ratio.toFixed(2)).toBe('5.06');
    expect(contrastReport(parseColor('black'), parseColor('transparent'), parseColor('black')).ratio).toBe(1);
  });
  it('preserves the mix on exchange and distinguishes linear-light and sRGB results', () => {
    expect(colorFormats(mixColors(start, white, 0.5)).HEX).toBe('#8ABEB2');
    expect(colorFormats(mixColors(start, white, 0.5, 'linear')).HEX).toBe('#BCCCC6');
    expect(hexColor(mixColors(start, white, 0.3))).toBe('#5BA493');
    for (const space of ['srgb', 'linear']) {
      for (let percent = 0; percent <= 100; percent++) {
        const value = mixColors(start, white, percent / 100, space);
        expect(value).toEqual(mixColors(white, start, (100-percent) / 100, space));
      }
    }
  });
});
