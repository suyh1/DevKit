import { afterEach, expect, it, vi } from 'vitest';
import { createPreview, type Stroke } from './capture-drawing';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('reuses a clipped preview patch on a long screenshot and restores only the previous stroke', () => {
  const scratch = { clearRect: vi.fn(), drawImage: vi.fn() };
  const patch = { width: 0, height: 0, getContext: () => scratch };
  const createElement = vi.fn(() => patch);
  vi.stubGlobal('document', { createElement });
  const canvas = { width: 1000, height: 30000 };
  const ctx = { canvas, clearRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  const preview = createPreview();
  const stroke: Stroke = {
    brush: 'ink',
    color: '#fff',
    weight: 4,
    text: '',
    points: [
      { x: 10, y: 29985 },
      { x: 150, y: 29900 },
      { x: 2, y: 30000 },
    ],
  };
  preview.save(ctx, stroke);
  expect(scratch.drawImage).toHaveBeenCalledWith(canvas, 0, 29893, 157, 107, 0, 0, 157, 107);
  expect(patch.height).toBeLessThan(256);
  stroke.points.push({ x: 800, y: 0 });
  preview.restore(ctx);
  expect(ctx.clearRect).toHaveBeenCalledWith(0, 29893, 157, 107);
  expect(ctx.drawImage).toHaveBeenCalledWith(patch, 0, 0, 157, 107, 0, 29893, 157, 107);
  preview.save(ctx, stroke);
  preview.reset();
  preview.restore(ctx);
  expect(ctx.drawImage).toHaveBeenCalledTimes(1);
  expect(createElement).toHaveBeenCalledTimes(1);
  expect(patch.width * patch.height).toBe(0);
});
