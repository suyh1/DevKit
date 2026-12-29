import { memo, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';
import { clamp, contrastReport, contrastText, parseColor } from '../colors';
import { ColorSample } from '../color/ColorParts';
import { focusVisible } from '../surface-layout';

type Props = { colors: string[]; surface?: string; onChoose?: (foreground: string, background: string) => void };

export default function ContrastMatrix(props: Props) {
  const [open, setOpen] = useState(false);
  const summary = useRef<HTMLElement>(null);
  function close() {
    setOpen(false);
    requestAnimationFrame(() => focusVisible(summary.current));
  }
  return (
    <details className="report-card color-matrix" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary ref={summary}>收藏色对比矩阵 · {props.colors.length} 色</summary>
      {open &&
        (props.colors.length < 2 ? (
          <p>收藏两种以上颜色后，可比较文字与背景的 WCAG 对比度。</p>
        ) : (
          <Matrix {...props} close={close} />
        ))}
    </details>
  );
}

const Matrix = memo(function Matrix({ colors, surface, onChoose, close }: Props & { close: () => void }) {
  const [large, setLarge] = useState(false);
  const [spot, setSpot] = useState({ row: 0, col: 0 });
  const [single, setSingle] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const position = useRef({ x: 0, y: 0 });
  const dialog = useRef<HTMLDialogElement>(null);
  const overview = useRef({ x: 0, y: 0, row: 0, col: 0 });
  const returning = useRef(false);
  const last = colors.length - 1;
  const row = Math.min(last, spot.row),
    col = Math.min(last, spot.col);
  const values = useMemo(() => {
    const parsed = colors.map(parseColor);
    const base = surface ? parseColor(surface) : undefined;
    return parsed.map((fg) =>
      parsed.map((bg) => {
        const ratio = contrastReport(fg, bg, base);
        return {
          value: contrastText(ratio.ratio),
          grade: ratio.aaa ? 'AAA' : ratio.aa ? 'AA' : ratio.aaLarge ? '大字 AA' : '未通过',
          pass: ratio.aa,
        };
      }),
    );
  }, [colors, surface]);
  function move(nextRow: number, nextCol: number) {
    const target = viewport.current?.querySelector<HTMLElement>(
      '[data-row="' + clamp(nextRow, 0, last) + '"][data-col="' + clamp(nextCol, 0, last) + '"]',
    );
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }
  function key(e: KeyboardEvent<HTMLElement>) {
    const edge = e.metaKey || e.ctrlKey;
    switch (e.key) {
      case 'ArrowDown':
        move(single ? row : row + 1, col);
        break;
      case 'ArrowUp':
        move(single ? row : row - 1, col);
        break;
      case 'ArrowLeft':
        move(row, col - 1);
        break;
      case 'ArrowRight':
        move(row, col + 1);
        break;
      case 'Home':
        move(edge && !single ? 0 : row, 0);
        break;
      case 'End':
        move(edge && !single ? last : row, last);
        break;
      case 'Enter':
        onChoose?.(colors[row], colors[col]);
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
  function grow() {
    const node = viewport.current;
    if (node) position.current = { x: node.scrollLeft, y: node.scrollTop };
    setLarge(true);
  }
  function shrink() {
    returning.current = true;
    dialog.current?.close();
    setLarge(false);
  }
  useLayoutEffect(() => {
    if (large) {
      dialog.current?.showModal();
      move(row, col);
    } else if (returning.current) {
      viewport.current?.scrollTo(position.current.x, position.current.y);
      move(row, col);
      returning.current = false;
    }
  }, [large]);
  const content = (
    <>
      <header className="rp-line">
        <h3>行是文字色 · 列是背景色</h3>
        <span>WCAG 2.2</span>
        <label className="rp-line">
          <input
            type="checkbox"
            checked={single}
            onChange={(e) => {
              const next = e.target.checked;
              const node = viewport.current;
              if (next && node) overview.current = { x: node.scrollLeft, y: node.scrollTop, row, col };
              setSingle(next);
              requestAnimationFrame(() => {
                const saved = overview.current;
                if (!next && saved.row === row && saved.col === col) viewport.current?.scrollTo(saved.x, saved.y);
                move(row, col);
              });
            }}
          />
          单色对照
        </label>
        {single && (
          <select
            aria-label="对照文字色"
            value={row}
            onChange={(e) => setSpot({ row: Number(e.target.value), col })}
          >
            {colors.map((hex, i) => (
              <option key={hex} value={i}>
                {hex}
              </option>
            ))}
          </select>
        )}
        <div className="rp-end rp-line">
          {large ? (
            <button className="text-button" onClick={shrink}>
              <Minimize2 size={15} />
              返回矩阵
            </button>
          ) : (
            <button className="text-button" onClick={grow}>
              <Maximize2 size={15} />
              放大矩阵
            </button>
          )}
          <button
            className="text-button"
            onClick={() => {
              if (large) dialog.current?.close();
              close();
            }}
          >
            <X size={15} />
            关闭详情
          </button>
        </div>
      </header>
      <div className="contrast-matrix" ref={viewport} role="region" aria-label="收藏色对比度">
        <table aria-label="文字和背景的 WCAG 对比度">
          <colgroup>
            <col />
            {colors.map((c, j) => (
              <col key={c} data-active={j === col} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th>文字 / 背景</th>
              {colors.map((hex, j) => (
                <th key={hex} scope="col" data-active={j === col}>
                  <span>
                    <ColorSample value={hex} />
                    <code>{hex}</code>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {colors.map((fg, i) =>
              single && i !== row ? null : (
                <tr key={fg} data-active={i === row}>
                  <th scope="row">
                    <span>
                      <ColorSample value={fg} />
                      <code>{fg}</code>
                    </span>
                  </th>
                  {colors.map((bg, j) => {
                    const ratio = values[i][j];
                    const active = i === row && j === col;
                    return (
                      <td
                        key={bg}
                        tabIndex={active ? 0 : -1}
                        data-row={i}
                        data-col={j}
                        data-active={active}
                        title={'文字 ' + fg + ' / 背景 ' + bg}
                        aria-label={'文字 ' + fg + '，背景 ' + bg + '，' + ratio.value + ' 比 1，' + ratio.grade}
                        onClick={() => move(i, j)}
                        onFocus={() => setSpot({ row: i, col: j })}
                        onKeyDown={key}
                      >
                        <span>
                          <strong>{ratio.value} : 1</strong>
                          <span className="color-verdict" data-pass={ratio.pass}>
                            {ratio.grade}
                          </span>
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      <footer className="rp-line">
        <div className="rp-line color-matrix-readout" aria-live="polite" aria-atomic="true">
          <span>
            文字 <code>{colors[row]}</code>
          </span>
          <span>
            背景 <code>{colors[col]}</code>
          </span>
          <strong>{values[row][col].value} : 1</strong>
          <span>{values[row][col].grade}</span>
        </div>
        <span>普通文字 AA ≥ 4.5，AAA ≥ 7，大字 AA ≥ 3</span>
        {onChoose && (
          <button className="text-button rp-end" onClick={() => onChoose(colors[row], colors[col])}>
            使用这对颜色
          </button>
        )}
      </footer>
    </>
  );
  return large ? (
    <dialog
      aria-label="放大收藏色对比矩阵"
      className="color-matrix-panel color-matrix-dialog motion-native"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        shrink();
      }}
    >
      {content}
    </dialog>
  ) : (
    <div
      className="color-matrix-panel"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
    >
      {content}
    </div>
  );
});
