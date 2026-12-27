import { useRef, useState } from 'react';
import { Plus, RotateCcw } from 'lucide-react';
import QrWorkbench, { type VisualProps as Props } from './QrWorkbench';
import SegmentedControl from './SegmentedControl';
import { defaultOptions, type Options } from './tools';
import { flexDeclarations, flexRanges, flexStyle } from './visual-tools';
import { axes, flexMetrics, itemWidth, properties, type FlexStyle } from './flex-view';
import FlexCanvas from './FlexCanvas';
import { CopyCss, VisualCss } from './VisualCss';
import { focusVisible } from './surface-layout';
import './flex-workbench.css';

type Size = { id: number; width: string; height: string };
const presets: Size[] = [
  { id: 1, width: '148', height: '350' },
  { id: 2, width: '224', height: '280' },
  { id: 3, width: '360', height: '200' },
];
const menus = [
  ['direction', '主轴方向', Object.entries(axes).map(([id, d]) => [id, d.label + ' ' + d.arrow])],
  [
    'wrap',
    '换行',
    [
      ['nowrap', '单行'],
      ['wrap', '换行'],
      ['wrap-reverse', '反向换行'],
    ],
  ],
  [
    'justify',
    '主轴对齐',
    [
      ['flex-start', '起点'],
      ['center', '居中'],
      ['flex-end', '终点'],
      ['space-between', '两端'],
      ['space-around', '环绕'],
      ['space-evenly', '等距'],
    ],
  ],
  [
    'align',
    '交叉轴对齐',
    [
      ['stretch', '拉伸'],
      ['flex-start', '起点'],
      ['center', '居中'],
      ['flex-end', '终点'],
    ],
  ],
] as const;

function Breakpoints({ style }: { style: FlexStyle }) {
  const { sizes, firstTwo, all, available, column, count, lines, gap, unit } = flexMetrics(style);
  return (
    <section className="report-card flex-formula">
      <header className="rp-line">
        <h2>换行位置</h2>
      </header>
      <dl>
        <div className="rp-line">
          <dt>前两个元素</dt>
          <dd className="rp-end">
            {sizes[0]} + {gap} + {sizes[1]} = {firstTwo} px
          </dd>
        </div>
        <div className="rp-line">
          <dt>放满三个元素</dt>
          <dd className="rp-end">
            {firstTwo} + {gap} + {sizes[2]} = {all} px
          </dd>
        </div>
      </dl>
      <footer className="rp-line">
        <strong>
          容器{column ? '高' : '宽'} {available} px
        </strong>
        <span className="rp-end">
          {count}
          {lines.length === 2 ? ' · 第二' + unit + ' ' + lines[1].join('、') : ''}
        </span>
      </footer>
    </section>
  );
}

