import { useMemo, useState, useRef } from 'react';
import { Copy } from 'lucide-react';
import SegmentedControl from '../SegmentedControl';
import { TextInput } from '../TextControl';
import { usePages } from '../analysis/ReportControls';
import { ulidMilliseconds } from '../extended';
import { changeToolOption } from '../workbench';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { Identifier, IdentifierBatch } from './IdentifierDocuments';
import { useDocuments } from './document-context';
import { lineIndex } from './source-range';

const utc = (time: number) => new Date(time).toISOString().replace('T', ' ').replace('Z', ' UTC');

export default function UlidDocuments() {
  const { task, busy, edit } = useDocuments();
  const parse = task.options.mode === 'parse';
  const mode = useRef<HTMLDivElement>(null);
  const modes = (
    <div ref={mode} className="field-mode">
      <SegmentedControl
        label="ULID 模式"
        value={parse ? 'parse' : 'generate'}
        disabled={busy}
        options={[
          { value: 'generate', label: '生成' },
          { value: 'parse', label: '解析' },
        ]}
        onChange={(next) => {
          if (next === task.options.mode) return;
          edit(changeToolOption(task, 'mode', next));
          requestAnimationFrame(() =>
            mode.current?.querySelector<HTMLButtonElement>('button[aria-pressed=true]')?.focus(),
          );
        }}
      />
    </div>
  );
  return parse ? <UlidParsing mode={modes} /> : <UlidGenerator mode={modes} />;
}

function UlidGenerator({ mode }: { mode: React.ReactNode }) {
  const { task, busy, ready, option, edit } = useDocuments();
  const timestamp = task.options.timestamp || '';
  const [custom, set] = useState(!!timestamp);
  const select = useRef<HTMLSelectElement>(null);
  const valid = /^\d+$/.test(timestamp.trim()) && Number(timestamp) <= 281474976710655;
  const previous = task.output ? ulidMilliseconds(task.output.slice(0, 26)) : undefined;
  function restore() {
    set(false);
    option({ timestamp: '' });
    requestAnimationFrame(() => select.current?.focus());
  }
  return (
    <IdentifierBatch
      type="ULID"
      mode={mode}
      configuration={
        <label>
          时间
          <select
            ref={select}
            aria-label="时间来源"
            disabled={busy}
            value={custom || timestamp ? 'custom' : 'now'}
            onChange={(e) => {
              if (e.target.value === 'now') restore();
              else {
                set(true);
                option({ timestamp: String(Date.now()) });
              }
            }}
          >
            <option value="now">当前时间</option>
            <option value="custom">自定义时间</option>
          </select>
        </label>
      }
      description={
        <>
          {(custom || !!timestamp) && (
            <div className="rp-line ulid-millis">
              <label>
                自定义时间 · 毫秒时间戳
                <TextInput
                  aria-label="毫秒时间戳"
                  inputMode="numeric"
                  spellCheck={false}
                  aria-invalid={!!timestamp && !valid}
                  value={timestamp}
                  disabled={busy}
                  onChange={(e) => option({ timestamp: e.target.value })}
                />
              </label>
              <span>
                {valid
                  ? utc(Number(timestamp))
                  : timestamp
                    ? '请输入 0–281474976710655 的整数。'
                    : '留空将使用生成时的当前时间。'}
              </span>
              <button type="button" className="rp-end text-button" disabled={busy} onClick={restore}>
                恢复当前时间
              </button>
            </div>
          )}
          {ready && task.output && task.options.parseVisited === 'on' && (
            <button type="button" className="text-button" onClick={() =>
              edit({ ...changeToolOption(task, 'mode', 'parse'), input: task.output })}>
              用本批替换解析草稿（可撤销）
            </button>
          )}
          {task.status === 'stale' && previous !== undefined && (
            <span className="ulid-previous">
              上一批 · {task.output.slice(0, 10)} · {utc(previous)}
            </span>
          )}
        </>
      }
      time={
        ready && previous !== undefined ? (
          <span className="ulid-time">
            {previous} ms · {utc(previous)}
          </span>
        ) : undefined
      }
    />
  );
}

