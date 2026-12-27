import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import { fitScale, flexMetrics, itemHeights, itemWidth, type FlexStyle } from './flex-view';

type Frame = { id: number; style: FlexStyle };
type Props = {
  frames: Frame[];
  current: number;
  compare: boolean;
  fit: boolean;
  select: (index: number) => void;
  remove: (index: number) => void;
};
function measure(stage: HTMLElement) {
  const children = Array.from(stage.children) as HTMLElement[];
  const left = Math.min(0, ...children.map((item) => item.offsetLeft));
  const top = Math.min(0, ...children.map((item) => item.offsetTop));
  const right = Math.max(stage.offsetWidth, ...children.map((item) => item.offsetLeft + item.offsetWidth));
  const bottom = Math.max(stage.offsetHeight, ...children.map((item) => item.offsetTop + item.offsetHeight));
  // Reversed axes can place an overflowing child before the scroll origin.
  // Grow the frame around it without changing any exported declarations.
  stage.parentElement!.style.padding = `${-top}px ${right - stage.offsetWidth}px ${bottom - stage.offsetHeight}px ${-left}px`;
  return { width: right - left, height: bottom - top };
}

export default function FlexCanvas({ frames, current, compare, fit, select, remove }: Props) {
  const canvas = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const root = canvas.current;
    if (!root) return;
    function update() {
      if (!root || !root.clientWidth) return;
      const sizes = Array.from(root.querySelectorAll<HTMLElement>('.flex-stage'), measure);
      const maxHeight = parseFloat(getComputedStyle(root).maxHeight);
      const decoration = compare ? 116 : 34;
      const available = maxHeight - decoration - 44;
      setScale(fit ? fitScale(root.clientWidth - 42, available, sizes) : 1);
    }
    update();
    const observer = new ResizeObserver(update);
    observer.observe(root);
    return () => observer.disconnect();
  }, [fit, frames, compare]);
  const activeStyle = frames.find(({ id }) => id === current)?.style;
  const { flexDirection, width, height } = activeStyle ?? {};
  useLayoutEffect(() => {
    const node = canvas.current?.querySelector<HTMLElement>('[data-current="true"]');
    const root = canvas.current;
    if (!node || !root) return;
    if (!compare) {
      root.scrollLeft = flexDirection === 'row-reverse' ? root.scrollWidth : 0;
      root.scrollTop = flexDirection === 'column-reverse' ? root.scrollHeight : 0;
      return;
    }
    const outer = root.getBoundingClientRect(),
      inner = node.getBoundingClientRect();
    if (inner.left < outer.left || inner.width > outer.width) root.scrollLeft += inner.left - outer.left - 20;
    else if (inner.right > outer.right) root.scrollLeft += inner.right - outer.right + 20;
  }, [compare, current, flexDirection, width, height, scale]);

  return (
    <div className="flex-canvas">
      <div ref={canvas} className="flex-scroll" tabIndex={0} role="region" aria-label="布局预览画布">
        <div className="flex-samples">
          {frames.map(({ id, style }, index) => {
            const { axis, count } = flexMetrics(style);
            const size = `${parseInt(style.width, 10)} × ${parseInt(style.height, 10)}`;
            const active = id === current;
            return (
              <div className="flex-frame" key={id} data-current={active}>
                {compare && (
                  <div className="rp-line flex-size">
                    <strong>{size}</strong>
                    {frames.length > 1 && (
                      <button
                        className="icon-button"
                        aria-label={`移除尺寸 ${index + 1} · ${size}`}
                        onClick={() => remove(index)}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                )}
                <div className="flex-axis" data-direction={style.flexDirection} aria-label="主轴方向">
                  <b>{axis.arrow}</b>
                  <span>起点在{axis.start}</span>
                </div>
                <div className="flex-box" style={{ zoom: scale }}>
                  <div className="flex-stage" style={style as CSSProperties} aria-label={'Flex 容器 ' + size}>
                    {itemHeights.map((height, i) => (
                      <div key={i} style={{ width: itemWidth, minHeight: height }}>
                        {'ABC'[i]}
                      </div>
                    ))}
                  </div>
                </div>
                {compare && (
                  <div className="rp-line flex-line-count">
                    <strong>{count}</strong>
                    <button
                      className="text-button"
                      aria-label={`应用尺寸 ${index + 1} · ${size}`}
                      aria-pressed={active}
                      onClick={() => select(index)}
                    >
                      {active ? (
                        '当前'
                      ) : (
                        <>
                          <ArrowUpRight size={15} />
                          应用尺寸
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <span className="flex-zoom" role="status">
        {fit ? '适合画布' : '实际尺寸'} · {Math.round(scale * 100)}%
      </span>
    </div>
  );
}
