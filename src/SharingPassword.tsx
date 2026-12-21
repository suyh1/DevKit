import { useEffect, useRef, useState } from 'react';
import { Copy, Eye, EyeOff } from 'lucide-react';
import { copyText } from './motion-primitives';
import { Field } from './project-components';
import { TextInput } from './TextControl';

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  existing: boolean;
  visitor?: boolean;
  invalid?: boolean;
};

export default function SharingPassword({ label, value, onChange, existing, visitor, invalid }: Props) {
  const [show, setShow] = useState(false);
  const [notice, setNotice] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!value) {
      setShow(false);
      setNotice('');
    }
  }, [value]);

  function generate() {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    onChange(Array.from(crypto.getRandomValues(new Uint8Array(18)), n => alphabet[n & 63]).join(''));
    setNotice('口令已生成，请在保存前复制。');
    input.current?.focus();
  }

  async function copy() {
    try {
      await copyText(value);
      if (input.current?.value === value) setNotice('已复制口令。');
    } catch {
      if (input.current?.value === value) setNotice('复制失败，请显示后手动复制。');
    }
  }

  const hint = value.length < 8 ? '口令至少需要 8 位。' : notice;
  return <div className="sharing-password-field">
    <div className="visitor-password">
      <Field label={label}>
        <TextInput ref={input} data-visitor-field={visitor ? 'password' : undefined} data-default-password={visitor ? undefined : true}
          type={show && value ? 'text' : 'password'} autoComplete="new-password" placeholder="至少 8 位"
          required={!visitor && !existing} minLength={visitor ? undefined : 8} maxLength={128}
          aria-required={!existing} aria-invalid={invalid} value={value}
          onChange={e => { setNotice(''); onChange(e.target.value); }} />
      </Field>
      {value ? <div className="visitor-password-buttons">
        <button type="button" className="icon-button" aria-label={show ? '隐藏口令' : '显示口令'} onClick={() => setShow(!show)}>
          {show ? <EyeOff size={15} /> : <Eye size={15} />}
        </button>
        <button type="button" className="icon-button" aria-label="复制口令" title="复制口令"
          onClick={() => void copy()}><Copy size={15} /></button>
      </div> : <button type="button" className="text-button visitor-generate" onClick={generate}>生成口令</button>}
    </div>
    {!invalid && value && hint && <p role="status">{hint}</p>}
  </div>;
}
