import { describe, expect, it } from 'vitest';
import { fitScale, flexMetrics } from './flex-view';
import { flexCss, flexStyle } from './visual-tools';

describe('Flex layout inspector', () => {
  it('keeps old tasks at 200 px and exports the selected container size', () => {
    expect(flexCss({ width: '360' })).toContain('height: 200px;');
    const css = flexCss({ direction: 'row-reverse', width: '224', height: '280' });
    expect(css).toContain('flex-direction: row-reverse;');
    expect(css).toContain('width: 224px;\n  height: 280px;');
    expect(flexCss({ width: '1e3' })).toContain('width: 1000px;');
    for (const height of ['', 'NaN', '0', '12.5', '1201', '200; color: red']) {
      expect(() => flexCss({ height })).toThrow('高度');
    }
  });
  it('uses actual item widths and gaps for wrapping, including exact boundaries', () => {
    const get = (width: number, wrap = 'wrap') =>
      flexMetrics(flexStyle({ width: String(width), height: '280', direction: 'row-reverse', wrap }));
    expect(get(195).count).toBe('三行');
    expect(get(196).count).toBe('两行');
    expect(get(224)).toMatchObject({
      firstTwo: 196,
      all: 300,
      axis: { arrow: '←', start: '右' },
      lines: [['B', 'A'], ['C']],
    });
    expect(get(299).count).toBe('两行');
    expect(get(300).lines).toEqual([['C', 'B', 'A']]);
    expect(get(120, 'nowrap').count).toBe('单行');
    expect(get(224, 'wrap-reverse').lines).toEqual([['C'], ['B', 'A']]);
  });
  it('uses the unequal element heights for column layout', () => {
    const get = (height: string) => flexMetrics(flexStyle({ height, direction: 'column', gap: '20' }));
    expect(get('107').count).toBe('三列');
    expect(get('108')).toMatchObject({ firstTwo: 108, all: 164, lines: [['A', 'B'], ['C']] });
    expect(get('164').count).toBe('单列');
  });
  it('fits large containers without scaling up or shrinking captions', () => {
    const small = { width: 120, height: 350 },
      large = { width: 1200, height: 200 };
    expect(fitScale(600, 400, [large])).toBe(0.5);
    expect(fitScale(600, 175, [small])).toBe(0.5);
    expect(fitScale(1200, 400, [small])).toBe(1);
    expect(fitScale(774, 400, [small, large])).toBeCloseTo(0.5, 4);
    expect(fitScale(250, 500, [large, small])).toBeCloseTo(250 / 1200);
  });
});
