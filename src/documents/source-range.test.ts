import { expect, it } from 'vitest';
import { locationScroll } from './source-range';

it('keeps the full wrapped line visible when jumping to its start', () => {
  const panel = { clientHeight: 410, scrollHeight: 5500 };
  const row = { from: 8034, height: 310 };
  expect(locationScroll(panel, row, 8034)).toEqual({ y: 'start', yMargin: 50 });
  expect(locationScroll(panel, { ...row, height: 740 }, 8034)).toEqual({ y: 'start', yMargin: 0 });
  expect(locationScroll(panel, row, 8078)).toEqual({ y: 'center' });
});

it('keeps a short document in place within a scrolling workbench', () => {
  const panel = { clientHeight: 302, scrollHeight: 302 };
  expect(locationScroll(panel, { from: 65, height: 23 }, 65)).toEqual({ y: 'nearest' });
});
