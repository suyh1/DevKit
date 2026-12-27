import { describe, expect, it } from 'vitest';
import { fittedCapture, physicalPoint, strokeLabel } from './capture-view';
import type { Stroke } from './capture-drawing';

describe('capture viewport', () => {
  const space = { width: 1200, height: 640 };
  it('centres small icons with bounded enlargement and fits charts inside available height', () => {
    expect(fittedCapture({ width: 128, height: 128 }, space)).toBe(3);
    expect(fittedCapture({ width: 960, height: 640 }, space)).toBe(1);
    expect(fittedCapture({ width: 960, height: 640 }, { width: 900, height: 320 })).toBe(0.5);
    expect(fittedCapture({ width: 128, height: 128 }, { width: 250, height: 250 })).toBeLessThan(2);
  });

  it('makes stitched pages scroll vertically without shrinking to a narrow strip', () => {
    expect(fittedCapture({ width: 1800, height: 24000 }, space)).toBe(0.6666);
    expect(fittedCapture({ width: 640, height: 2000 }, space)).toBe(1);
  });

  it('maps pointer edges to physical pixels independent of display zoom', () => {
    const shown = { width: 768, height: 432 };
    const actual = { width: 1920, height: 1080 };
    expect(physicalPoint(shown, actual, 384, 216)).toEqual({ x: 960, y: 540 });
    expect(physicalPoint(shown, actual, 768, 432)).toEqual({ x: 1920, y: 1080 });
    expect(physicalPoint(shown, actual, -100, 500)).toEqual({ x: 0, y: 1080 });
    expect(physicalPoint({ width: 0, height: 0 }, actual, 30, 20)).toEqual({ x: 0, y: 0 });
  });

  it('labels reversed rectangles, text and brush size without exposing generated ids', () => {
    const stroke: Stroke = {
      brush: 'box',
      color: '#123456',
      weight: 3,
      text: '导出峰值 93',
      points: [
        { x: 242, y: 238 },
        { x: 12, y: 70 },
      ],
    };
    expect(strokeLabel(stroke)).toBe('矩形 · 230 × 168 px');
    expect(strokeLabel({ ...stroke, brush: 'text' })).toBe('导出峰值 93');
    expect(strokeLabel({ ...stroke, brush: 'arrow' })).toBe('箭头 · 3 px');
  });
});
