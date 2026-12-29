import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Clock3, Copy, Globe, Sun } from 'lucide-react';
import { TextInput } from '../TextControl';
import SegmentedControl from '../SegmentedControl';
import { usePages } from '../analysis/ReportControls';
import { timestampDate, precisionNotice } from '../time-conversion';
import type { Task } from '../workbench';
import { DocumentFrame } from './DocumentFrame';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import TimeComparison, { TimeUnit } from './TimeComparison';
import ZoneField from './ZoneField';
import { durationLabel, timeValues, localClock, singleClock, nextInvalidLine } from './time-records';
import { lineIndex } from './source-range';
import './time-documents.css';

function TimeCards() {
  const { task, copy, edit, busy } = useDocuments();
  const { input, options } = task;
  const date = timestampDate(input, options.unit);
  function clock(utc: boolean) {
    const value = singleClock(date, utc);
    return (
      <section className={'report-card time-card ' + (utc ? 'time-utc' : 'time-local')}>
        <div className="rp-line">
          {utc ? <Globe size={21} /> : <Sun size={22} />}
          <div>
            <h2>{value.name}</h2>
            <span>{value.offset}</span>
          </div>
          <button className="text-button rp-end" onClick={() => void copy(value.copy)}>
            <Copy size={14} />
            复制{utc ? ' UTC' : '本地时间'}
          </button>
        </div>
        <strong>{value.clock}</strong>
        <time dateTime={date.toISOString()}>{value.text}</time>
      </section>
    );
  }
  function numeric(unit: 's' | 'ms') {
    const label = unit === 's' ? '秒' : '毫秒';
    const value = String(unit === 's' ? Math.floor(+date / 1000) : +date);
    return (
      <section className="report-card time-card time-number">
        <div className="rp-line">
          <Clock3 size={17} />
          <h2>{label}时间戳</h2>
          <button
            className="text-button rp-end"
            disabled={busy}
            onClick={() =>
              edit({ input: value, options: { ...options, unit }, fileName: undefined, encoding: undefined }, true)
            }
          >
            使用{label}值
          </button>
          <button className="text-button" aria-label={'复制' + label + '时间戳'} onClick={() => void copy(value)}>
            <Copy size={14} />
            {label}
          </button>
        </div>
        <strong>{value}</strong>
      </section>
    );
  }
  const note = precisionNotice(input);
  return (
    <div className="time-cards output-card" tabIndex={-1}>
      {clock(false)}
      {clock(true)}
      {numeric('s')}
      {numeric('ms')}
      {note && <p className="rp-warn">{note}</p>}
    </div>
  );
}

