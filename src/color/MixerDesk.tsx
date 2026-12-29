import { useState } from 'react';
import { ArrowLeftRight, Check, Copy } from 'lucide-react';
import SegmentedControl from '../SegmentedControl';
import { colorFormats, hexColor, mixColors, type Color } from '../colors';
import { ColorCommands } from './ColorLibrary';
import {
  Alpha,
  RandomColor,
  ColorField,
  ColorSample,
  Controls,
  CopyColor,
  FormatList,
  Primary,
  SaveColor,
  ValueInput,
} from './ColorParts';
import { readColor } from './color-view';
import { useColor } from './ColorSession';
import './mixer.css';

type Format = keyof ReturnType<typeof colorFormats>;
function stepFormats(color: Color) {
  const rounded = { ...color, r: Math.round(color.r), g: Math.round(color.g), b: Math.round(color.b) };
  return { ...colorFormats(color), RGB: colorFormats(rounded).RGB };
}
const names: Format[] = ['HEX', 'HEXA', 'RGB', 'HSL', 'HSV', 'CMYK'];

function Preview({ label, color, current }: { label: string; color: Color; current: boolean }) {
  const hex = hexColor(color);
  return (
    <section className="report-card color-mixed" data-current={current}>
      <header className="rp-line">
        <h2>{label}</h2>
        <div className="rp-end">
          <CopyColor text={hex} label={'复制 ' + label + ' ' + hex}>
            <code>{hex}</code>
          </CopyColor>
        </div>
      </header>
      <ColorSample value={hex} />
    </section>
  );
}

