import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronsLeftRight, Minus, Plus } from 'lucide-react';
import { boundaryAt, fitScale, type Dimensions } from './vision-view';

type View = {
  scale?: number;
  boundary: number;
};
type Props = {
  source: string;
  output: string;
  size: Dimensions;
  heatmap: boolean;
  view: View;
  onChange: (next: View) => void;
  children?: React.ReactNode;
  footer?: React.ReactNode;
};

export default function VisionStage({ source, output, size, heatmap, view, onChange, children, footer }: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState<Dimensions>({ width: 1, height: 1 });
  const { boundary } = view;
  const fit = fitScale(size, space);
  const scale = view.scale ?? fit;
  const width = size.width * scale,
    height = size.height * scale;
  function zoom(next?: number) {
    onChange({
      ...view,
      scale: next === undefined ? undefined : Math.min(3, Math.max(Math.min(fit, 0.25), next)),
    });
  }
  function adjust(value: number) {
    onChange({ ...view, boundary: Math.max(0, Math.min(100, value)) });
  }
  useLayoutEffect(() => {
    const root = viewport.current;
    if (!root) return;
    const update = () => {
      const width = root.clientWidth,
        height = root.clientHeight;
      if (width > 0 && height > 0) setSpace({ width: Math.max(1, width - 36), height: Math.max(1, height - 36) });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    node.scrollLeft = ((node.scrollWidth - node.clientWidth) * boundary) / 100;
    node.scrollTop = (node.scrollHeight - node.clientHeight) / 2;
  }, [scale, source]);
  function move(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    adjust(boundaryAt(event.clientX, rect.left, rect.width));
  }
  const percent = Math.round(scale * 10000) / 100;
  return (
    <section className="report-card vision-stage">
      <header className="rp-line">
        {children}
        <div className="rp-line rp-end vision-zoom">
          <button
            type="button"
            aria-label="缩小"
            className="icon-button"
            disabled={scale <= Math.min(fit, 0.25)}
            onClick={() => zoom(scale - 0.25)}
          >
            <Minus size={16} />
          </button>
          <button
            type="button"
            aria-label="使用原始尺寸"
            title="原始尺寸"
            className="text-button"
            onClick={() => zoom(1)}
          >
            {percent}%
          </button>
          <button
            type="button"
            aria-label="放大"
            className="icon-button"
            disabled={scale >= 3}
            onClick={() => zoom(scale + 0.25)}
          >
            <Plus size={16} />
          </button>
          <button
            type="button"
            aria-pressed={view.scale === undefined}
            className="text-button"
            onClick={() => zoom()}
          >
            适应画布
          </button>
        </div>
      </header>
      <div className="vision-view">
        <div className="vision-labels" aria-hidden="true">
          <span>原图</span>
          {output && <span>{heatmap ? '风险热图' : '仿真'}</span>}
        </div>
        <div className="vision-viewport" ref={viewport} tabIndex={0} aria-label="图片画布" role="region">
          <div className="vision-pan">
            <div className="vision-layers" style={{ width, height }}>
              <img
                draggable={false}
                src={source}
                alt="原图"
                style={output ? { clipPath: `inset(0 ${100 - boundary}% 0 0)` } : undefined}
              />
              {output && (
                <>
                  <img
                    draggable={false}
                    src={output}
                    alt={heatmap ? '风险热图' : '仿真视图'}
                    style={{ clipPath: `inset(0 0 0 ${boundary}%)` }}
                  />
                  <div
                    className="vision-boundary"
                    role="slider"
                    tabIndex={0}
                    aria-label="对照分界"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={boundary}
                    aria-valuetext={`原图 ${boundary}%`}
                    onPointerDown={(e) => {
                      if (e.button !== 0 || !e.isPrimary) return;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      move(e);
                    }}
                    onPointerMove={(e) => {
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e);
                    }}
                    onKeyDown={(e) => {
                      const unit = e.shiftKey ? 10 : 1;
                      const keys: Record<string, number> = {
                        Home: 0,
                        End: 100,
                        ArrowLeft: boundary - unit,
                        ArrowDown: boundary - unit,
                        ArrowRight: boundary + unit,
                        ArrowUp: boundary + unit,
                        PageUp: boundary + 10,
                        PageDown: boundary - 10,
                      };
                      if (!Object.hasOwn(keys, e.key)) return;
                      e.preventDefault();
                      adjust(keys[e.key]);
                      requestAnimationFrame(
                        () =>
                          e.target instanceof HTMLElement &&
                          e.target.firstElementChild?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
                      );
                    }}
                  >
                    <i style={{ left: boundary + '%' }}>
                      <ChevronsLeftRight size={18} />
                    </i>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      {footer && <footer className="rp-line">{footer}</footer>}
    </section>
  );
}