function TimeBatch({ selected, locate }: { selected: number; locate: (n: number) => void }) {
  const { task, copy } = useDocuments();
  const { output, options } = task;
  const { rows, zone } = useMemo(() => timeValues(output, options.unit), [output, options.unit]);
  const { visible, pager, page, change } = usePages(rows, 50, output, '批量转换');
  const current = Math.min(selected, rows.length);
  const cell = useRef<HTMLButtonElement>(null);
  const pending = useRef(true);
  const lastSelected = useRef(selected);
  const lastInvalid = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (selected !== lastSelected.current) {
      lastSelected.current = selected;
      pending.current = true;
    }
  }, [selected]);
  useLayoutEffect(() => {
    if (!pending.current) return;
    const wanted = Math.max(0, Math.floor((current - 1) / 50));
    if (page !== wanted) {
      change(wanted);
      return;
    }
    pending.current = false;
    if (current > 1) cell.current?.scrollIntoView({ block: 'nearest' });
  }, [current, page, change]);
  const stats = useMemo(() => {
    const dates = new Set<string>(),
      offsets = new Set<string>(),
      diffs = new Set<number>();
    let errors = 0;
    for (const row of rows) {
      if (!row.iso) {
        errors++;
        continue;
      }
      const here = localClock(row.local);
      dates.add(here.day);
      offsets.add(here.offset);
      if (row.delta !== undefined) diffs.add(row.delta);
    }
    return {
      day: dates.size === 1 ? [...dates][0] : '',
      offset: offsets.size === 1 ? [...offsets][0] : '',
      errors,
      cadence: !errors && diffs.size === 1 ? durationLabel([...diffs][0]) : '',
    };
  }, [rows]);
  return (
    <section className="report-card time-result output-card" tabIndex={-1}>
      <header className="rp-line">
        <h2>批量转换 · {rows.length} 条</h2>
        <span>{options.unit === 'ms' ? '毫秒 (ms)' : '秒 (s)'} · {zone}</span>
        {stats.cadence && <span>相邻间隔 {stats.cadence}</span>}
        {stats.errors > 0 && (
          <>
            <strong className="rp-warn">{stats.errors} 条错误</strong>
            <button type="button" className="text-button" onClick={() => {
              const after = lastInvalid.current === current ? current : current - 1;
              const line = nextInvalidLine(rows, after);
              if (line !== undefined) {
                lastInvalid.current = line;
                change(Math.floor((line - 1) / 50));
                locate(line);
              }
            }}>下一条错误</button>
          </>
        )}
        <button type="button" className="text-button rp-end" onClick={() => locate(current)}>
          编辑时间戳
        </button>
      </header>
      <div className="rp-table time-scroll" role="region" aria-label="批量转换对照" tabIndex={0}>
        <table>
          <thead>
            <tr>
              {['序号', '时间戳或原值', 'UTC', zone + (stats.offset ? ' · ' + stats.offset : ''), '相邻间隔'].map(
                (label, i) => (
                  <th key={i} scope="col">
                    {label}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {visible.map(({ raw, line, iso, local, note, delta }) => {
              const here = localClock(local);
              return (
                <tr key={line} data-current={line === current || undefined}>
                  <th scope="row">{line}</th>
                  <td>
                    <button
                      type="button"
                      aria-label={'编辑第 ' + line + ' 行'}
                      className="time-link"
                      ref={line === current ? cell : undefined}
                      onClick={() => locate(line)}
                    >
                      {raw.trim() ? raw : '（空行）'}
                    </button>
                  </td>
                  {iso ? (
                    <>
                      <td>
                        <time dateTime={iso}>
                          {iso
                            .replace('T', ' ')
                            .replace(/\.000Z$/, '')
                            .replace(/Z$/, '')
                            .replace(/(\d\d:\d\d):00$/, '$1')}
                        </time>
                        {note && <small>{note}</small>}
                      </td>
                      <td>
                        {!stats.day && here.day + ' '}
                        {here.clock}
                        {!stats.offset && ' ' + here.offset}
                      </td>
                    </>
                  ) : (
                    <td colSpan={2} className="rp-warn">
                      {note}
                    </td>
                  )}
                  <td>
                    {!iso ? (
                      '—'
                    ) : line === 1 ? (
                      <span aria-label="无前值" title="首行无前值">
                        —
                      </span>
                    ) : delta === undefined ? (
                      '上行无效'
                    ) : (
                      durationLabel(delta)
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <footer className="rp-line">
        {stats.day && (
          <span>
            {zone} · {stats.day}
          </span>
        )}
        {pager}
        <button type="button" className="text-button rp-end" onClick={() => void copy(output)}>
          <Copy size={14} />
          复制全部 {rows.length} 条（TSV）
        </button>
      </footer>
    </section>
  );
}

type Draft = Pick<Task, 'input' | 'fileName' | 'encoding'> & { unit: string };
export default function TimeDocuments() {
  const { task, ready, busy, option, edit, onEdit, focusDocument, maximized } = useDocuments();
  const { input, options, fileName, encoding } = task;
  const { unit } = options;
  const batch = options.mode === 'batch';
  const [comparing, compare] = useState(false);
  const [typing, write] = useState(false);
  const [line, point] = useState(1);
  useLayoutEffect(() => {
    if (ready) write(false);
  }, [ready]);
  const field = useRef<HTMLInputElement>(null);
  const drafts = useRef<Record<string, Draft>>({});
  const multiline = !batch && /[\r\n]/.test(input);
  function mode(next: string) {
    if (next === options.mode) return;
    drafts.current[options.mode] = { input, fileName, encoding, unit };
    const draft = drafts.current[next] ?? { input: batch ? input.split(/\r?\n/, 1)[0] : input, unit };
    point(1);
    write(false);
    edit({
      input: draft.input,
      fileName: draft.fileName,
      encoding: draft.encoding,
      options: { ...options, unit: draft.unit, mode: next },
    });
  }
  function locate(n: number) {
    if (!batch && !multiline) {
      field.current?.focus();
      return;
    }
    write(true);
    point(n);
    focusDocument('input', lineIndex(input.replace(/\r\n?/g, '\n')).starts[n - 1]);
  }
  const show = (batch || multiline) && (!ready || typing || !!maximized);
  return (
    <DocumentFrame
      inputLabel={batch ? '编辑时间戳' : '单值输入'}
      outputLabel={ready ? '转换结果' : batch ? '批量转换' : '转换时间'}
      onShow={(side) => {
        if (side === 'input') {
          locate(line);
          return true;
        }
      }}
      settings={
        <>
          <div className="rp-line time-modes">
            <SegmentedControl
              className="field-mode"
              disabled={busy}
              label="处理方式"
              value={batch ? 'batch' : 'single'}
              options={[
                { value: 'single', label: '单值' },
                { value: 'batch', label: '批量' },
              ]}
              onChange={mode}
            />
            <button type="button" className="text-button" aria-haspopup="dialog" onClick={() => compare(true)}>
              比较时刻
            </button>
          </div>
          {!batch && !multiline && (
            <TextInput
              ref={field}
              aria-label="时间戳或 ISO 日期"
              placeholder="时间戳或带时区的 ISO 日期"
              className="time-stamp"
              disabled={busy}
              value={input}
              onChange={(e) => onEdit({ input: e.target.value })}
            />
          )}
          <TimeUnit unit={unit} change={(unit) => option({ unit })} disabled={busy} />
          {batch ? (
            <ZoneField zone={options.zone} disabled={busy} change={(zone) => option({ zone })} />
          ) : (
            <>
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => edit({ input: new Date().toISOString(), fileName: undefined, encoding: undefined })}
              >
                <Clock3 size={14} />
                填入当前时间
              </button>
              {fileName && (
                <span title={fileName} className="time-file">
                  {fileName}
                </span>
              )}
              <span className="time-zone-name">本地时区 · {Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
            </>
          )}
        </>
      }
    >
      {(batch || multiline) && (
        <DocumentCode
          side="input"
          hidden={!show}
          title={batch ? '时间戳或 ISO 日期' : '单值原文'}
          language="text"
          preserveLineEndings
          actions={
            ready && (
              <button type="button" className="text-button" onClick={() => write(false)}>
                收起原文
              </button>
            )
          }
          placeholder="每行一个时间戳或带时区的 ISO 日期"
          onCursor={(_a, _b, n) => point(n)}
        />
      )}
      {ready && !maximized && (batch ? <TimeBatch selected={line} locate={locate} /> : <TimeCards />)}
      <TimeComparison active={comparing} close={() => compare(false)} />
    </DocumentFrame>
  );
}