type Parsed = { ulid: string; timestamp?: number; utc?: string; randomness?: string; error?: string };
function readRows(text: string): Parsed[] {
  try {
    const data: unknown = JSON.parse(text);
    if (
      Array.isArray(data) &&
      data.every(
        (row) =>
          row &&
          typeof row.ulid === 'string' &&
          (typeof row.error === 'string' ||
            (typeof row.randomness === 'string' &&
              typeof row.timestamp === 'number' &&
              Number.isFinite(row.timestamp) &&
              Math.abs(row.timestamp) <= 8.64e15)),
      )
    )
      return data;
  } catch {
    /* A restored result may be unavailable. The source is still editable. */
  }
  return [];
}
function UlidParsing({ mode }: { mode: React.ReactNode }) {
  const { task, busy, option, ready, onEdit, copy, focusDocument, maximized } = useDocuments();
  const values = useMemo(() => (ready ? readRows(task.output) : []), [ready, task.output]);
  const pages = usePages(values, 25, task.output, '解析记录');
  const offsets = useMemo(() => lineIndex(task.input.replace(/\r\n?/g, '\n')).starts, [task.input]);
  const [selected, select] = useState<number>();
  const failed = values.filter((row) => !!row.error).length;
  function jump(i: number) {
    select(i + 1);
    focusDocument('input', offsets[i]);
  }
  const issue = /第 (\d+) 行/.exec(task.error);
  return (
    <DocumentFrame
      inputLabel="逐行输入"
      outputLabel={ready ? '解析结果' : '解析 ULID'}
      allowLayout
      settings={
        <>
          {mode}
          <SegmentedControl
            label="遇到无效行"
            disabled={busy}
            value={task.options.invalid === 'report' ? 'report' : 'stop'}
            options={[
              { value: 'stop', label: '遇错即停' },
              { value: 'report', label: '逐行报告' },
            ]}
            onChange={(invalid) => option({ invalid })}
          />
          <small>每行一个，最多 1,000 行</small>
        </>
      }
      problem={
        issue && (
          <button type="button" onClick={() => jump(Number(issue[1]) - 1)}>
            查看第 {issue[1]} 行
          </button>
        )
      }
    >
      <DocumentPair initialRatio={40} single={!ready}>
        <DocumentCode
          side="input"
          title="逐行输入 ULID"
          placeholder="每行 26 位 Crockford Base32"
          highlight={selected}
          preserveLineEndings
          onChange={(input) => {
            select(undefined);
            if (!busy) onEdit({ input });
          }}
        />
        {ready && (
          <section className="report-card ulid-results output-card" tabIndex={-1} hidden={!!maximized}>
            <header className="rp-line">
              <h2>解析结果 · {values.length} 条</h2>
              <span>{failed ? '无效 ' + failed + ' 行' : '时间与随机段'}</span>
              <div className="rp-end">{pages.pager}</div>
            </header>
            {!values.length && <p role="alert">请重新解析输入。</p>}
            <div className="ulid-rows" key={pages.page} tabIndex={0} role="region" aria-label="ULID 逐行解析">
              {pages.visible.map((row, i) => {
                const n = i + pages.start;
                return (
                  <section key={n} className="ulid-reading" data-invalid={!!row.error}>
                    <div className="rp-line">
                      <button type="button" className="text-button" onClick={() => jump(n)}>
                        第 {n + 1} 行
                      </button>
                      {row.error ? <code>{row.ulid || '空行'}</code> : <Identifier value={row.ulid} timed />}
                      <button
                        type="button"
                        className="icon-button rp-end"
                        aria-label={'复制第 ' + (n + 1) + ' 行标识'}
                        onClick={() => void copy(row.ulid)}
                      >
                        <Copy size={14} />
                      </button>
                    </div>
                    {row.error ? (
                      <span>{row.error}</span>
                    ) : (
                      <>
                        <span className="ulid-time">
                          {row.timestamp} ms · {utc(row.timestamp!)}
                        </span>
                        <div className="rp-line">
                          随机段 <code>{row.randomness}</code>
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={'复制第 ' + (n + 1) + ' 行随机段'}
                            onClick={() => void copy(row.randomness!)}
                          >
                            <Copy size={14} />
                          </button>
                        </div>
                      </>
                    )}
                  </section>
                );
              })}
            </div>
          </section>
        )}
      </DocumentPair>
    </DocumentFrame>
  );
}
