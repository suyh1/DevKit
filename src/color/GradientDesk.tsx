import { useRef, useState } from 'react';
import { ArrowLeftRight, Download, Minus, Plus, Repeat2 } from 'lucide-react';
import CodeEditor from '../CodeEditor';
import SegmentedControl from '../SegmentedControl';
import { useMotionList } from '../Motion';
import { gradientCss, hexColor, maxGradientStops, stopInWidestGap, type Color } from '../colors';
import { focusVisible } from '../surface-layout';
import { ColorCommands } from './ColorLibrary';
import { Alpha, ColorField, CopyColor, RandomColor, SaveColor, ValueInput } from './ColorParts';
import { useColor } from './ColorSession';
import { mirrorStops, moveStop, randomColor, readColor, type Stop } from './color-view';
import './gradient.css';

const labelFor = (index: number, total: number) =>
  index === 0 ? '主颜色' : index === total - 1 ? '终点颜色' : '中间色 ' + index;

export default function GradientDesk() {
  const { primary, onPrimary, color, download, announce } = useColor();
  const [end, setEnd] = useState('#FFFFFF');
  const [type, setType] = useState('linear');
  const [angle, setAngle] = useState(135);
  const [extra, setExtra] = useState<Stop[]>([]);
  const [active, setActive] = useState('start');
  const [undo, setUndo] = useState<{ primary: string; end: string; extra: Stop[]; active: string; after: Stop[]; action: string }>();
  const list = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  useMotionList(list, extra.map((item) => item.id).join('|'));
  const stops: Stop[] = [
    { id: 'start', value: primary, position: 0 },
    ...extra,
    { id: 'end', value: end, position: 100 },
  ];
  const total = stops.length;
  const colors = stops.map((stop) => readColor(stop.value).color);
  const positions = stops.map((stop) => stop.position);
  const valid = colors.every((item): item is Color => !!item);
  const gradient = valid ? gradientCss(colors, angle, type, positions) : '';
  const indicator = valid ? gradientCss(colors, 90, 'linear', positions) : '';
  const css = '.gradient {\n  background: ' + gradient + ';\n}';
  function focus(index: number) {
    requestAnimationFrame(() =>
      focusVisible(list.current?.querySelectorAll<HTMLInputElement>('.color-value-input')[index]),
    );
  }
  function exchange(reverse: boolean) {
    const after = reverse ? mirrorStops(extra) : extra;
    setUndo({ primary, end, extra, active, after, action: reverse ? '反转' : '交换' });
    onPrimary(end);
    setEnd(primary);
    setExtra(after);
    if (reverse) setActive(active === 'start' ? 'end' : active === 'end' ? 'start' : active);
  }
  // Editing a stop or changing the linked primary invalidates the previous snapshot.
  const canUndo = undo && primary === undo.end && end === undo.primary && extra === undo.after;
  const undoAction = canUndo && (
    <button className="text-button" onClick={() => {
      onPrimary(undo.primary);
      setEnd(undo.end);
      setExtra(undo.extra);
      setActive(undo.active);
      setUndo(undefined);
      focus(stops.findIndex((stop) => stop.id === undo.active));
    }}>
      撤销{undo.action}
    </button>
  );
  function add() {
    const { index, position } = stopInWidestGap(extra.map((stop) => stop.position));
    const id = crypto.randomUUID();
    setExtra([...extra.slice(0, index), { id, value: randomColor(), position }, ...extra.slice(index)]);
    setActive(id);
    focus(index + 1);
  }
  function remove(id: string, index: number) {
    setExtra((old) => old.filter((item) => item.id !== id));
    setActive(stops[index + 1].id);
    focus(index);
  }
  function change(id: string, value: string) {
    setActive(id);
    if (id === 'start') onPrimary(value);
    else if (id === 'end') setEnd(value);
    else setExtra((old) => old.map((item) => (item.id === id ? { ...item, value } : item)));
  }
  const position = (id: string, n: number) => setExtra((old) => moveStop(old, id, n));
  return (
    <>
      <ColorCommands>
        <SegmentedControl
          label="渐变类型"
          value={type}
          options={[
            { value: 'linear', label: '线性渐变' },
            { value: 'radial', label: '径向渐变' },
          ]}
          onChange={setType}
        />
        <span>角度</span>
        <input
          type="range"
          min={0}
          max={360}
          value={angle}
          disabled={type === 'radial'}
          aria-label="渐变角度"
          onChange={(e) => setAngle(e.target.valueAsNumber)}
        />
        <ValueInput
          label="渐变角度数值"
          value={angle}
          unit="°"
          max={360}
          disabled={type === 'radial'}
          onChange={setAngle}
        />
        <button type="button" className="text-button color-secondary-button" onClick={() => exchange(true)}>
          <Repeat2 size={15} />
          反转整条渐变 · 镜像所有色标
        </button>
        {undo?.action === '反转' && undoAction}
        {valid && (
          <div className="color-export">
            <CopyColor text={css} strong>
              复制 CSS
            </CopyColor>
          </div>
        )}
      </ColorCommands>
      <div className="color-layout color-gradient-desk">
        <section className="report-card color-gradient-preview">
          <header className="rp-line">
            <h2>渐变预览</h2>
            <span>{type === 'linear' ? angle + '°' : '径向 · 圆形'}</span>
            <button
              className="secondary-button rp-end color-secondary-button"
              onClick={add}
              disabled={total >= maxGradientStops}
            >
              <Plus size={15} />
              添加色标
            </button>
          </header>
          {valid ? (
            <div className="color-gradient-content">
              <div className="color-gradient-image color-checker">
                <div style={{ background: gradient }} />
              </div>
              <div className="color-gradient-scale">
                <div className="color-gradient-rail color-checker" ref={rail}>
                  <div style={{ background: indicator }} />
                  {stops.map(({ id, position: offset }, index) => {
                    const fixed = id === 'start' || id === 'end';
                    const label = labelFor(index, total);
                    return (
                      <button
                        key={id}
                        className="color-stop-handle"
                        aria-pressed={active === id}
                        aria-label={label + '色标 ' + offset + '%'}
                        title={label + ' ' + offset + '%' + (fixed ? '' : '，拖动或用方向键移动')}
                        data-fixed={fixed}
                        style={{ left: offset + '%', backgroundColor: hexColor(colors[index]!) }}
                        onFocus={() => setActive(id)}
                        onPointerDown={(e) => {
                          if (!e.isPrimary || e.button !== 0) return;
                          setActive(id);
                          if (!fixed) e.currentTarget.setPointerCapture(e.pointerId);
                        }}
                        onPointerMove={(e) => {
                          if (fixed || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                          const box = rail.current?.getBoundingClientRect();
                          if (box?.width) position(id, ((e.clientX - box.left) * 100) / box.width);
                        }}
                        onClick={() => setActive(id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            focus(index);
                            return;
                          }
                          if (fixed) return;
                          const step = e.shiftKey ? 10 : 1;
                          const deltas: Record<string, number> = {
                            ArrowLeft: offset - step,
                            ArrowDown: offset - step,
                            ArrowRight: offset + step,
                            ArrowUp: offset + step,
                            Home: 0,
                            End: 100,
                          };
                          if (!Object.hasOwn(deltas, e.key)) return;
                          e.preventDefault();
                          position(id, deltas[e.key]);
                        }}
                      />
                    );
                  })}
                </div>
              </div>
              <div className="rp-line color-gradient-bounds">
                <span>0%</span>
                <span className="rp-end">100%</span>
              </div>
            </div>
          ) : (
            <p>修正色标中的无效颜色后将恢复渐变和 CSS。</p>
          )}
        </section>
        <section className="report-card color-gradient-inspector color-control-panel">
          <header className="rp-line">
            <h2>
              色标 · {total} / {maxGradientStops}
            </h2>
            <button className="text-button rp-end color-secondary-button" onClick={() => exchange(false)}>
              <ArrowLeftRight size={15} />
              交换端点 · 保留中间色
            </button>
            {undo?.action === '交换' && undoAction}
          </header>
          <div className="color-stop-list" ref={list}>
            {stops.map((stop, index) => {
              const { id, value } = stop;
              const fixed = id === 'start' || id === 'end';
              const name = labelFor(index, total);
              return (
                <div
                  key={id}
                  data-motion-key={id}
                  data-active={active === id}
                  className={'color-stop-row' + (fixed ? '' : ' color-extra-stop')}
                  role="group"
                  aria-label={name + '属性'}
                  onFocusCapture={() => setActive(id)}
                  onPointerDown={() => setActive(id)}
                >
                  <span className="color-stop-name">
                    {fixed ? (id === 'start' ? '起点' : '终点') : '中间色 ' + index}
                  </span>
                  <ColorField label={name} value={value} onChange={(text) => change(id, text)} />
                  {fixed ? (
                    <span className="color-endpoint">{stop.position}%</span>
                  ) : (
                    <>
                      <ValueInput
                        label={name + ' 的位置'}
                        min={stops[index - 1].position}
                        max={stops[index + 1].position}
                        step={0.01}
                        value={stop.position}
                        onChange={(next) => position(id, next)}
                      />
                      <button
                        className="icon-button"
                        aria-label={'删除' + name}
                        title={'删除' + name}
                        onClick={() => remove(id, index)}
                      >
                        <Minus size={16} />
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
          <footer className="rp-line">
            <Alpha label="主颜色" color={color} change={onPrimary} />
            <RandomColor />
            <div className="rp-end">
              <SaveColor label="收藏起点" />
            </div>
          </footer>
        </section>
      </div>
      {valid && (
        <section className="report-card color-gradient-code">
          <header className="rp-line">
            <h2>CSS</h2>
            <span>{total} 个色标</span>
            <button
              className="text-button rp-end"
              title="devkit-gradient.css"
              onClick={async () => announce(await download(css, 'devkit-gradient.css'))}
            >
              <Download size={15} />
              导出 CSS
            </button>
          </header>
          <div className="color-code-editor">
            <CodeEditor label="颜色导出代码" value={css} language="css" readOnly wrap />
          </div>
        </section>
      )}
    </>
  );
}
