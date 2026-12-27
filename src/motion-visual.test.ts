import { describe, expect, it } from 'vitest';
import {
  coordinate,
  easingAt,
  formatShadowCss,
  maxLayers,
  presetLayers,
  previewSize,
  readLayers,
  readPoints,
  shadowFit,
  shadowPreset,
} from './motion-visual';

describe('visual CSS motion', () => {
  it('preserves the coordinate format and supports overshooting Y', () => {
    expect(readPoints('0.1,1.43,0.2,-0.51')).toEqual([0.1, 1.43, 0.2, -0.51]);
    expect(readPoints('1.3,0,0,1')).toEqual(readPoints());
    expect(readPoints('a,b,c,d')).toEqual(readPoints());
    expect(coordinate(0, 1.4)).toBe(1);
    expect(coordinate(1, 1.9)).toBe(1.8);
    expect(coordinate(2, -0.2)).toBe(0);
    expect(coordinate(3, -0.594)).toBe(-0.59);
  });
  it('solves for elapsed time, preserving linear values and overshoot', () => {
    for (let i = 0; i <= 100; i++) expect(easingAt([0, 0, 1, 1], i / 100)).toBeCloseTo(i / 100, 7);
    expect(easingAt([0, 0, 0, 1], 0.125)).toBeCloseTo(0.5, 7);
    expect(easingAt([0.34, 1.45, 0.64, 1], 0.8)).toBeGreaterThan(1);
    expect(easingAt([0.5, -0.6, 0.7, 0.9], 0.08)).toBeLessThan(0);
  });
  it('round trips layer records, retaining input order and the eight layer limit', () => {
    const point = presetLayers(4);
    expect(readLayers(JSON.stringify(point))).toEqual(point);
    expect(shadowPreset(point)).toBe(4);
    expect(shadowPreset(point.slice(0, -1))).toBe(-1);
    const css = formatShadowCss(point);
    expect(css).toContain('0px 1px 2px 0px rgba(15, 40, 76, 0.18)');
    expect(css).toContain('0px 30px 56px -8px rgba(15, 40, 76, 0.14)');
    expect(formatShadowCss(point.slice(0, -1)).split('rgba(')).toHaveLength(4);
    expect(readLayers(JSON.stringify([...point, ...point, ...point]))).toHaveLength(maxLayers);
    expect(readLayers('[')).toEqual(presetLayers(0));
    expect(formatShadowCss(readLayers('[]'))).toBe('box-shadow: none;');
  });
  it('fits offset shadows with room for blur without resizing the CSS declarations', () => {
    const layers = [{ ...presetLayers(4)[0], x: -40, y: 60, blur: 80, spread: 32 }];
    const { x, y, scale } = shadowFit(layers, 330, 200);
    expect(scale).toBeLessThan(1);
    expect(165 + x - (previewSize.width / 2 + 192) * scale).toBeGreaterThanOrEqual(9.99);
    expect(100 + y + (previewSize.height / 2 + 212) * scale).toBeLessThanOrEqual(190.01);
    expect(formatShadowCss(layers)).toContain('-40px 60px 80px 32px');
    expect(shadowFit([{ ...layers[0], inset: true }], 330, 200)).toEqual({ x: 0, y: 0, scale: 1 });
  });
});
