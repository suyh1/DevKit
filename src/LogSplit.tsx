import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Move } from 'lucide-react';
import { equalSplit, logSplit, type Split } from './log-layout';

export default function LogSplit({
  count,
  single,
  reset,
  children,
}: {
  count: number;
  single: boolean;
  reset: number;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(equalSplit);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => setSplit(equalSplit), [reset]);
  const clamp = (next: Split) => logSplit(next, size.width, size.height);
  const { x, y } = clamp(split);
  function handle(axis: 'x' | 'y' | 'both') {
    const vertical = axis === 'x',
      both = axis === 'both';
    const label = both ? '同时调整日志窗宽高' : vertical ? '调整日志窗宽度' : '调整日志窗高度';
    return (
      <div
        className={`log-split log-split-${axis}`}
        tabIndex={0}
        title={label + ' · 方向键微调，双击或 Home 恢复平分'}
        role={both ? 'button' : 'separator'}
        aria-label={label}
        aria-orientation={both ? undefined : vertical ? 'vertical' : 'horizontal'}
        aria-valuenow={both ? undefined : Math.round(vertical ? x : y)}
        aria-valuemin={both ? undefined : clamp({ x: 0, y: 0 })[axis]}
        aria-valuemax={both ? undefined : clamp({ x: 100, y: 100 })[axis]}
        onDoubleClick={() => setSplit(equalSplit)}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 10 : 2;
          if (e.key === 'Home' || (both && (e.key === 'Enter' || e.key === ' '))) {
            e.preventDefault();
            setSplit(equalSplit);
            return;
          }
          const dx = axis !== 'y' ? (e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0) : 0;
          const dy = axis !== 'x' ? (e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0) : 0;
          if (!dx && !dy) return;
          e.preventDefault();
          setSplit(clamp({ x: x + dx, y: y + dy }));
        }}
        onPointerDown={(e) => {
          if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const rect = box.current!.getBoundingClientRect();
          const point = {
            x: axis === 'y' ? x : ((e.clientX - rect.left) / rect.width) * 100,
            y: axis === 'x' ? y : ((e.clientY - rect.top) / rect.height) * 100,
          };
          setSplit(clamp(point));
        }}
      >
        {both && <Move size={14} />}
      </div>
    );
  }
  return (
    <div
      ref={box}
      className={`log-panels log-panels-${count}`}
      data-single={single}
      style={{ '--split-x': x + '%', '--split-y': y + '%' } as React.CSSProperties}
    >
      {children}
      {!single && count > 1 && handle('x')}
      {!single && count > 2 && handle('y')}
      {!single && count > 2 && handle('both')}
    </div>
  );
}
