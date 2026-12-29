import { useLayoutEffect, useRef, useState } from 'react';
import { Clock3, Copy, Globe, ListOrdered } from 'lucide-react';
import { useDocuments } from './document-context';
import { DocumentFrame } from './DocumentFrame';
import { CronRange, CronFields } from './CronFields';
import { utcClock, weekday, type Schedule } from './cron-times';
import ZonedPreview from './ZonedPreview';
import './cron.css';

function Occurrences({ schedule }: { schedule: Schedule }) {
  const { task, copy } = useDocuments();
  const [selected, choose] = useState(0);
  const list = useRef<HTMLOListElement>(null);
  const { matches, complete, note, after } = schedule;
  const total = matches.length;
  const current = matches[selected];
  const date = current && new Date(current);
  const first = matches[0],
    last = matches.at(-1);
  const width = String(Math.max(total, 10)).length;
  const number = (n: number) => String(n).padStart(width, '0');
  useLayoutEffect(() => {
    const row = list.current?.children[selected];
    if (!row || !list.current) return;
    const bounds = row.getBoundingClientRect();
    const area = list.current.getBoundingClientRect();
    if (bounds.top < area.top) list.current.scrollTop += bounds.top - area.top;
    else if (bounds.bottom > area.bottom) list.current.scrollTop += bounds.bottom - area.bottom;
    if (selected) row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);
  return (
    <div className="cr-grid output-card" tabIndex={-1}>
      {date && (
        <section className="report-card cr-selected">
          <header className="rp-line">
            <Clock3 size={18} />
            <h2>{selected ? '所选触发' : '下次触发'}</h2>
            <span className="rp-end">UTC</span>
          </header>
          <div className="cr-readout" aria-live="polite">
            <time dateTime={current}>{utcClock(current)}</time>
            <strong>
              {date.getUTCMonth() + 1} 月 {date.getUTCDate()} 日 · {weekday[date.getUTCDay()]}
            </strong>
            <small>{date.getUTCFullYear()} 年 · UTC</small>
          </div>
          <div className="cr-range">
            <label className="rp-line">
              选择触发点{' '}
              <span className="rp-end">
                {number(selected + 1)} / {number(total)}
              </span>
              {total > 1 && (
                <input
                  type="range"
                  min={1}
                  max={total}
                  step={1}
                  value={selected + 1}
                  aria-label="选择触发时间"
                  aria-valuetext={'第 ' + (selected + 1) + ' 次 · ' + current}
                  onChange={(e) => choose(+e.target.value - 1)}
                />
              )}
            </label>
            {total > 1 && last && (
              <div className="rp-line">
                <button type="button" aria-label="首次触发" title={first} onClick={() => choose(0)}>
                  {utcClock(first)}
                </button>
                <button
                  type="button"
                  className="rp-end"
                  aria-label="最后触发"
                  title={last}
                  onClick={() => choose(total - 1)}
                >
                  {utcClock(last)}
                </button>
              </div>
            )}
            <button type="button" className="secondary-button" onClick={() => void copy(current)}>
              <Copy size={14} />
              复制当前时刻
            </button>
          </div>
        </section>
      )}
      <section className="report-card cr-times">
        <header className="rp-line">
          <ListOrdered size={17} />
          <h2>触发时间</h2>
          <strong className={complete ? 'cr-ok' : 'rp-warn'}>
            已找到 {total} / {Number(task.options.count || 10)} 次
          </strong>
          {!!total && (
            <button type="button" className="text-button rp-end" onClick={() => void copy(matches.join('\n'))}>
              <Copy size={14} />
              复制 {total} 次
            </button>
          )}
        </header>
        {!total ? (
          <p>搜索窗口内没有触发时间。</p>
        ) : (
          <ol ref={list} aria-label="UTC 触发时间">
            {matches.map((iso, index) => (
              <li key={iso} data-current={index === selected || undefined}>
                <button
                  type="button"
                  aria-label={'选择触发点 ' + (index + 1)}
                  aria-pressed={index === selected}
                  onClick={() => choose(index)}
                >
                  <span>{number(index + 1)}</span>
                  <time dateTime={iso}>
                    <span>{iso.split('T')[0]}</span>
                    <strong>{utcClock(iso)}</strong>
                  </time>
                  <span>UTC</span>
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={'复制触发时间 ' + (index + 1)}
                  onClick={() => void copy(iso)}
                >
                  <Copy size={14} />
                </button>
              </li>
            ))}
          </ol>
        )}
        <footer className="rp-line">
          <span>起点 {after}</span>
          <span className="rp-end">{note}</span>
        </footer>
      </section>
    </div>
  );
}

export default function CronDocuments() {
  const { task, ready, busy, onEdit, edit, option, load } = useDocuments();
  const [preview, show] = useState(false);
  const source = useRef<HTMLDivElement>(null);
  const { input, options } = task;
  return (
    <DocumentFrame
      inputLabel="编辑 Cron"
      outputLabel={ready ? '触发时间' : '预览时间'}
      onShow={(side) => {
        if (side === 'input') {
          source.current?.querySelector('textarea')?.focus();
          return true;
        }
      }}
      commands={
        <button type="button" className="text-button" aria-haspopup="dialog" onClick={() => show(true)}>
          <Globe size={14} />按 IANA 时区预览
        </button>
      }
      settings={
        <>
          <div
            ref={source}
            className="cr-controls input-card"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) e.preventDefault();
            }}
            onDrop={(e) => {
              const files = e.dataTransfer.files;
              if (files.length) {
                e.preventDefault();
                void load(files, false);
              }
            }}
          >
            <CronFields
              text={input}
              change={(value) => onEdit({ input: value })}
              disabled={busy}
              invalid={task.error}
              selectPreset={(value) => edit({ input: value, fileName: undefined, encoding: undefined })}
            />
            {task.fileName && (
              <span className="cr-file" title={task.fileName}>
                {task.fileName}
              </span>
            )}
          </div>
          <strong className="cr-zone">UTC</strong>
          <CronRange options={options} disabled={busy} change={(o) => option(o)} />
        </>
      }
    >
      {ready && <Occurrences key={task.output} schedule={JSON.parse(task.output)} />}
      <ZonedPreview active={preview} close={() => show(false)} />
    </DocumentFrame>
  );
}