function FlexPanel({ task, onEdit, onNotice, headingActions }: Props) {
  const defaults: Options = { height: '200', ...defaultOptions['css-flex'] };
  const options: Options = { ...defaults, ...task.options };
  const { width, height } = options;
  const [fit, setFit] = useState(false);
  const [compare, setCompare] = useState(false);
  const [sizes, setSizes] = useState(presets);
  const [current, setCurrent] = useState(
    () => presets.find((s) => s.width === width && s.height === height)?.id ?? 3,
  );
  const [changed, setChanged] = useState<keyof typeof properties>();
  const widthInput = useRef<HTMLInputElement>(null);
  const next = useRef(4);
  let layout: FlexStyle | undefined,
    error = '';
  try {
    layout = flexStyle(options);
  } catch (e) {
    error = e instanceof Error ? e.message : '布局参数无效。';
  }
  const css = layout ? flexDeclarations(layout) : '';
  const line = changed
    ? css.split('\n').findIndex((s) => s.trimStart().startsWith(properties[changed] + ':')) + 1
    : undefined;
  const samples = sizes.map((s) => (s.id === current ? { id: current, width, height } : s));
  const frames = layout
    ? (compare ? samples : [{ id: current, width, height }]).map((s) => ({
        id: s.id,
        style: flexStyle({ ...options, width: s.width, height: s.height }),
      }))
    : [];
  function update(key: keyof typeof properties, value: string) {
    setChanged(key);
    onEdit({ options: { ...task.options, [key]: value } });
  }
  function enterWidth() {
    focusVisible(widthInput.current);
    widthInput.current?.select();
  }
  function apply(size: Size, all = samples) {
    setSizes(all);
    setCurrent(size.id);
    setChanged('width');
    onEdit({ options: { ...task.options, width: size.width, height: size.height } });
  }
  function add() {
    const size = { id: next.current++, width, height };
    apply(size, [...samples, size]);
    enterWidth();
  }
  function remove(index: number) {
    const rest = samples.filter((_, i) => i !== index);
    if (samples[index].id === current) apply(rest[Math.min(index, rest.length - 1)], rest);
    else setSizes(rest);
    enterWidth();
  }
  function reset() {
    setSizes(presets);
    setCurrent(3);
    setChanged(undefined);
    setFit(false);
    onEdit({ options: { ...task.options, ...defaults } });
  }
  return (
    <div className="visual-workbench report-desk flex-workbench" data-live-tool="css-flex">
      <div className="rp-line rp-commands flex-toolbar">
        <SegmentedControl
          label="画布显示"
          value={fit ? 'fit' : 'actual'}
          options={[
            { value: 'actual', label: '实际尺寸' },
            { value: 'fit', label: '适合画布' },
          ]}
          onChange={(value) => setFit(value === 'fit')}
        />
        <button className="text-button" onClick={enterWidth}>
          容器参数
        </button>
        <div className="rp-end">{headingActions}</div>
      </div>
      <div className="rp-line flex-options">
        {menus.map(([key, label, choices]) => (
          <select
            key={key}
            aria-label={label}
            value={options[key]}
            onChange={(event) => update(key, event.target.value)}
          >
            {choices.map(([value, name]) => (
              <option key={value} value={value}>
                {key === 'justify' ? '主轴 · ' : key === 'align' ? '交叉轴 · ' : ''}
                {name}
              </option>
            ))}
          </select>
        ))}
        <div className="rp-end">
          <SegmentedControl
            label="预览尺寸"
            value={compare ? 'compare' : 'single'}
            options={[
              { value: 'single', label: '单个容器' },
              { value: 'compare', label: '尺寸对照' },
            ]}
            onChange={(value) => setCompare(value === 'compare')}
          />
        </div>
      </div>
      <div className="flex-columns" data-compare={compare}>
        <section className="report-card flex-panel">
          <header className="rp-line">
            <h2>{compare ? '容器尺寸对照' : '容器预览'}</h2>
            <div className="rp-end">
              <CopyCss css={css} onNotice={onNotice} />
            </div>
          </header>
          <div className="rp-line flex-settings">
            {flexRanges.map(([key, min, max, label]) => (
              <label key={key} className={'field-' + key}>
                {label}
                <span>
                  <input
                    type="number"
                    min={min}
                    max={max}
                    step={1}
                    ref={key === 'width' ? widthInput : undefined}
                    aria-label={label + '（px）'}
                    value={options[key]}
                    aria-invalid={error.startsWith(label)}
                    onChange={(e) => update(key, e.target.value)}
                  />
                  px
                </span>
              </label>
            ))}
            {compare && (
              <button className="text-button rp-end" disabled={!layout} onClick={add}>
                <Plus size={15} />
                添加尺寸
              </button>
            )}
          </div>
          {layout ? (
            <FlexCanvas
              frames={frames}
              current={current}
              compare={compare}
              fit={fit}
              select={(i) => apply(samples[i])}
              remove={remove}
            />
          ) : (
            <p role="alert" className="flex-error">
              {error}
            </p>
          )}
          <footer className="rp-line">
            {layout && (
              <span>
                {flexMetrics(layout).count} · 各元素宽 {itemWidth} px
              </span>
            )}
            <button className="text-button rp-end" onClick={reset}>
              <RotateCcw size={14} />
              重置
            </button>
          </footer>
        </section>
        {layout && (
          <aside className="flex-reference">
            <VisualCss css={css} label={compare ? `当前 CSS · ${width} × ${height} px` : 'CSS'} line={line} />
            {compare && <Breakpoints style={layout} />}
          </aside>
        )}
      </div>
    </div>
  );
}

export default function VisualWorkbench(props: Props) {
  if (props.task.toolId === 'qr-code') return <QrWorkbench {...props} />;
  return <FlexPanel {...props} />;
}
