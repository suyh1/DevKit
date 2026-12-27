import { useMemo, useRef, useState } from 'react';
import { TextInput } from '../TextControl';
import { handleRange, moveGridLine, previewGrid, type GridCell } from './grid-preview';
import './grid-preview.css';

type Props = {
  input: string;
  options: Record<string, string>;
  busy?: boolean;
  guides?: boolean;
  selection?: number;
  change: (tracks: string, commit?: boolean) => void;
  onSelectArea?: (from: number, to: number, cell: GridCell) => void;
  preview?: ReturnType<typeof previewGrid>;
};
type Drag = { index: number; startX: number; width: number; before: number[]; latest?: string };

function Track({
  tracks,
  index,
  change,
  busy,
}: {
  tracks: number[];
  index: number;
  change: Props['change'];
  busy?: boolean;
}) {
  const [draft, set] = useState<string>();
  const [problem, tell] = useState('');
  const current = draft ?? String(tracks[index]);
  const invalid = !Number.isFinite(Number(current)) || Number(current) <= 0;
  function update(text: string) {
    tell('');
    set(text);
    if (Number.isFinite(Number(text)) && Number(text) > 0) {
      change(tracks.map((n, i) => (i === index ? Number(text) : n)).join(' '));
    }
  }
  function finish() {
    if (draft === undefined) return;
    if (invalid) tell('比例须大于 0，已恢复上次有效值。');
    set(undefined);
    change(tracks.join(' '), true);
  }
  return (
    <label className="grid-track">
      <TextInput
        type="number"
        step="any"
        value={current}
        readOnly={busy}
        aria-invalid={invalid}
        aria-label={'第 ' + (index + 1) + ' 列比例'}
        onChange={(e) => update(e.target.value)}
        onBlur={finish}
        onKeyDown={(e) => {
          const direction = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
          if (busy) return;
          if (direction) {
            e.preventDefault();
            update(
              String(Math.max(0.01, Number((tracks[index] + direction * (e.shiftKey ? 1 : 0.1)).toFixed(3)))),
            );
          } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            finish();
          }
        }}
      />
      <span>fr</span>
      {problem && <small role="status">{problem}</small>}
    </label>
  );
}

export function GridPreview({
  input,
  options,
  change,
  onSelectArea,
  busy,
  guides = true,
  selection,
  preview,
}: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [local, select] = useState<number>();
  const { model, message } = useMemo(() => preview ?? previewGrid(input, options), [input, options, preview]);
  if (!model)
    return (
      <p role="status" className="preview-note">
        {message}
      </p>
    );
  const { rows, areas, tracks, gap } = model;
  const sum = tracks.reduce((total, n) => total + n, 0);
  const gaps = (tracks.length - 1) * gap;
  const selected = selection ?? local;
  const one = rows.length === 1;
  const template = rows
    .map((row) => {
      if (one) return 'clamp(125px,19dvh,202px)';
      if (rows.length > 3) return '76px';
      return row[0] !== '.' && row.every((name) => name === row[0])
        ? 'clamp(72px,11dvh,130px)'
        : 'clamp(122px,25dvh,280px)';
    })
    .join(' ');
  function finish(index: number, cancel = false) {
    const d = drag.current;
    if (!d || d.index !== index) return;
    drag.current = null;
    if (d.latest) change(cancel ? d.before.join(' ') : d.latest, true);
  }
  return (
    <>
      {message && <p className="preview-note">{message}</p>}
      <div className="grid-canvas" data-guides={guides}>
        <div
          className="analysis-grid"
          ref={stage}
          style={{
            gridTemplateColumns: tracks.map((n) => 'minmax(0,' + n + 'fr)').join(' '),
            gridTemplateRows: 'auto ' + template,
            columnGap: gap,
            rowGap: gap,
            minWidth: tracks.length * 120 + gaps,
          }}
        >
          {tracks.map((_, i) => (
            <Track key={i} index={i} tracks={tracks} change={change} busy={busy} />
          ))}
          {areas.map(({ name, column, row, width, height, from, to }, i) => (
            <button
              type="button"
              key={from}
              className="grid-area-cell"
              aria-label={name === '.' ? '第 ' + row + ' 行第 ' + column + ' 列空位' : name}
              aria-pressed={selected === from}
              data-blank={name === '.'}
              style={{ gridColumn: column + ' / span ' + width, gridRow: row + 1 + ' / span ' + height }}
              onClick={() => {
                select(from);
                onSelectArea?.(from, to, areas[i]);
              }}
            >
              <b>{name}</b>
              {guides && (
                <small>
                  {width === 1 ? tracks[column - 1] + 'fr' : '跨 ' + width + ' 列'}
                  {height > 1 ? ' · 跨 ' + height + ' 行' : ''}
                </small>
              )}
            </button>
          ))}
          {tracks.slice(0, -1).map((n, i) => {
            const limits = handleRange(rows, i);
            return (
              <button
                key={'bar' + i}
                type="button"
                className="grid-divider"
                aria-disabled={busy}
                style={{
                  gridColumn: String(i + 1) + ' / span 1',
                  gridRow: limits ? limits[0] + 1 + ' / ' + (limits[1] + 1) : '1 / 2',
                  left: 'calc(100% + ' + gap / 2 + 'px)',
                }}
                aria-label={'拖动或用方向键调整第 ' + (i + 1) + ' 条列线'}
                title="拖动或使用左右方向键"
                onPointerDown={(e) => {
                  if (!e.isPrimary || e.button !== 0 || busy) return;
                  drag.current = {
                    index: i,
                    startX: e.clientX,
                    before: tracks,
                    width: Math.max(1, stage.current!.clientWidth - gaps),
                  };
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  const d = drag.current;
                  if (!d || d.index !== i) return;
                  const next = moveGridLine(
                    d.before,
                    i,
                    d.before[i] + ((e.clientX - d.startX) / d.width) * sum,
                  ).join(' ');
                  if (d.latest !== next) {
                    d.latest = next;
                    change(next);
                  }
                }}
                onPointerUp={() => finish(i)}
                onPointerCancel={() => finish(i, true)}
                onLostPointerCapture={() => finish(i)}
                onKeyDown={(e) => {
                  if (busy) return;
                  if (e.key === 'Escape') finish(i, true);
                  if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
                  e.preventDefault();
                  change(moveGridLine(tracks, i, n + (e.key === 'ArrowLeft' ? -0.1 : 0.1)).join(' '), true);
                }}
              />
            );
          })}
        </div>
      </div>
    </>
  );
}
