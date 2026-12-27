import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, CircleMinus, Plus } from 'lucide-react';
import { useMotionList } from './Motion';
import { VisualCss } from './VisualCss';
import VisualNumber from './VisualNumber';
import { focusVisible } from './surface-layout';
import { layerFields, maxLayers, previewSize, shadowFit, shadowParts, type ShadowLayer } from './motion-visual';

type Props = {
  layers: ShadowLayer[];
  radius: number;
  css: string;
  edit: (options: Record<string, string>) => void;
};

function Composite({ layers, radius }: Pick<Props, 'layers' | 'radius'>) {
  const area = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(previewSize);
  useLayoutEffect(() => {
    const root = area.current;
    if (!root) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setSize({ width, height });
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  const { scale, x, y } = shadowFit(layers, size.width, size.height);
  return (
    <div className="ms-shadow-stage" ref={area}>
      <div
        className="ms-shadow-card"
        style={{
          ...previewSize,
          borderRadius: radius,
          boxShadow: shadowParts(layers).join(', ') || 'none',
          transform: `translate(${x}px, ${y}px) scale(${scale})`,
        }}
      >
        DevKit
      </div>
    </div>
  );
}

function Layer({
  layer,
  index,
  active,
  select,
  edit,
  remove,
  canRemove,
}: {
  layer: ShadowLayer;
  index: number;
  active: boolean;
  select: () => void;
  edit: (patch: Partial<ShadowLayer>) => void;
  remove: () => void;
  canRemove: boolean;
}) {
  const [open, expand] = useState(true);
  const label = `第 ${index + 1} 层`;
  return (
    <div
      className="ms-layer-card"
      data-active={active}
      data-motion-key={layer.id}
      onFocusCapture={(e) => {
        select();
        if (!(e.target as HTMLElement).closest('.ms-layer-toggle,.ms-remove')) expand(true);
      }}
    >
      <div className="rp-line ms-layer-head">
        <button
          className="text-button ms-layer-toggle"
          aria-expanded={open}
          onClick={() => {
            select();
            expand(!open);
          }}
        >
          {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}图层 {index + 1}
        </button>
        <label className="ms-inner">
          <input
            type="checkbox"
            aria-label={label + '内阴影'}
            checked={layer.inset}
            onChange={(event) => edit({ inset: event.target.checked })}
          />
          内阴影
        </label>
        <div className="rp-line rp-end ms-color-row">
          <input
            type="color"
            aria-label={label + '颜色'}
            title={label + '颜色'}
            value={layer.color}
            onChange={(event) => {
              select();
              edit({ color: event.target.value });
            }}
          />
          <VisualNumber
            label={label + '不透明度（%）'}
            min={0}
            max={100}
            value={Math.round(layer.alpha * 100)}
            unit="%"
            onChange={(value) => edit({ alpha: value / 100 })}
          >
            不透明度
          </VisualNumber>
          <input
            aria-label={label + '不透明度'}
            type="range"
            min={0}
            max={100}
            step={1}
            value={Math.round(layer.alpha * 100)}
            onChange={(event) => edit({ alpha: event.target.valueAsNumber / 100 })}
          />
        </div>
        <button
          type="button"
          className="text-button ms-remove"
          aria-label={'删除' + label + '阴影'}
          disabled={!canRemove}
          onClick={remove}
        >
          <CircleMinus size={15} />
          删除
        </button>
      </div>
      {open && (
        <div className="ms-layer-fields">
          {layerFields.map(({ key, title, min, max }) => (
            <div key={key}>
              <VisualNumber
                label={label + title + '（px）'}
                min={min}
                max={max}
                value={layer[key]}
                unit="px"
                onChange={(value) => edit({ [key]: value })}
              >
                {title}
              </VisualNumber>
              <input
                type="range"
                min={min}
                max={max}
                step={1}
                value={layer[key]}
                aria-label={label + title}
                onChange={(event) => edit({ [key]: event.target.valueAsNumber })}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function ShadowDesk({ layers, radius, css, edit }: Props) {
  const [active, select] = useState(0);
  const [sliders, setSliders] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  useMotionList(list, layers.map((layer) => layer.id).join('|'));
  function setLayers(next: ShadowLayer[]) {
    edit({ layers: JSON.stringify(next) });
  }
  function editRadius(value: number) {
    edit({ radius: String(value) });
  }
  function focus(index: number) {
    select(index);
    requestAnimationFrame(() => {
      const card = list.current?.children[index] as HTMLElement | undefined;
      card?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      focusVisible(card?.querySelector<HTMLButtonElement>('.ms-layer-toggle') ?? addButton.current);
    });
  }
  function add() {
    if (layers.length >= maxLayers) return;
    const layer: ShadowLayer = {
      id: `layer-${Date.now()}-${layers.length}`,
      inset: false,
      x: 0,
      y: 8,
      blur: 20,
      spread: -4,
      color: '#0f172a',
      alpha: 0.14,
    };
    setLayers([...layers, layer]);
    focus(layers.length);
  }
  function remove(index: number) {
    if (layers.length <= 1) return;
    const next = layers.filter((_, i) => i !== index);
    setLayers(next);
    focus(Math.min(index, next.length - 1));
  }
  const inner = layers.filter((layer) => layer.inset).length;
  return (
    <div className="ms-columns ms-shadow-layout">
      <section className="report-card ms-composite">
        <header className="rp-line">
          <h2>阴影预览</h2>
        </header>
        <Composite layers={layers} radius={radius} />
        <footer className="rp-line">
          <span>
            {layers.length - inner} 层外阴影{inner > 0 && ` · ${inner} 层内阴影`}
          </span>
          <div className="rp-line rp-end">
            <VisualNumber label="卡片圆角（px）" unit="px" min={0} max={48} value={radius} onChange={editRadius}>
              圆角
            </VisualNumber>
            <input
              type="range"
              value={radius}
              min={0}
              max={48}
              aria-label="卡片圆角"
              onChange={(e) => editRadius(e.target.valueAsNumber)}
            />
          </div>
        </footer>
      </section>
      <section className="report-card ms-layers" data-sliders={sliders}>
        <header className="rp-line">
          <h2>阴影图层</h2>
          <span>
            {layers.length} / {maxLayers}
          </span>
          <button
            className="text-button rp-end"
            aria-label="显示图层滑杆"
            aria-pressed={sliders}
            onClick={() => setSliders(!sliders)}
          >
            滑杆
          </button>
          <button
            className="secondary-button ms-add"
            ref={addButton}
            onClick={add}
            disabled={layers.length >= maxLayers}
          >
            <Plus size={15} />
            新增图层
          </button>
        </header>
        <div ref={list} className="ms-layer-list">
          {layers.map((layer, i) => (
            <Layer
              key={layer.id}
              layer={layer}
              index={i}
              active={active === i}
              select={() => select(i)}
              canRemove={layers.length > 1}
              remove={() => remove(i)}
              edit={(patch) => setLayers(layers.map((item, n) => (n === i ? { ...item, ...patch } : item)))}
            />
          ))}
        </div>
        {!layers.length ? (
          <p>添加图层后可设置阴影的颜色、偏移与扩散范围。</p>
        ) : (
          <footer className="rp-line">
            图层 {active + 1} · <code>{layers[active]?.color.toUpperCase()}</code>
            <span className="rp-end">单位 px</span>
          </footer>
        )}
      </section>
      <VisualCss css={css} label="CSS" />
    </div>
  );
}
