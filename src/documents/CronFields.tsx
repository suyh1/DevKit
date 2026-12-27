import { useRef, useState } from 'react';
import NumberStepper from '../NumberStepper';
import { TextInput, TextArea } from '../TextControl';
import { cronTokens, fieldNames, patterns } from './cron-times';

export function CronFields({
  text,
  change,
  disabled,
  invalid,
  selectPreset,
  modal = false,
}: {
  text: string;
  change: (value: string) => void;
  disabled: boolean;
  invalid?: string;
  selectPreset?: (value: string) => void;
  modal?: boolean;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [position, select] = useState(0);
  const raw = text.replace(/\r\n?/g, '\n');
  const parts = cronTokens(raw);
  const cursor = parts.findIndex((s) => position <= s.to);
  const active = Math.min(4, cursor === -1 ? parts.length : cursor);
  const bad = invalid?.match(/Cron 字段(?:越界|无效)：(.+)/)?.[1];
  function focus(index: number) {
    const node = field.current;
    if (!node) return;
    const part = parts[index];
    node.focus();
    node.setSelectionRange(part?.from ?? raw.length, part?.to ?? raw.length);
    select(part?.from ?? raw.length);
  }
  return (
    <div className="cr-expr">
      <label className="cr-source">
        Cron 表达式
        <TextArea
          aria-label={modal ? '时区 Cron 表达式' : '五字段 Cron'}
          ref={field}
          placeholder="*/15 9-18 * * 1-5"
          spellCheck={false}
          disabled={disabled}
          rows={1}
          value={text}
          onChange={(e) => {
            change(e.target.value);
            select(e.target.selectionStart);
          }}
          onSelect={(e) => select(e.currentTarget.selectionStart)}
        />
      </label>
      <div className="cr-fields" role="group" aria-label="定位表达式字段">
        {fieldNames.map((name, i) => {
          const token = parts[i]?.token;
          return (
            <button
              type="button"
              key={name}
              aria-label={'定位' + name + '字段'}
              title={token}
              data-current={active === i || undefined}
              data-invalid={(!!bad && token === bad) || undefined}
              disabled={disabled}
              onClick={() => focus(i)}
            >
              <code>{token || '—'}</code>
              <span>{name}</span>
            </button>
          );
        })}
      </div>
      {selectPreset && (
        <select
          aria-label="Cron 预设"
          value={patterns.some(([, value]) => value === text) ? text : ''}
          onChange={(e) => {
            if (e.target.value) {
              select(0);
              selectPreset(e.target.value);
            }
          }}
          disabled={disabled}
        >
          <option value="">自定义</option>
          {patterns.map(([label, value]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      )}
      {invalid && parts.length > 5 && (
        <button type="button" className="text-button" onClick={() => focus(5)}>
          定位多余字段
        </button>
      )}
    </div>
  );
}

export function CronRange({
  options,
  change,
  disabled,
  max = 50,
}: {
  options: { start?: string; count?: string };
  change: (o: Record<string, string>) => void;
  disabled: boolean;
  max?: number;
}) {
  return (
    <>
      <label className="rp-line cr-start">
        起始 ISO 时间
        <TextInput
          aria-label="起始 ISO 时间"
          placeholder="留空使用当前时间"
          value={options.start ?? ''}
          onChange={(e) => change({ start: e.target.value })}
          disabled={disabled}
        />
      </label>
      <NumberStepper
        className="rd-limit rp-line"
        label="预览数量"
        min={1}
        max={max}
        value={options.count ?? ''}
        onChange={(count) => change({ count })}
        disabled={disabled}
      />
      <span className="cr-limit">1–{max} 次</span>
    </>
  );
}
