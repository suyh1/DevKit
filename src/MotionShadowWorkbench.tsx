import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Layers } from 'lucide-react';
import type { Task } from './workbench';
import type { Notify } from './ToastStack';
import SegmentedControl from './SegmentedControl';
import { focusVisible } from './surface-layout';
import CurveDesk from './CurveDesk';
import ShadowDesk from './ShadowDesk';
import { CopyCss } from './VisualCss';
import {
  formatMotionCss,
  formatShadowCss,
  readLayers,
  readPoints,
  presetLayers,
  shadowPreset,
  shadowPresets,
} from './motion-visual';
import './motion-shadow.css';

export { formatMotionCss, formatShadowCss };

type Props = {
  task: Task;
  headingActions?: ReactNode;
  onEdit: (patch: Partial<Task>) => void;
  onNotice: Notify;
};

export default function MotionShadowWorkbench({ task, onEdit, onNotice, headingActions }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const { options } = task;
  const mode = options.mode === 'shadow' ? 'shadow' : 'motion';
  const points = useMemo(() => readPoints(options.points), [options.points]);
  const duration = Number(options.duration) || 320;
  const layers = useMemo(() => readLayers(options.layers), [options.layers]);
  const radius = Number(options.radius ?? 16);
  const [revision, resetLayers] = useState(0);
  const [custom, setCustom] = useState<string>();
  const css =
    mode === 'motion'
      ? formatMotionCss(points, duration)
      : `border-radius: ${radius}px;\n${formatShadowCss(layers)}`;
  function edit(patch: Record<string, string>) {
    onEdit({ options: { ...options, ...patch } });
  }
  function change(value: string) {
    if (value !== mode) edit({ mode: value });
  }
  function jump(target: string, selector: string) {
    change(target);
    requestAnimationFrame(() => {
      const node = root.current?.querySelector<HTMLElement | SVGElement>(selector);
      if (node instanceof HTMLElement) focusVisible(node);
      else if (node) {
        node.focus({ preventScroll: true });
        node.scrollIntoView({ block: 'nearest' });
      }
    });
  }
  return (
    <div
      className="visual-workbench motion-shadow-workbench report-desk"
      ref={root}
      data-live-tool="css-motion-shadow"
    >
      <div className="rp-line rp-commands">
        <button className="text-button" onClick={() => jump('motion', '.ms-handle')}>
          拖动控制点
        </button>
        <button className="text-button" onClick={() => jump('motion', '.ms-curve select')}>
          预设曲线
        </button>
        <button
          className="text-button"
          onClick={() =>
            jump(
              'shadow',
              '.ms-layer-card[data-active=true] .ms-layer-toggle,.ms-layers:not(:has(.ms-layer-card)) .ms-add',
            )
          }
        >
          <Layers size={15} />
          阴影图层
        </button>
        <div className="rp-end">{headingActions}</div>
      </div>
      <div className="rp-line ms-toolbar">
        <SegmentedControl
          label="可视化模式"
          value={mode}
          options={[
            { value: 'motion', label: '动效曲线' },
            { value: 'shadow', label: '多层阴影' },
          ]}
          onChange={change}
        />
        {mode === 'shadow' && (
          <select
            aria-label="阴影预设"
            value={shadowPreset(layers)}
            onChange={(event) => {
              if (shadowPreset(layers) < 0) setCustom(JSON.stringify(layers));
              edit({ layers: JSON.stringify(presetLayers(Number(event.target.value))) });
              resetLayers((n) => n + 1);
            }}
          >
            <option value={-1} disabled>
              自定义阴影
            </option>
            {shadowPresets.map((preset, i) => (
              <option key={preset.name} value={i}>
                {preset.name}
              </option>
            ))}
          </select>
        )}
        {mode === 'shadow' && (shadowPreset(layers) < 0
          ? <span>应用预设将替换全部图层，可恢复。</span>
          : custom && <button type="button" className="text-button" onClick={() => {
              edit({ layers: custom });
              setCustom(undefined);
              resetLayers((n) => n + 1);
            }}>恢复自定义图层</button>)}
        <div className="rp-end">
          <CopyCss css={css} onNotice={onNotice} label={mode === 'motion' ? '复制曲线 CSS' : '复制阴影 CSS'} />
        </div>
      </div>
      {mode === 'motion' ? (
        <CurveDesk points={points} duration={duration} edit={edit} />
      ) : (
        <ShadowDesk key={revision} layers={layers} radius={radius} css={css} edit={edit} />
      )}
    </div>
  );
}
