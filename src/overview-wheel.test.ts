import { expect, it, vi } from 'vitest';
import { overviewWheel } from './overview-wheel';

it('consumes only the actual switch, including a long continuous wheel burst', () => {
  const wheel = overviewWheel();
  const canScroll = vi.fn(() => false);
  expect(wheel(0, -Infinity, 80, false, canScroll)).toBe(true);
  for (let n = 1; n < 16; n++) expect(wheel(n * 80, 0, 80, true, canScroll)).toBe(false);
  expect(canScroll).toHaveBeenCalledTimes(1);
});

it('does not bounce back or switch on a gesture already scrolling an editor or pane', () => {
  const wheel = overviewWheel();
  expect(wheel(100, 0, -80, true, () => false)).toBe(false);
  expect(wheel(600, 0, -80, true, () => true)).toBe(false);
  expect(wheel(700, 0, -80, true, () => false)).toBe(false);
  expect(wheel(900, 0, -12, true, () => false)).toBe(false);
  expect(wheel(930, 0, -18, true, () => false)).toBe(true);
});
