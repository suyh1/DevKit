import { describe, expect, it } from 'vitest';
import { groupPalette, nextPaletteGroup, tabRange } from './surface-layout';
import { editorSplit, toolFamilies, toolFamily } from './tool-layout';
import { coreTools } from './tools';

describe('content-driven navigation', () => {
  it('keeps the active tab available when two independent panels shrink and grow', () => {
    for (const count of [1, 2, 20, 120]) {
      for (const index of [0, count - 1]) {
        for (const width of [320, 760, 1360, 180, 390]) {
          const { start, end, overflow } = tabRange(width, count, index);
          expect(start).toBeLessThanOrEqual(index);
          expect(end).toBeGreaterThan(index);
          expect(end).toBeLessThanOrEqual(count);
          expect(overflow).toBe(end - start < count);
          expect((end - start) * 144 + (overflow ? 44 : 0)).toBeLessThanOrEqual(Math.max(188, width));
        }
      }
    }
  });

  it('keeps the top-ranked action, stable group order and wraps group navigation', () => {
    const ranked = ['打开栏目', '继续任务', '打开工具', '进入资源', '继续任务'].map((action, rank) => ({ action, rank }));
    const entries = groupPalette(ranked);
    expect(entries.map(row => row.rank)).toEqual([0, 2, 1, 4, 3]);
    expect(nextPaletteGroup(entries, 1, 1)).toBe(2);
    expect(nextPaletteGroup(entries, 3, -1)).toBe(0);
    expect(nextPaletteGroup(entries, 0, -1)).toBe(4);
    expect(nextPaletteGroup(entries, 4, 1)).toBe(0);
    expect(nextPaletteGroup([], 0, -1)).toBe(0);
  });
});

describe('tool surfaces', () => {
  it('assigns each built-in tool to one of seven presentation families', () => {
    expect([...toolFamilies.keys()].sort()).toEqual(coreTools.map(tool => tool.id).sort());
    expect(new Set(toolFamilies.values()).size).toBe(7);
    expect(toolFamily('env', 'compare')).toBe('compare');
    expect(toolFamily('env', 'decode')).toBe('convert');
    expect(toolFamily('ulid', 'parse')).toBe('inspect');
    expect(toolFamily('snowflake', 'generate')).toBe('generate');
    expect(toolFamily('external-demo')).toBeUndefined();
  });

  it('reserves space for two documents and the handle in either panel', () => {
    for (const width of [0, 320, 599, 760, 899]) expect(editorSplit(width, 50).available).toBe(false);
    for (const width of [900, 901, 960, 1100, 1200, 1800, 2560]) {
      for (const ratio of [0, 25, 50, 75, 100]) {
        const layout = editorSplit(width, ratio);
        expect(layout.available).toBe(true);
        const left = width * layout.ratio / 100;
        expect(left).toBeGreaterThanOrEqual(420);
        expect(width - 12 - left).toBeGreaterThanOrEqual(420);
      }
    }
  });
});