type Steps = { colors: Color[]; amount: number; setAmount: (amount: number) => void; format: Format };
function Band({ colors, amount, setAmount, format }: Steps) {
  const { copy } = useColor();
  return (
    <div className="color-mix-band">
      {colors.map((color, i) => {
        const percent = i * 10;
        const text = stepFormats(color)[format];
        return (
          <button
            key={percent}
            onClick={() => {
              setAmount(percent);
              void copy(text);
            }}
            aria-label={percent + '% · 复制 ' + format + ' ' + text}
            title={text}
            aria-current={amount === percent ? 'step' : undefined}
          >
            <ColorSample value={hexColor(color)} />
            {amount === percent && <Check className="color-check" size={22} />}
            <code>{percent}%</code>
          </button>
        );
      })}
    </div>
  );
}
function Readings({ colors, amount, setAmount, format }: Steps) {
  const { copy } = useColor();
  return (
    <section className="report-card color-readings">
      <header className="rp-line">
        <h2>逐档颜色值</h2>
        <span className="rp-end">HEX + RGB · 8 位</span>
      </header>
      <div className="color-steps-table">
        <table aria-label="混色逐档读数">
          <thead>
            <tr>
              <th>终点占比</th>
              <th>颜色</th>
              <th>HEX</th>
              <th>RGB</th>
              <th>复制 {format}</th>
            </tr>
          </thead>
          <tbody>
            {colors.map((color, i) => {
              const percent = i * 10;
              const result = stepFormats(color);
              const { HEX, RGB } = result;
              const text = result[format];
              return (
                <tr key={percent} data-active={amount === percent}>
                  <th scope="row">
                    <button
                      className="text-button"
                      onClick={() => setAmount(percent)}
                      aria-current={amount === percent ? 'step' : undefined}
                    >
                      {percent}%
                    </button>
                  </th>
                  <td>
                    <ColorSample value={HEX} />
                  </td>
                  <td>
                    <code>{HEX}</code>
                  </td>
                  <td>
                    <code>{RGB.slice(4, -1)}</code>
                  </td>
                  <td>
                    <button
                      className="icon-button"
                      aria-label={'复制 ' + percent + '% 的 ' + format}
                      onClick={() => copy(text)}
                    >
                      <Copy size={15} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function MixerDesk() {
  const { primary, color, onPrimary } = useColor();
  const [end, setEnd] = useState('#FFFFFF');
  const [amount, setAmount] = useState(50);
  const [space, setSpace] = useState('srgb');
  const [format, setFormat] = useState<Format>('HEX');
  const [view, setView] = useState('band');
  const [details, setDetails] = useState(false);
  const target = readColor(end).color;
  const valid = color && target;
  const gamma = valid ? mixColors(color, target, amount / 100) : undefined;
  const linear = valid ? mixColors(color, target, amount / 100, 'linear') : undefined;
  const mixed = space === 'srgb' ? gamma : linear;
  const colors = valid ? Array.from({ length: 11 }, (_, i) => mixColors(color, target, i / 10, space)) : [];
  function exchange(keep: boolean) {
    setEnd(primary);
    onPrimary(end);
    if (keep) setAmount(100 - amount);
  }
  const steps = { colors, amount, setAmount, format };
  const long = view === 'table';
  const slider = (
    <section className="report-card color-mixing">
      <header className="rp-line">
        <h2>{long ? '终点颜色占比' : '终点颜色占比与色阶'}</h2>
        <ValueInput label="终点占比百分比" value={amount} onChange={(n) => setAmount(Math.round(n))} />
      </header>
      <div className="color-axis">
        <input
          type="range"
          value={amount}
          min={0}
          max={100}
          aria-label="混色比例"
          style={{ backgroundImage: 'linear-gradient(to right,' + colors.map((c) => hexColor(c)).join(',') + ')' }}
          onChange={(e) => setAmount(e.target.valueAsNumber)}
        />
        <Band {...steps} />
      </div>
    </section>
  );
  return (
    <>
      <ColorCommands>
        <SegmentedControl
          label="色阶视图"
          value={view}
          options={[
            { value: 'band', label: '色带' },
            { value: 'table', label: '逐档读数' },
          ]}
          onChange={setView}
        />
        {mixed && <SaveColor label="收藏混色结果" value={mixed} />}
        <button
          className="text-button"
          disabled={!mixed}
          onClick={() => setDetails(!details)}
          aria-expanded={details}
        >
          结果格式
        </button>
      </ColorCommands>
      <Controls>
        <Primary alpha={false} random={false} />
        <ColorField label="终点颜色" value={end} onChange={setEnd} />
        <div className="color-mix-exchange" role="group" aria-label="交换两端颜色">
          <button type="button" className="text-button" aria-label="交换并保持混合结果" disabled={!valid} onClick={() => exchange(true)}>
            <ArrowLeftRight size={14} />保持结果 · {100 - amount}%
          </button>
          <button type="button" className="text-button" aria-label="交换并保持比例" disabled={!valid} onClick={() => exchange(false)}>
            <ArrowLeftRight size={14} />保持比例 · {amount}%
          </button>
        </div>
        <select aria-label="混合空间" value={space} onChange={(e) => setSpace(e.target.value)}>
          <option value="srgb">sRGB 通道混合</option>
          <option value="linear">线性光混合</option>
        </select>
        <div className="rp-line rp-end">
          <select aria-label="复制结果格式" value={format} onChange={(e) => setFormat(e.target.value as Format)}>
            {names.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          {mixed && (
            <div className="color-export">
              <CopyColor text={colorFormats(mixed)[format]} strong>
                复制当前色
              </CopyColor>
            </div>
          )}
        </div>
      </Controls>
      {details && (
        <section className="report-card color-primary-detail">
          <header className="rp-line">
            <h2>混色结果</h2>
            <span>按透明度预乘，线性光先校正 sRGB 伽马。</span>
          </header>
          <div className="rp-line color-mix-controls">
            <Alpha color={color} change={onPrimary} />
            <RandomColor />
            <SaveColor />
            <Alpha label="终点颜色" color={target} change={setEnd} />
          </div>
          {mixed && <FormatList color={mixed} />}
        </section>
      )}
      {gamma && linear && (
        <div className="color-mixer" data-table={long}>
          <div className="color-mix-panels">
            <Preview color={gamma} label="sRGB" current={space === 'srgb'} />
            <Preview color={linear} label="线性光" current={space === 'linear'} />
            {slider}
          </div>
          {long && <Readings {...steps} />}
        </div>
      )}
    </>
  );
}
