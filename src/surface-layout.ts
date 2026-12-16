import { useLayoutEffect, useState, type RefObject } from 'react';

// Measure the panel after shell padding and any sidebars. A hidden tab keeps
// its last layout until the browser has a new, nonzero width to report.
export function useContentWidth(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    function update(value: number) {
      if (value > 0) setWidth(Math.floor(value));
    }
    const style = getComputedStyle(panel);
    update(panel.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0));
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => update(entries[0]?.contentRect.width ?? 0));
    observer.observe(panel);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

// Leave space for the all-tabs menu. The selected tab stays in view even
// when the active item is the last in a long list.
export function tabRange(width: number, length: number, active: number) {
  const minWidth = 144;
  const count = width && length * minWidth > width
    ? Math.min(length, Math.max(1, Math.floor((width - 44) / minWidth))) : length;
  const start = Math.max(0, Math.min(length - count, active - Math.floor(count / 2)));
  return { start, end: start + count, overflow: count < length };
}

export function focusVisible(element?: HTMLElement | null, block: ScrollLogicalPosition = 'nearest') {
  if (!element?.isConnected || element.closest('[hidden], [inert]')) return;
  element.focus({ preventScroll: true });
  element.scrollIntoView?.({ block, inline: 'nearest' });
}

export function paletteGroup(action: string) {
  return action === '继续任务' ? '继续任务' : action === '进入资源' ? '可见资源' : '打开功能';
}

// Preserve search ranking within each group and the best match overall.
export function groupPalette<T extends { action: string }>(ranked: T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const item of ranked) {
    const key = paletteGroup(item.action);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  }
  return [...groups.values()].flat();
}

export function nextPaletteGroup(entries: { action: string }[], index: number, direction: 1 | -1) {
  const starts = entries.flatMap(({ action }, i) =>
    i === 0 || paletteGroup(entries[i - 1].action) !== paletteGroup(action) ? [i] : []);
  if (!starts.length) return 0;
  const current = Math.max(0, starts.filter(start => start <= index).length - 1);
  return starts[(current + direction + starts.length) % starts.length];
}
