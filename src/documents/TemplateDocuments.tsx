import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import { ArrowLeftRight, ChevronLeft, ChevronRight, Copy, FileUp, PencilLine, Plus, Table2 } from 'lucide-react';
import ActionPopover from '../ActionPopover';
import ResultPager from '../ResultPager';
import SegmentedControl from '../SegmentedControl';
import { byAnalysis } from '../analysis/catalog';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import { useDocuments, type DocumentRole } from './document-context';
import DocumentCode from './DocumentCode';
import { templateData, templateFields, previewCell } from './template-fields';
import './template.css';

const modes = [
  { value: 'row', label: '逐条' },
  { value: 'all', label: '全文' },
];
const separators = byAnalysis.get('template-render')!.labels.separator as [string, string][];
const size = 40;

function TemplateRows({
  data,
  index,
  pick,
  edit,
}: {
  data: ReturnType<typeof templateData>;
  index: number;
  pick: (n: number) => void;
  edit: () => void;
}) {
  const { task, inputFile, busy, load } = useDocuments();
  const { records, columns } = data;
  const page = Math.floor(index / size),
    start = page * size;
  const grid = useRef<HTMLDivElement>(null);
  const cols = columns.slice(0, 24);
  useLayoutEffect(() => {
    const list = grid.current;
    const row = list?.querySelector<HTMLButtonElement>('button[aria-current]');
    if (!row || !list) return;
    const top = list.getBoundingClientRect(),
      bounds = row.getBoundingClientRect();
    const header = list.firstElementChild?.getBoundingClientRect().height ?? 0;
    if (bounds.top < top.top + header) list.scrollTop += bounds.top - top.top - header;
    else if (bounds.bottom > top.bottom) list.scrollTop += bounds.bottom - top.bottom;
  }, [index]);
  return (
    <section
      className="report-card input-card tp-records"
      tabIndex={-1}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        const files = e.dataTransfer.files;
        if (files.length) {
          e.preventDefault();
          e.stopPropagation();
          void load(files, false);
        }
      }}
    >
      <header className="rp-line">
        <h2>数据</h2>
        {task.fileName && (
          <span title={task.fileName} className="tp-name">
            {task.fileName}
          </span>
        )}
        <span>{records.length} 条</span>
        <div className="rp-line rp-end">
          <button type="button" className="text-button" onClick={edit} disabled={busy}>
            <PencilLine size={14} />
            编辑数据
          </button>
          <button type="button" className="text-button" onClick={() => inputFile.current?.click()} disabled={busy}>
            <FileUp size={14} />
            打开文件
          </button>
        </div>
      </header>
      <div className="tp-grid" ref={grid} style={{ '--tp-cols': Math.max(1, cols.length) } as React.CSSProperties}>
        {cols.length > 0 && (
          <div className="tp-line">
            {cols.map((key) => (
              <span key={key} title={key}>
                {key}
              </span>
            ))}
          </div>
        )}
        {records.slice(start, start + size).map((row, i) => {
          const n = start + i;
          return (
            <button
              key={n}
              type="button"
              className="tp-line"
              aria-current={n === index || undefined}
              onKeyDown={(e) => {
                const delta = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
                if (!delta) return;
                e.preventDefault();
                pick(Math.min(records.length - 1, Math.max(0, n + delta)));
                requestAnimationFrame(() =>
                  grid.current
                    ?.querySelector<HTMLButtonElement>('button[aria-current]')
                    ?.focus({ preventScroll: true }),
                );
              }}
              onClick={() => pick(n)}
            >
              {cols.length ? (
                cols.map((key) => <span key={key}>{previewCell(row, key)}</span>)
              ) : (
                <span>第 {n + 1} 条</span>
              )}
            </button>
          );
        })}
      </div>
      {(columns.length > cols.length || records.length > size) && (
        <footer className="rp-line">
          {columns.length > cols.length && (
            <span>
              显示前 {cols.length} 列，编辑数据可查看全部 {columns.length} 列。
            </span>
          )}
          <ResultPager
            page={page}
            pages={Math.ceil(records.length / size)}
            onPage={(n) => pick(n * size)}
            label="数据分页"
            jumpLabel="数据页码"
          />
        </footer>
      )}
    </section>
  );
}

