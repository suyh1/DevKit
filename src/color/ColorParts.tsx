import { useId, useState, type ReactNode } from 'react';
import { Check, Copy, Pipette, Shuffle, Star } from 'lucide-react';
import { TextInput } from '../TextControl';
import { MotionButton } from '../Motion';
import { clamp, colorFormats, hexColor, parseColor, type Color } from '../colors';
import { editableColor, randomColor, readColor } from './color-view';
import { useColor } from './ColorSession';

type FieldProps = { label: string; value: string; onChange: (value: string) => void; caption?: string };
export function ColorField({ label, value, onChange, caption }: FieldProps) {
  const id = useId();
  const { color, error } = readColor(value);
  return (
    <div className="color-field">
      <div className="color-field-row">
        {caption && <label htmlFor={id}>{caption}</label>}
        <span className="color-field-picker" data-invalid={!!error}>
          {error && <Pipette size={16} aria-hidden="true" />}
          <input
            type="color"
            aria-label={label + '色板'}
            title={label + '色板'}
            value={color ? hexColor(color, false) : '#000000'}
            onChange={(event) => onChange(editableColor({ ...parseColor(event.target.value), a: color?.a ?? 1 }))}
          />
        </span>
        <TextInput
          embedded
          id={id}
          aria-label={label}
          className="color-value-input"
          spellCheck={false}
          maxLength={200}
          aria-invalid={!!error}
          aria-describedby={error ? id + '-error' : undefined}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
      {error && (
        <small className="color-error" role="alert" id={id + '-error'}>
          {label}格式无效。{error}
        </small>
      )}
    </div>
  );
}

export function ValueInput({
  label,
  value,
  min = 0,
  max = 100,
  unit = '%',
  onChange,
  disabled,
  step = 1,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  unit?: string;
  onChange: (value: number) => void;
  disabled?: boolean;
  step?: number;
}) {
  const [draft, setDraft] = useState<string>();
  function settle(text: string) {
    if (text !== '' && Number.isFinite(Number(text))) onChange(clamp(Number(text), min, max));
    setDraft(undefined);
  }
  return (
    <span className="color-number">
      <input
        type="number"
        step={step}
        min={min}
        max={max}
        aria-label={label}
        value={draft ?? value}
        disabled={disabled}
        onChange={(e) => {
          const { value: raw, valueAsNumber: next } = e.target;
          setDraft(raw);
          if (Number.isFinite(next) && next >= min && next <= max) onChange(next);
        }}
        onBlur={(e) => settle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') settle(e.currentTarget.value);
          if (e.key === 'Escape') setDraft(undefined);
        }}
      />
      {unit}
    </span>
  );
}

export function Alpha({
  label = '主颜色',
  color,
  change,
}: {
  label?: string;
  color?: Color;
  change: (value: string) => void;
}) {
  const alpha = color ? Math.round(color.a * 10000) / 100 : 0;
  const update = (value: number) => color && change(colorFormats({ ...color, a: value / 100 }).RGB);
  return (
    <div className="rp-line color-alpha">
      <span>{label === '主颜色' ? '透明度' : label.replace('颜色', '') + '透明度'}</span>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        aria-label={label + '透明度'}
        value={alpha}
        disabled={!color}
        onChange={(e) => update(Number(e.target.value))}
      />
      <ValueInput label={label + '透明度百分比'} value={alpha} disabled={!color} onChange={update} />
    </div>
  );
}

export function Primary({
  label = '主颜色',
  caption,
  alpha = true,
  random = true,
}: {
  label?: string;
  caption?: string;
  alpha?: boolean;
  random?: boolean;
}) {
  const { primary, onPrimary, color } = useColor();
  return (
    <>
      <ColorField label={label} caption={caption} value={primary} onChange={onPrimary} />
      {alpha && <Alpha color={color} label={label} change={onPrimary} />}
      {random && <RandomColor />}
    </>
  );
}

export function RandomColor() {
  const { onPrimary } = useColor();
  return (
    <button className="text-button" onClick={() => onPrimary(randomColor())}>
      <Shuffle size={15} />
      随机色
    </button>
  );
}

export function SaveColor({
  label = '收藏主颜色',
  value,
  strong = false,
}: {
  label?: string;
  value?: Color;
  strong?: boolean;
}) {
  const { color, favorites, saveColor } = useColor();
  const candidate = value ?? color;
  const saved = candidate && favorites.includes(hexColor(candidate));
  return (
    <button
      type="button"
      className={strong ? 'run-button' : 'text-button'}
      disabled={!candidate}
      title={saved ? '已在我的收藏色中' : label}
      onClick={() => candidate && saveColor(candidate)}
    >
      {saved ? <Check size={15} /> : <Star size={15} />}
      {label}
    </button>
  );
}

export function CopyColor({
  text,
  children,
  label,
  strong = false,
}: {
  text: string;
  children: ReactNode;
  label?: string;
  strong?: boolean;
}) {
  const { copy } = useColor();
  return (
    <MotionButton
      variant="copy"
      className={strong ? 'run-button' : 'text-button'}
      onClick={() => copy(text)}
      aria-label={label}
    >
      <Copy size={14} />
      {children}
    </MotionButton>
  );
}

export function ColorSample({ value }: { value: string }) {
  return (
    <span className="color-sample color-checker" aria-hidden>
      <span style={{ background: value }} />
    </span>
  );
}

type FormatKey = keyof ReturnType<typeof colorFormats>;
const allFormats: FormatKey[] = ['HEX', 'HEXA', 'RGB', 'HSL', 'HSV', 'CMYK'];
export function FormatList({ color, names = allFormats }: { color: Color; names?: FormatKey[] }) {
  const formats = colorFormats(color);
  const { copy } = useColor();
  return (
    <div className="color-formats">
      {names.map((name) => {
        const value = formats[name];
        const alpha = color.a < 1 ? (name === 'HSV' || name === 'CMYK' ? '无透明度' : '含透明度') : '';
        return (
          <MotionButton
            variant="copy"
            key={name}
            onClick={() => copy(value)}
            aria-label={['复制', name, value, alpha].filter(Boolean).join(' ')}
          >
            <span>
              {name}
              {alpha && <small>{alpha}</small>}
            </span>
            <code>{value}</code>
            <Copy size={14} />
          </MotionButton>
        );
      })}
    </div>
  );
}

export function ColorFormats({ color }: { color: Color }) {
  return (
    <>
      <FormatList color={color} names={['HEX', 'RGB']} />
      <details className="color-more">
        <summary>更多格式</summary>
        <FormatList color={color} names={['HEXA', 'HSL', 'HSV', 'CMYK']} />
        <p>HSV、CMYK 不含透明度，CMYK 未应用印刷 ICC 配置。</p>
      </details>
    </>
  );
}

export function Controls({ children }: { children: ReactNode }) {
  return (
    <div className="rp-line color-control-panel" role="group" aria-label="颜色控制">
      {children}
    </div>
  );
}
