import { useEffect, useMemo, useRef, useState } from 'react';
import { Code2, Copy, Layers, Play, Plus, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import SegmentedControl from './SegmentedControl';
import { MotionButton } from './Motion';
import { copyText, reducedMotion } from './motion-primitives';
import { usePerformanceMode } from './DisplayMode';
import type { Task } from './workbench';
import type { Notify } from './ToastStack';
import './motion-shadow.css';

type ShadowLayer = {
  id: string;
  inset: boolean;
  x: number;
  y: number;
  blur: number;
  spread: number;
  color: string;
  alpha: number;
};

const easingPresets: { name: string; points: [number, number, number, number]; duration: number }[] = [
  { name: '标准缓出', points: [0.22, 0.82, 0.23, 1], duration: 320 },
  { name: '平滑进出', points: [0.4, 0, 0.2, 1], duration: 280 },
  { name: '弹性过冲', points: [0.34, 1.45, 0.64, 1], duration: 420 },
  { name: '快启慢停', points: [0.16, 1, 0.3, 1], duration: 360 },
  { name: '锐利切入', points: [0.7, 0, 0.84, 0], duration: 220 },
  { name: '匀速线性', points: [0, 0, 1, 1], duration: 400 },
];

const shadowPresets: { name: string; layers: Omit<ShadowLayer, 'id'>[] }[] = [
  {
    name: '柔和浮层',
    layers: [
      { inset: false, x: 0, y: 2, blur: 6, spread: -1, color: '#0f172a', alpha: 0.08 },
      { inset: false, x: 0, y: 12, blur: 28, spread: -4, color: '#0f172a', alpha: 0.14 },
    ],
  },
  {
    name: '多层拟态',
    layers: [
      { inset: false, x: 0, y: 1, blur: 2, spread: 0, color: '#0f172a', alpha: 0.06 },
      { inset: false, x: 0, y: 6, blur: 14, spread: -2, color: '#0f172a', alpha: 0.1 },
      { inset: false, x: 0, y: 20, blur: 40, spread: -8, color: '#0f172a', alpha: 0.16 },
    ],
  },
  {
    name: '玻璃内描边',
    layers: [
      { inset: true, x: 0, y: 1, blur: 0, spread: 0, color: '#ffffff', alpha: 0.65 },
      { inset: false, x: 0, y: 14, blur: 32, spread: -6, color: '#0f172a', alpha: 0.18 },
    ],
  },
  {
    name: '新野兽派硬影',
    layers: [
      { inset: false, x: 5, y: 5, blur: 0, spread: 0, color: '#111827', alpha: 0.92 },
    ],
  },
];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const r = Number.parseInt(full.slice(0, 2), 16) || 0;
  const g = Number.parseInt(full.slice(2, 4), 16) || 0;
  const b = Number.parseInt(full.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${Number(alpha.toFixed(2))})`;
}

const maxLayers = 8;
function shadowParts(layers: ShadowLayer[]) {
  return layers.map((l) => `${l.inset ? 'inset ' : ''}${l.x}px ${l.y}px ${l.blur}px ${l.spread}px ${hexToRgba(l.color, l.alpha)}`);
}
export function formatShadowCss(layers: ShadowLayer[]): string {
  if (!layers.length) return 'box-shadow: none;';
  const parts = shadowParts(layers);
  return `box-shadow:\n  ${parts.join(',\n  ')};`;
}

export function formatMotionCss(p: [number, number, number, number], duration: number): string {
  const fn = `cubic-bezier(${p.map((v) => Number(v.toFixed(2))).join(', ')})`;
  return [
    `--ease-custom: ${fn};`,
    `transition: transform ${duration}ms var(--ease-custom), opacity ${duration}ms var(--ease-custom);`,
  ].join('\n');
}

export default function MotionShadowWorkbench({ task, onEdit, onNotice }: { task: Task; onEdit: (patch: Partial<Task>) => void; onNotice: Notify }) {
  const tab = task.options.mode === 'shadow' ? 'shadow' : 'motion';
  const p = useMemo(() => {
    const values = task.options.points?.split(',').map(Number);
    return values?.length === 4 && values.every((value, index) => Number.isFinite(value) && (index % 2 === 0 ? value >= 0 && value <= 1 : value >= -4 && value <= 5))
      ? values as [number, number, number, number] : easingPresets[0].points;
  }, [task.options.points]);
  const duration = Number(task.options.duration) || 320;
  const [playing, setPlaying] = useState(false);
  const activeHandle = useRef<{ handle: 1 | 2; id: number } | null>(null);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const [pointDraft, setPointDraft] = useState<{ index: number; value: string }>();
  const performanceMode = usePerformanceMode();

  const layers = useMemo<ShadowLayer[]>(() => {
    try {
      const list = JSON.parse(task.options.layers || 'null');
      if (Array.isArray(list)) return list.slice(0, maxLayers).filter(layer => layer && typeof layer.id === 'string' &&
        typeof layer.inset === 'boolean' && /^#[a-f0-9]{6}$/i.test(layer.color) &&
        [layer.x, layer.y, layer.blur, layer.spread, layer.alpha].every(Number.isFinite));
    } catch { /* Older workspaces have no saved shadow settings. */ }
    return shadowPresets[0].layers.map((layer, index) => ({ ...layer, id: 'layer-' + index }));
  }, [task.options.layers]);
  const radius = Number(task.options.radius ?? 16);
  function editOptions(next: Record<string, string>) {
    onEdit({ options: { ...task.options, ...next } });
  }
  const setP = (next: number[]) => editOptions({ points: next.join(',') });
  const setDuration = (value: number) => editOptions({ duration: String(value) });
  const setRadius = (value: number) => editOptions({ radius: String(value) });
  function setLayers(next: ShadowLayer[] | ((previous: ShadowLayer[]) => ShadowLayer[])) {
    editOptions({ layers: JSON.stringify(typeof next === 'function' ? next(layers) : next) });
  }

  const motionCss = useMemo(() => formatMotionCss(p, duration), [p, duration]);
  const shadowValue = useMemo(() => shadowParts(layers).join(', '), [layers]);
  const shadowCss = useMemo(() => `border-radius: ${radius}px;\n${formatShadowCss(layers)}`, [layers, radius]);

  function updatePoint(idx: 0 | 1 | 2 | 3, value: number) {
    const clamped = idx === 0 || idx === 2 ? Math.max(0, Math.min(1, value)) : Math.max(-0.6, Math.min(1.8, value));
    const next = [...p] as [number, number, number, number];
    next[idx] = Number(clamped.toFixed(2));
    setP(next);
  }

  function handleSvgPointer(e: React.PointerEvent<SVGSVGElement>, done = false) {
    const active = activeHandle.current;
    if (!active || active.id !== e.pointerId) return;
    const { currentTarget, clientX, clientY } = e;
    cancelAnimationFrame(frame.current);
    const update = () => {
      const matrix = currentTarget.getScreenCTM();
      if (!matrix) return;
      const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
      const x = Math.max(0, Math.min(1, (point.x - 30) / 180));
      const y = Math.max(-0.6, Math.min(1.8, 1 - (point.y - 40) / 160));
      const next = [...p];
      const index = active.handle === 1 ? 0 : 2;
      next[index] = Number(x.toFixed(2));
      next[index + 1] = Number(y.toFixed(2));
      if (next[index] !== p[index] || next[index + 1] !== p[index + 1]) setP(next);
    };
    if (done) { activeHandle.current = null; update(); }
    else frame.current = requestAnimationFrame(update);
  }

  function triggerPlay() {
    if (performanceMode || reducedMotion()) {
      onNotice('当前显示设置已减少动效。曲线和参数仍可编辑。');
      return;
    }
    setPlaying((old) => !old);
  }

  function updateLayer(id: string, patch: Partial<ShadowLayer>) {
    setLayers((old) => old.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function addLayer() {
    if (layers.length >= maxLayers) return;
    setLayers((old) => [...old, { id: `layer-${Date.now()}`, inset: false, x: 0, y: 8, blur: 20, spread: -4, color: '#0f172a', alpha: 0.14 }]);
  }

  async function copy(text: string) {
    try { await copyText(text); onNotice('已复制 CSS', 'success'); }
    catch { onNotice('复制失败，请手动选中代码复制。', 'error'); }
  }

  // SVG coordinate mapping: origin (30, 200), width 180, height 160 (y up)
  const sx = (v: number) => 30 + v * 180;
  const sy = (v: number) => 200 - v * 160;
  const top = Math.min(-105, sy(Math.max(p[1], p[3])) - 12);
  const bottom = Math.max(315, sy(Math.min(p[1], p[3])) + 12);

  return (
    <div className="visual-workbench motion-shadow-workbench" data-live-tool="css-motion-shadow">
      <div className="ms-toolbar">
        <SegmentedControl
          label="可视化模式"
          value={tab}
          options={[
            { value: 'motion', label: '动效曲线 (cubic-bezier)' },
            { value: 'shadow', label: '多层阴影 (box-shadow)' },
          ]}
          onChange={(value) => onEdit({ options: { ...task.options, mode: value } })}
        />
      </div>
      {tab === 'motion' ? (
        <div className="visual-layout ms-curve-layout">
          <section className="editor-card visual-controls">
            <h2 className="visual-title"><Sparkles size={17} />贝塞尔曲线与预设</h2>
            <div className="ms-presets" role="group" aria-label="动效预设">
              {easingPresets.map((preset) => (
                <button key={preset.name} type="button" className="secondary-button ms-preset-btn"
                  onClick={() => { editOptions({ points: preset.points.join(','), duration: String(preset.duration) }); triggerPlay(); }}>
                  {preset.name}
                </button>
              ))}
            </div>
            <svg
              className="ms-curve-svg"
              viewBox={`0 ${top} 240 ${bottom - top}`}
              role="img"
              aria-label="贝塞尔缓动曲线编辑器，可拖动两个控制点"
              onPointerMove={event => handleSvgPointer(event)}
              onPointerUp={event => handleSvgPointer(event, true)}
              onLostPointerCapture={() => { cancelAnimationFrame(frame.current); activeHandle.current = null; }}
            >
              <rect x="30" y="40" width="180" height="160" className="ms-grid-box" />
              <line x1="30" y1="200" x2="210" y2="40" className="ms-diag" />
              <line x1="30" y1="200" x2={sx(p[0])} y2={sy(p[1])} className="ms-handle-line" />
              <line x1="210" y1="40" x2={sx(p[2])} y2={sy(p[3])} className="ms-handle-line" />
              <path
                d={`M 30 200 C ${sx(p[0])} ${sy(p[1])}, ${sx(p[2])} ${sy(p[3])}, 210 40`}
                className="ms-curve-path"
              />
              <circle cx={sx(p[0])} cy={sy(p[1])} r="8" className="ms-point p1"
                onPointerDown={(e) => { if (!e.isPrimary) return; e.currentTarget.setPointerCapture(e.pointerId); activeHandle.current = { handle: 1, id: e.pointerId }; }} />
              <circle cx={sx(p[2])} cy={sy(p[3])} r="8" className="ms-point p2"
                onPointerDown={(e) => { if (!e.isPrimary) return; e.currentTarget.setPointerCapture(e.pointerId); activeHandle.current = { handle: 2, id: e.pointerId }; }} />
            </svg>
          </section>
          <section className="editor-card visual-preview ms-playback">
            <div className="visual-export">
              <h2 className="visual-title"><Play size={17} />动效实时预览</h2>
              <div className="ms-inline-actions">
                <MotionButton className="run-button" onClick={triggerPlay}><Play size={14} />播放对比</MotionButton>
                <button type="button" className="secondary-button" onClick={() => editOptions({ points: '', duration: '320' })}><RotateCcw size={14} />重置</button>
              </div>
            </div>
            <div className="ms-motion-stage">
              <div className="ms-track">
                <small>当前曲线</small>
                <div className="ms-rail">
                  <div className={`ms-ball ${playing ? 'at-end' : ''}`}
                    style={{ transitionDuration: `${duration}ms`, transitionTimingFunction: `cubic-bezier(${p.join(',')})` }} />
                </div>
              </div>
              <div className="ms-track">
                <small>线性对照 (linear)</small>
                <div className="ms-rail">
                  <div className={`ms-ball muted ${playing ? 'at-end' : ''}`}
                    style={{ transitionDuration: `${duration}ms`, transitionTimingFunction: 'linear' }} />
                </div>
              </div>
            </div>
          </section>
          <section className="editor-card visual-controls">
            <h2 className="visual-title">精确参数</h2>
            <div className="ms-num-grid">
              {(['x1', 'y1', 'x2', 'y2'] as const).map((label, idx) => (
                <label key={label}>
                  {label}
                  <input type="number" step="0.02" min={idx % 2 === 0 ? 0 : -0.6} max={idx % 2 === 0 ? 1 : 1.8}
                    value={pointDraft?.index === idx ? pointDraft.value : p[idx]} onChange={event => {
                      setPointDraft({ index: idx, value: event.target.value });
                      if (Number.isFinite(event.target.valueAsNumber)) updatePoint(idx as 0 | 1 | 2 | 3, event.target.valueAsNumber);
                    }} onBlur={() => setPointDraft(undefined)} />
                </label>
              ))}
            </div>
            <label>
              时长 {duration} ms
              <input type="range" min="100" max="1500" step="20" value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
            </label>
          </section>
          <section className="editor-card visual-preview">
            <div className="visual-export">
              <h2 className="visual-title"><Code2 size={16} />CSS 代码</h2>
              <MotionButton className="secondary-button" variant="copy" onClick={() => void copy(motionCss)}><Copy size={14} />复制 CSS</MotionButton>
            </div>
            <pre>{motionCss}</pre>
          </section>
        </div>
      ) : (
        <div className="visual-layout">
          <section className="editor-card visual-controls">
            <div className="visual-export">
              <h2 className="visual-title"><Layers size={17} />阴影层 ({layers.length}/{maxLayers})</h2>
              <button type="button" className="secondary-button" disabled={layers.length >= maxLayers} onClick={addLayer}><Plus size={14} />新增一层</button>
            </div>
            <div className="ms-presets" role="group" aria-label="阴影预设">
              {shadowPresets.map((preset) => (
                <button key={preset.name} type="button" className="secondary-button ms-preset-btn"
                  onClick={() => setLayers(preset.layers.map((l, idx) => ({ ...l, id: `p-${idx}-${Date.now()}` })))}>
                  {preset.name}
                </button>
              ))}
            </div>
            <label>
              卡片圆角 {radius} px
              <input type="range" min="0" max="48" value={radius} onChange={(e) => setRadius(Number(e.target.value))} />
            </label>
            <div className="ms-layer-list">
              {layers.map((layer, index) => (
                <div key={layer.id} className="ms-layer-card">
                  <div className="ms-layer-head">
                    <strong>第 {index + 1} 层</strong>
                    <label className="ms-check">
                      <input type="checkbox" className="form-check" checked={layer.inset} onChange={(e) => updateLayer(layer.id, { inset: e.target.checked })} />
                      内阴影 (inset)
                    </label>
                    <button type="button" className="icon-button" aria-label={`删除第 ${index + 1} 层阴影`} disabled={layers.length <= 1}
                      onClick={() => setLayers((old) => old.filter((i) => i.id !== layer.id))}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <div className="ms-num-grid">
                    <label>X ({layer.x}px)<input type="range" min="-40" max="40" value={layer.x} onChange={(e) => updateLayer(layer.id, { x: Number(e.target.value) })} /></label>
                    <label>Y ({layer.y}px)<input type="range" min="-40" max="60" value={layer.y} onChange={(e) => updateLayer(layer.id, { y: Number(e.target.value) })} /></label>
                    <label>模糊 ({layer.blur}px)<input type="range" min="0" max="80" value={layer.blur} onChange={(e) => updateLayer(layer.id, { blur: Number(e.target.value) })} /></label>
                    <label>扩展 ({layer.spread}px)<input type="range" min="-24" max="32" value={layer.spread} onChange={(e) => updateLayer(layer.id, { spread: Number(e.target.value) })} /></label>
                  </div>
                  <div className="ms-color-row">
                    <label>颜色<input type="color" value={layer.color} onChange={(e) => updateLayer(layer.id, { color: e.target.value })} /></label>
                    <label>不透明度 ({Math.round(layer.alpha * 100)}%)<input type="range" min="0" max="1" step="0.02" value={layer.alpha} onChange={(e) => updateLayer(layer.id, { alpha: Number(e.target.value) })} /></label>
                  </div>
                </div>
              ))}
            </div>
          </section>
          <section className="editor-card visual-preview">
            <h2 className="visual-title"><Layers size={17} />阴影预览</h2>
            <div className="ms-shadow-stage">
              <div className="ms-shadow-card" style={{ borderRadius: `${radius}px`, boxShadow: shadowValue }}>
                <strong>Preview Card</strong>
                <small>{layers.length} 层阴影 · 圆角 {radius}px</small>
              </div>
            </div>
            <div className="visual-export">
              <h3 className="visual-title"><Code2 size={16} />CSS 代码</h3>
              <MotionButton className="secondary-button" variant="copy" onClick={() => void copy(shadowCss)}><Copy size={14} />复制 CSS</MotionButton>
            </div>
            <pre>{shadowCss}</pre>
          </section>
        </div>
      )}
    </div>
  );
}
