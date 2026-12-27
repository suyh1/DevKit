import type { flexStyle } from './visual-tools';

export type FlexStyle = ReturnType<typeof flexStyle>;
export const itemWidth = 92;
export const itemHeights = [36, 52, 36];
export const axes = {
  row: { arrow: '→', start: '左', label: '横向' },
  'row-reverse': { arrow: '←', start: '右', label: '横向反转' },
  column: { arrow: '↓', start: '上', label: '纵向' },
  'column-reverse': { arrow: '↑', start: '下', label: '纵向反转' },
};
export const properties = {
  direction: 'flex-direction',
  wrap: 'flex-wrap',
  justify: 'justify-content',
  align: 'align-items',
  width: 'width',
  height: 'height',
  gap: 'gap',
};

export function flexMetrics(style: FlexStyle) {
  const column = style.flexDirection.startsWith('column');
  const axis = axes[style.flexDirection as keyof typeof axes];
  const sizes = column ? itemHeights : itemHeights.map(() => itemWidth);
  const gap = parseInt(style.gap, 10);
  const available = parseInt(column ? style.height : style.width, 10);
  const firstTwo = sizes[0] + gap + sizes[1];
  const all = firstTwo + gap + sizes[2];
  const lines: string[][] = [[]];
  let used = 0;
  sizes.forEach((size, i) => {
    if (used && style.flexWrap !== 'nowrap' && used + gap + size > available) {
      lines.push([]);
      used = 0;
    }
    lines[lines.length - 1].push('ABC'[i]);
    used += (used ? gap : 0) + size;
  });
  if (style.flexDirection.endsWith('-reverse')) lines.forEach((line) => line.reverse());
  if (style.flexWrap === 'wrap-reverse') lines.reverse();
  const unit = column ? '列' : '行';
  return {
    axis,
    sizes,
    available,
    firstTwo,
    all,
    gap,
    lines,
    unit,
    column,
    count: ['单', '两', '三'][lines.length - 1] + unit,
  };
}

export function fitScale(width: number, height: number, sizes: { width: number; height: number }[]) {
  if (!sizes.length || width <= 0 || height <= 0) return 1;
  const widest = Math.max(...sizes.map((s) => s.width));
  const vertical = height / Math.max(...sizes.map((s) => s.height));
  // Keep controls and captions at text size. When they cannot all fit, each
  // container still fits individually and the comparison scrolls locally.
  const room = width - (sizes.length - 1) * 24;
  if (room < 150 * sizes.length) return Math.min(1, width / widest, vertical);
  const total = (scale: number) => sizes.reduce((sum, s) => sum + Math.max(150, s.width * scale), 0);
  if (total(1) <= room) return Math.min(1, vertical);
  let lo = 0,
    hi = 1;
  for (let i = 0; i < 16; i++) {
    const middle = (hi + lo) / 2;
    if (total(middle) <= room) lo = middle;
    else hi = middle;
  }
  return Math.min(lo, vertical);
}
