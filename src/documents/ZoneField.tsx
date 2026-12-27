import { useId } from 'react';
import { TextInput } from '../TextControl';
const zones = [
  'UTC',
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Los_Angeles',
];
export default function ZoneField({
  label = '目标 IANA 时区',
  zone,
  change,
  disabled = false,
}: {
  label?: string;
  zone: string;
  change: (zone: string) => void;
  disabled?: boolean;
}) {
  const list = useId();
  return (
    <label className="rp-line local-zone">
      {label}
      <TextInput
        aria-label={label}
        value={zone}
        list={list}
        placeholder="Asia/Shanghai"
        autoComplete="off"
        disabled={disabled}
        onChange={(e) => change(e.target.value)}
        title="可输入其他有效的 IANA 时区，列表仅提供常用建议。"
      />
      <datalist id={list}>
        {zones.map((value) => (
          <option key={value} value={value} />
        ))}
      </datalist>
    </label>
  );
}