export default function TemplateDocuments() {
  const { task, ready, busy, narrow, edit, option, focusDocument, maximized, copy, targetFile } = useDocuments();
  const { input, output, options, details } = task;
  const [record, pick] = useState(0);
  const [source, write] = useState(false);
  const [mode, display] = useState('row');
  const returnSeparator = useRef(false);
  const separatorField = useRef<HTMLSelectElement>(null);
  const template = useRef<EditorView | null>(null);
  const data = useMemo(() => templateData(input), [input]);
  const { records, columns } = data;
  const index = Math.min(record, Math.max(0, records.length - 1));
  const row = records[index];
  const fields = useMemo(() => templateFields(row, columns), [row, columns]);
  const batch = records.length > 1;
  const list = ready && batch && !source && maximized !== 'input';
  const ranges = ready ? details?.ranges : undefined;
  const range = ranges?.[index];
  const one = range ? output.slice(range.from, range.to) : output;
  const combined = !!range && batch && mode === 'all';
  const preview = combined ? output : one;
  const title = row && columns[0] ? previewCell(row, columns[0]) : '';
  useEffect(() => {
    pick(0);
    display('row');
  }, [input]);
  useEffect(() => {
    if (!ready) return;
    write(false);
    if (returnSeparator.current) {
      returnSeparator.current = false;
      separatorField.current?.focus({ preventScroll: true });
    }
  }, [ready]);
  function choose(n: number) {
    pick(n);
    display('row');
  }
  function jump(side: DocumentRole) {
    if (side === 'input' && list) write(true);
    focusDocument(side);
  }
  function insert(key: string) {
    const view = template.current;
    if (!view || busy) return;
    view.dispatch({ ...view.state.replaceSelection('{{' + key + '}}'), scrollIntoView: true, userEvent: 'input' });
    requestAnimationFrame(() => view.focus());
  }
  function swap() {
    edit({
      input: options.target || '',
      fileName: options.targetFileName || undefined,
      encoding: options.targetEncoding || undefined,
      options: {
        ...options,
        target: input,
        targetFileName: task.fileName ?? '',
        targetEncoding: task.encoding ?? '',
      },
    });
    focusDocument('input');
  }
  const local = (
    <ActionPopover
      label="插入字段"
      className="tp-fields"
      triggerClassName="text-button"
      trigger={
        <>
          <Plus size={14} />
          插入字段
        </>
      }
    >
      {fields.length === 0 && <p>填写数据后可从这里插入字段。</p>}
      {[...new Set([...fields, '@index1', '@index', '@total'])].map((key) => (
        <button type="button" key={key} disabled={busy} onClick={() => insert(key)}>
          {'{{' + key + '}}'}
        </button>
      ))}
    </ActionPopover>
  );
  const switches = (
    <SegmentedControl label="预览范围" value={combined ? 'all' : 'row'} onChange={display} options={modes} />
  );
  const copyAll = (
    <button
      type="button"
      className="text-button rp-end"
      onClick={() => copy(output)}
      disabled={busy || !ready || !output}
    >
      <Copy size={14} />
      合并复制
    </button>
  );
  return (
    <DocumentFrame
      inputLabel="数据"
      second="模板"
      secondFileLabel="选择模板文件"
      secondAccept=".txt,.tpl,.mustache,.conf,.sql,.json,.md,.html,.yaml,.yml"
      outputLabel="预览"
      accept=".csv,.tsv,.json,.txt"
      onShow={(side) => {
        if (side === 'input' && list) write(true);
      }}
      inputExtra={
        <button type="button" disabled={busy} onClick={swap}>
          <ArrowLeftRight size={14} />
          交换数据与模板
        </button>
      }
      settings={
        <>
          {!narrow && (
            <nav aria-label="渲染步骤" className="rp-line tp-steps">
              <button type="button" onClick={() => jump('input')}>
                数据
              </button>
              <button type="button" onClick={() => jump('target')}>
                模板
              </button>
              <button type="button" disabled={!ready} onClick={() => jump('output')}>
                预览
              </button>
            </nav>
          )}
          <span>
            {records.length} 条{records.length ? ' · ' + columns.length + ' 个字段' : ''}
          </span>
        </>
      }
      help={
        <p>
          使用 CSV、TSV 或 JSON 数据。可插入字段或使用 {'{{snake env}}'}、{'{{#if host}}…{{/if}}'}、
          {'{{#each items}}…{{/each}}'}。选择数据行预览该条，合并复制和另存包含全部渲染内容。每次最多 5,000 条。
        </p>
      }
    >
      <DocumentPair className="tp-pair" initialRatio={50} minWidth={750}>
        <div className="tp-inputs" hidden={maximized === 'output'}>
          {list && <TemplateRows data={data} index={index} pick={choose} edit={() => jump('input')} />}
          <DocumentCode
            side="input"
            label="渲染数据"
            title="数据"
            regionName="数据区"
            hidden={list}
            language={/^\s*[\[{]/.test(input) ? 'json' : 'text'}
            placeholder="粘贴 CSV、TSV 或 JSON"
            actions={
              ready &&
              batch && (
                <button type="button" className="text-button" onClick={() => write(false)}>
                  <Table2 size={14} />
                  查看记录
                </button>
              )
            }
          />
          <DocumentCode
            side="target"
            title="模板"
            regionName="模板区"
            label="模板内容"
            language="text"
            hideTools
            preserveLineEndings
            placeholder="例如 {{env}}:{{port}}"
            onReady={(view) => {
              template.current = view;
            }}
            actions={
              <>
                <button
                  className="text-button"
                  type="button"
                  disabled={busy}
                  onClick={() => targetFile.current?.click()}
                >
                  <FileUp size={14} />
                  打开模板
                </button>
                {local}
              </>
            }
            footer={
              <span>
                {columns.length} 个数据字段 · {options.target?.length ?? 0} 个字符
              </span>
            }
          />
        </div>
        {ready ? (
          <DocumentCode
            side="output"
            title="预览"
            regionName="预览区"
            label="渲染预览"
            language="text"
            value={preview}
            hideTools
            actions={
              <>
                {batch && range && switches}
                {range && !combined && (
                  <button type="button" className="text-button" onClick={() => copy(one)} disabled={!one}>
                    <Copy size={14} />
                    复制本条
                  </button>
                )}
                {!range && output && copyAll}
              </>
            }
            heading={
              batch && range && !combined ? (
                <div className="rp-line tp-browse">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="上一条"
                    disabled={index === 0}
                    onClick={() => choose(index - 1)}
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <span aria-live="polite">
                    第 {index + 1} / {records.length} 条
                  </span>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="下一条"
                    disabled={index === records.length - 1}
                    onClick={() => choose(index + 1)}
                  >
                    <ChevronRight size={15} />
                  </button>
                  <strong className="tp-name" title={title}>
                    {title}
                  </strong>
                </div>
              ) : null
            }
            footer={
              batch ? (
                <>
                  <select
                    ref={separatorField}
                    aria-label="合并分隔方式"
                    value={options.separator}
                    disabled={busy}
                    onChange={(e) => {
                      returnSeparator.current = true;
                      option({ separator: e.target.value }, true);
                    }}
                  >
                    {separators.map(([key, text]) => (
                      <option key={key} value={key}>
                        {text}
                      </option>
                    ))}
                  </select>
                  {range && copyAll}
                </>
              ) : (
                <span>{records.length ? '第 1 条' + (title ? ' · ' + title : '') : '无记录'}</span>
              )
            }
          />
        ) : (
          !maximized && (
            <section className="report-card output-card tp-empty" tabIndex={-1}>
              <header className="rp-line">
                <h2>预览</h2>
              </header>
              <p>{task.error ? '请修正数据或模板后再渲染。' : '渲染后可逐条查看或复制全文。'}</p>
            </section>
          )
        )}
      </DocumentPair>
    </DocumentFrame>
  );
}
