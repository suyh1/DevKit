import { useId } from 'react';
import { Check, Pipette } from 'lucide-react';
import SegmentedControl from './SegmentedControl';
import { TextInput } from './TextControl';
import type { Brush, Stroke } from './capture-drawing';
import { brushNames, strokeLabel } from './capture-view';

const shapes = ['box', 'arrow', 'ellipse', 'ink'] as const;
const presets = ['#ef4538', '#ffc134', '#18ba88', '#2388f5', '#ffffff', '#222b38'];

export type ToolProps = {
  brush: Brush;
  shape: Brush;
  color: string;
  weight: number;
  text: string;
  onBrush: (brush: Brush) => void;
  onColor: (color: string) => void;
  onWeight: (weight: number) => void;
  onText: (text: string) => void;
  busy: boolean;
};
export function CaptureTools({
  brush,
  shape,
  color,
  weight,
  text,
  onBrush,
  onColor,
  onWeight,
  onText,
  busy,
}: ToolProps) {
  const draw = shapes.some((v) => v === brush);
  const paint = draw || brush === 'text';
  const group = draw ? 'draw' : brush;
  const stepName = brush === 'text' ? '字号' : brush === 'mosaic' ? '色块' : '粗细';
  const colorId = useId();
  return (
    <div className="capture-edit capture-row" role="group" aria-label="图片标注">
      <div className="capture-row capture-modes">
        <SegmentedControl
          label="标注类型"
          value={group}
          options={[
            { label: '绘制', value: 'draw' },
            { label: '文字', value: 'text' },
            { label: '遮盖', value: 'mosaic' },
            { label: '裁剪', value: 'crop' },
            {
              label: '取色',
              value: 'pick',
              content: (
                <>
                  <Pipette size={14} />
                  取色
                </>
              ),
            },
          ]}
          disabled={busy}
          onChange={(mode) => onBrush(mode === 'draw' ? shape : mode)}
        />
        {draw && (
          <select
            aria-label="绘制工具"
            value={brush}
            disabled={busy}
            onChange={(e) => onBrush(e.target.value as Brush)}
          >
            {shapes.map((key) => (
              <option value={key} key={key}>
                {brushNames[key]}
              </option>
            ))}
          </select>
        )}
      </div>
      {brush === 'text' && (
        <TextInput
          aria-label="标注文字"
          className="capture-label"
          value={text}
          maxLength={160}
          disabled={busy}
          placeholder="输入文字，再点击图片"
          onChange={(e) => onText(e.target.value)}
        />
      )}
      {paint && (
        <div className="capture-colors" role="group" aria-label="标注颜色">
          {presets.map((c) => (
            <button
              className="capture-swatch"
              style={{ backgroundColor: c }}
              type="button"
              disabled={busy}
              title={c}
              aria-label={c}
              aria-pressed={color.toLowerCase() === c}
              key={c}
              onClick={() => onColor(c)}
            >
              {color.toLowerCase() === c && (
                <Check size={14} color={c === '#ffffff' || c === '#ffc134' ? '#17212c' : '#fff'} />
              )}
            </button>
          ))}
          <label className="capture-custom" data-selected={!presets.includes(color.toLowerCase())}>
            <input
              type="color"
              aria-describedby={colorId}
              aria-label="自定义颜色"
              value={color}
              disabled={busy}
              onChange={(e) => onColor(e.target.value)}
            />
            <span id={colorId}>{color.toUpperCase()}</span>
          </label>
        </div>
      )}
      {(paint || brush === 'mosaic') && (
        <label className="capture-weight">
          {stepName}
          <select
            aria-label={stepName}
            value={weight}
            disabled={busy}
            onChange={(e) => onWeight(Number(e.target.value))}
          >
            {Array.from({ length: 11 }, (_, i) => i + 2).map((w) => (
              <option key={w} value={w}>
                {brush === 'text' ? Math.max(16, w * 6) : brush === 'mosaic' ? w * 4 : w} px
              </option>
            ))}
          </select>
        </label>
      )}
      {brush === 'crop' && <span>拖动裁剪，松开生效</span>}
      {brush === 'mosaic' && <span>马赛克</span>}
      {brush === 'pick' && <span>点击像素复制 HEX 色值</span>}
    </div>
  );
}

export function CaptureHistory({
  items,
  index,
  move,
  busy,
}: {
  items: Stroke[];
  index: number;
  move: (n: number) => void;
  busy: boolean;
}) {
  return (
    <section className="capture-history">
      <h3>
        标注记录 · {index} / {items.length}
      </h3>
      <ol>
        {items.map((item, i) => (
          <li key={i}>
            <button
              type="button"
              aria-current={index === i + 1 ? 'step' : undefined}
              data-undone={i >= index}
              disabled={busy}
              title="回到这一步，可重做后续标注"
              onClick={() => move(i + 1)}
            >
              <span>{i + 1}</span>
              <i
                style={{ background: item.brush === 'crop' || item.brush === 'mosaic' ? undefined : item.color }}
              />
              <span>{strokeLabel(item)}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
