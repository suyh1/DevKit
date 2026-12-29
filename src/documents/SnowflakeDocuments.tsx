import { useEffect, useMemo, useRef, useState } from 'react';
import SegmentedControl from '../SegmentedControl';
import NumberStepper from '../NumberStepper';
import { TextInput, TextArea } from '../TextControl';
import { snowflakeLayout, snowflakeSegments, type SnowflakeLayout } from '../analysis/snowflake-layout';
import { usePages } from '../analysis/ReportControls';
import { DocumentFrame } from './DocumentFrame';
import { useDocuments } from './document-context';
import { records, type SnowflakeRecord } from './snowflake-rows';
import SnowflakeReading from './SnowflakeReading';
import { taskExample } from '../task-example';
import type { Task } from '../workbench';
import './snowflake.css';

const presets = [
  ['twitter', 'Twitter / Hutool · 41-5-5-12'],
  ['discord', 'Discord · 41-5-5-12'],
  ['sonyflake', 'Sonyflake · 39-8-16 · 10 ms'],
  ['custom', '自定义纪元和位宽'],
];

function SnowRows({
  rows,
  layout,
  generate,
}: {
  rows: SnowflakeRecord[];
  layout: SnowflakeLayout;
  generate: boolean;
}) {
  const { copy } = useDocuments();
  const [selected, select] = useState(0);
  const [reveal, show] = useState(!generate);
  const { visible, pager, start } = usePages(rows, 50, undefined, '雪花 ID');
  useEffect(() => select(start), [start]);
  const current = rows[selected];
  const block = useRef<HTMLDivElement>(null);
  const small = rows.length === 1 && !generate;
  const offsets = generate && rows.some((row) => row.offset !== '0');
  return (
    <div className="snow-output output-card" tabIndex={-1}>
      {!small && (
        <section className="report-card snow-table">
          <header className="rp-line">
            <h2>雪花 ID · {rows.length} 条</h2>
            {pager}
            <button
              type="button"
              className="text-button rp-end"
              onClick={() => void copy(rows.map((r) => r.id).join('\n'))}
            >
              复制全部 ID
            </button>
          </header>
          <div className="rp-table" role="region" aria-label="雪花 ID 清单" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th scope="col">序号</th>
                  <th scope="col">雪花 ID</th>
                  <th scope="col">时间 · UTC</th>
                  {layout.dcBits > 0n && <th scope="col">数据中心</th>}
                  {layout.workerBits > 0n && <th scope="col">机器</th>}
                  {layout.seqBits > 0n && <th scope="col">序列</th>}
                  {offsets && <th scope="col">时间片偏移</th>}
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr key={row.index} data-selected={selected === row.index || undefined}>
                    <td>{row.index + 1}</td>
                    <td>
                      <button
                        type="button"
                        className="snow-id"
                        aria-label={'选择第 ' + (row.index + 1) + ' 条'}
                        onClick={() => select(row.index)}
                      >
                        {row.id}
                      </button>
                    </td>
                    <td>
                      <time dateTime={row.utc.includes('T') ? row.utc : undefined}>
                        {row.utc.replace('T', ' ').replace(/Z$/, '')}
                      </time>
                    </td>
                    {layout.dcBits > 0n && <td>{row.dc}</td>}
                    {layout.workerBits > 0n && <td>{row.worker}</td>}
                    {layout.seqBits > 0n && <td className="snow-counter">{row.seq}</td>}
                    {offsets && <td>{row.offset}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className="rp-line">
            <span>
              第 {selected + 1} 条 · {current.id}
            </span>
            <button type="button" className="text-button" onClick={() => void copy(current.id)}>
              复制所选 ID
            </button>
            <button
              type="button"
              className="text-button rp-end"
              aria-expanded={reveal}
              onClick={() => {
                show(!reveal);
                if (!reveal)
                  requestAnimationFrame(() => {
                    block.current?.focus({ preventScroll: true });
                    block.current?.scrollIntoView({ block: 'nearest' });
                  });
              }}
            >
              {reveal ? '收起位段' : '查看位段'}
            </button>
          </footer>
        </section>
      )}
      {reveal && (
        <div ref={block} tabIndex={-1}>
          <button className="text-button" type="button" onClick={() => void copy([
            'ID ' + current.id,
            '布局 ' + snowflakeSegments(layout).map(item => item.label + ' ' + item.bits + ' 位').join(' · '),
            '纪元 ' + layout.epoch + ' ms · 单位 ' + layout.unitMs + ' ms',
            '时间 ' + current.utc + ' · ' + current.timestamp + ' ms',
            '数据中心 ' + current.dc + ' · 机器 ' + current.worker + ' · 序列 ' + current.seq,
          ].join('\n'))}>复制解析说明</button>
          <SnowflakeReading row={current} layout={layout} />
        </div>
      )}
    </div>
  );
}

type Draft = Pick<Task, 'input' | 'encoding' | 'fileName'>;
export default function SnowflakeDocuments() {
  const { task, ready, busy, option, edit, onEdit, load } = useDocuments();
  const { input, output, options: o } = task;
  const generate = o.mode === 'generate';
  const drafts = useRef<Record<string, Draft>>({});
  const entry = useRef<HTMLDivElement>(null);
  const data = useMemo(() => (ready ? records(output, generate) : []), [output, generate, ready]);
  let layout: SnowflakeLayout | undefined;
  try {
    layout = snowflakeLayout(o);
  } catch {
    /* The worker reports invalid custom widths on run. */
  }
  function mode(next: string) {
    if (next === o.mode) return;
    drafts.current[o.mode] = { input, encoding: task.encoding, fileName: task.fileName };
    const draft = drafts.current[next];
    const value = draft?.input ?? (next === 'generate' ? '5' : data.map((row) => row.id).join('\n'));
    edit({ input: value, encoding: draft?.encoding, fileName: draft?.fileName, options: { ...o, mode: next } });
  }
  function field(name: string, key: string, placeholder = '') {
    return (
      <label>
        {name}
        <TextInput
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          aria-label={name}
          value={o[key] ?? ''}
          placeholder={placeholder}
          onChange={(e) => option({ [key]: e.target.value })}
          disabled={busy}
        />
      </label>
    );
  }
  function go() {
    entry.current?.querySelector<HTMLElement>(generate ? 'input[aria-label="毫秒时间戳"]' : 'textarea')?.focus();
  }
  const dc = !layout || layout.dcBits > 0n,
    worker = !layout || layout.workerBits > 0n,
    sequence = !layout || layout.seqBits > 0n;
  return (
    <DocumentFrame
      inputLabel={generate ? '生成参数' : '雪花 ID'}
      outputLabel={ready ? (generate ? '查看 ID' : '查看位段') : generate ? '生成雪花 ID' : '解析 ID'}
      settings={
        <>
          <SegmentedControl
            label="雪花 ID 模式"
            className="field-mode"
            value={o.mode}
            disabled={busy}
            options={[
              { value: 'parse', label: '解析' },
              { value: 'generate', label: '生成' },
            ]}
            onChange={mode}
          />
          <select
            aria-label="雪花 ID 预设"
            value={o.preset}
            disabled={busy}
            onChange={(e) => option({ preset: e.target.value }, ready && !generate && e.target.value !== 'custom')}
          >
            {presets.map(([key, label]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </select>
          {layout && o.preset !== 'custom' && <span className="snow-epoch">纪元 {layout.epoch.toString()} ms</span>}
          {generate && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => edit(taskExample(task), true)}
            >
              生成八条示例
            </button>
          )}
        </>
      }
      onShow={(side) => {
        if (side === 'input') {
          go();
          return true;
        }
      }}
    >
      <div
        className="snow-source input-card"
        ref={entry}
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
        {o.preset === 'custom' && (
          <section className="report-card snow-custom">
            {field('自定义纪元毫秒', 'epoch', '1288834974657')}
            {field('数据中心位宽', 'dcBits', '5')}
            {field('机器位宽', 'workerBits', '5')}
            {field('序列号位宽', 'seqBits', '12')}
            <span>位宽合计最多 26 位</span>
          </section>
        )}
        {generate ? (
          <div className="snow-config">
            <section className="report-card">
              <h2>时间</h2>
              {field('毫秒时间戳', 'baseTimestamp', '留空使用当前时间')}
            </section>
            {(dc || worker) && (
              <section className="report-card">
                <h2>机器参数</h2>
                <div>
                  {dc && field('数据中心 ID', 'datacenter', '1')}
                  {worker && field('机器 ID', 'worker', '1')}
                </div>
              </section>
            )}
            <section className="report-card">
              <h2>序列与数量</h2>
              <div>
                {sequence && field('起始序列号', 'startSequence', '0')}
                <NumberStepper
                  label="生成数量"
                  className="snow-step"
                  disabled={busy}
                  min={1}
                  max={1000}
                  value={input}
                  onChange={(input) => onEdit({ input })}
                />
              </div>
            </section>
          </div>
        ) : (
          <label className="rp-line snow-parse">
            雪花 ID
            <TextArea
              spellCheck={false}
              rows={1}
              value={input}
              aria-label="雪花 ID"
              placeholder="可粘贴多个十进制 ID，用空格、逗号或换行分隔"
              disabled={busy}
              onChange={(e) => onEdit({ input: e.target.value })}
            />
          </label>
        )}
        {task.fileName && <span className="snow-origin">{task.fileName}</span>}
      </div>
      {layout && !!data.length && <SnowRows key={task.revision} rows={data} generate={generate} layout={layout} />}
    </DocumentFrame>
  );
}
