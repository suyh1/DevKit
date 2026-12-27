import { useLayoutEffect, useRef } from 'react';
import { TextInput } from './TextControl';
import { Plus, Trash2 } from 'lucide-react';
import { blankHttpRow } from './http-builder';
import type { HttpRow } from './http-builder';

export default function HttpKeyValues({
  label,
  rows,
  onChange,
  disabled
}: {
  label: string;
  rows: HttpRow[];
  onChange: (rows: HttpRow[]) => void;
  disabled: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  const pending = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (pending.current === undefined || !list.current) return;
    const target = list.current.querySelectorAll<HTMLInputElement>('.http-kv-row .kv-label:first-of-type input')[pending.current];
    (target ?? list.current.querySelector<HTMLButtonElement>(':scope > button'))?.focus();
    pending.current = undefined;
  }, [rows]);
  function patch(index: number, change: Partial<HttpRow>) {
    onChange(rows.map((row, i) => (i === index ? { ...row, ...change } : row)));
  }
  return (
    <div ref={list} className="http-key-values" aria-label={label}>
      {rows.length > 0 && <div className="http-kv-heading">
        <span>启用</span>
        <span>名称</span>
        <span>值</span>
        <span />
      </div>}
      {rows.map((row, index) => (
        <div className="http-kv-row" key={index}>
          <input
            className="form-check" type="checkbox"
            aria-label={`${label} ${index + 1} 启用`}
            checked={row.enabled}
            disabled={disabled}
            onChange={(event) => patch(index, { enabled: event.target.checked })}
          />
          <label className="kv-label"><span>名称</span><TextInput
            aria-label={`${label} ${index + 1} 名称`}
            placeholder="名称"
            value={row.key}
            disabled={disabled}
            onChange={(event) => patch(index, { key: event.target.value })}
          /></label>
          <label className="kv-label"><span>值</span><TextInput
            aria-label={`${label} ${index + 1} 值`}
            placeholder="值"
            value={row.value}
            disabled={disabled}
            onChange={(event) => patch(index, { value: event.target.value })}
          /></label>
          <button
            type="button"
            className="icon-button"
            aria-label={`删除${label} ${index + 1}`}
            disabled={disabled}
            onClick={() => { pending.current = Math.max(0, Math.min(rows.length - 2, index)); onChange(rows.filter((_, i) => i !== index)); }}
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <button type="button" className="text-button" disabled={disabled} onClick={() => { pending.current = rows.length; onChange([...rows, blankHttpRow()]); }}>
        <Plus size={14} />
        添加{label}
      </button>
    </div>
  );
}
