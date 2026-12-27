import { useId, useState, type ReactNode } from 'react';

type Props = {
  label: string;
  children: ReactNode;
  unit?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
};

// Allow intermediate edits such as a leading minus. Never send an empty
// number to CSS, and restore the last usable value on Escape or focus loss.
export default function VisualNumber({ label, children, unit, value, min, max, step = 1, onChange }: Props) {
  const [draft, setDraft] = useState<string>();
  const id = useId();
  const invalid =
    draft !== undefined &&
    (!draft || !Number.isFinite(Number(draft)) || Number(draft) < min || Number(draft) > max);
  return (
    <label className="ms-number">
      {children}
      <span>
        <input
          type="number"
          value={draft ?? value}
          aria-label={label}
          min={min}
          max={max}
          step={step}
          aria-invalid={invalid}
          aria-describedby={invalid ? id : undefined}
          onChange={(event) => {
            const { value, valueAsNumber } = event.target;
            setDraft(value);
            if (Number.isFinite(valueAsNumber) && valueAsNumber >= min && valueAsNumber <= max)
              onChange(valueAsNumber);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' || e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              setDraft(undefined);
            }
          }}
          onBlur={() => setDraft(undefined)}
        />
        {unit}
      </span>
      {invalid && (
        <small role="alert" id={id}>
          范围 {min}–{max}
        </small>
      )}
    </label>
  );
}
