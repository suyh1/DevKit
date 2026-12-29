import { inputLabel } from '../task-input';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeftRight, ArrowUp, FileUp, Pencil } from 'lucide-react';
import type { EditorView } from '@codemirror/view';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { useDocuments } from './document-context';
import SegmentedControl from '../SegmentedControl';
import ResultPager from '../ResultPager';
import ResultSelection from '../ResultSelection';
import MergeDialog from './MergeDialog';
import { documentLines, fieldComparison, textComparison, type CompareRow } from './diff-lines';
import './diff.css';

type Side = 'input' | 'target';
const sideLabel = { input: '原始文本', target: '修改后文本' };
const sides = ['input', 'target'] as const;
const action = { moved: '移动', added: '新增', removed: '删除', changed: '修改' };
const perPage = 120;

function FileButton({ side }: { side: Side }) {
  const { inputFile, targetFile, busy } = useDocuments();
  return (
    <button
      type="button"
      className="text-button"
      aria-label={'导入' + sideLabel[side]}
      disabled={busy}
      onClick={() => (side === 'input' ? inputFile : targetFile).current?.click()}
    >
      <FileUp size={14} />
      导入
    </button>
  );
}
function sources(row: CompareRow) {
  return row.left === row.right ? String(row.left) : (row.left ?? '—') + ' → ' + (row.right ?? '—');
}
function Value({ text }: { text: string }) {
  const parts = /^(\s*[\w.-]+:\s*)(.+)$/.exec(text);
  if (!parts) return <>{text}</>;
  return (
    <>
      <span className="dc-key">{parts[1]}</span>
      <span className={/^(false|true|null)$/.test(parts[2]) ? 'dc-bool' : undefined}>{parts[2]}</span>
    </>
  );
}

export default function DiffDocuments() {
  const {
    task,
    busy,
    ready,
    load,
    options: controls,
    edit,
    copy,
    download,
    focusDocument,
    inputLanguage,
    maximized,
  } = useDocuments();
  const { input, output, options, details } = task;
  const json = options.mode === 'json';
  const target = options.target ?? '';
  const [writing, write] = useState(false);
  const [raw, showRaw] = useState(false);
  const [merge, open] = useState(false);
  const [index, point] = useState(0);
  const [page, go] = useState(0);
  const view = useRef<Partial<Record<Side, EditorView | null>>>({});
  const result = useRef<HTMLElement>(null);
  const left = useMemo(() => documentLines(input), [input]);
  const right = useMemo(() => documentLines(target), [target]);
  const model = useMemo(
    () =>
      !ready
        ? undefined
        : json
          ? fieldComparison(input, target, output, details?.diff)
          : textComparison(left.length, right.length, output),
    [input, target, output, ready, json, details, left, right],
  );
  const { rows = [], blocks = [], ignored = 0 } = model ?? {};
  const current = rows[blocks[index]];
  const reading = ready && !writing;
  useEffect(() => {
    if (ready) {
      write(false);
      showRaw(false);
      point(0);
      go(0);
    }
  }, [ready, output]);
  function swap() {
    edit(
      {
        input: target,
        fileName: options.targetFileName || undefined,
        encoding: options.targetEncoding || undefined,
        options: {
          ...options,
          target: input,
          targetFileName: task.fileName ?? '',
          targetEncoding: task.encoding ?? '',
        },
      },
      reading,
    );
  }
  function navigate(next: number) {
    if (!blocks.length) return;
    next = (next + blocks.length) % blocks.length;
    point(next);
    go(Math.floor(blocks[next] / perPage));
    write(false);
    showRaw(false);
    requestAnimationFrame(() =>
      result.current
        ?.querySelector<HTMLElement>('[data-row="' + blocks[next] + '"]')
        ?.scrollIntoView({ block: 'nearest' }),
    );
  }
  function source(side: Side, row = current) {
    write(true);
    showRaw(false);
    if (row?.block != null) point(row.block);
    const line = side === 'input' ? row?.left : row?.right;
    const editor = view.current[side];
    const pos = line && editor && line <= editor.state.doc.lines ? editor.state.doc.line(line) : undefined;
    // Preserve an existing selection on this line on a round trip to the same change.
    const keep = editor && pos && editor.state.doc.lineAt(editor.state.selection.main.head).number === pos.number;
    focusDocument(side, keep ? undefined : pos?.from);
  }
  function back() {
    write(false);
    showRaw(false);
    requestAnimationFrame(() => {
      result.current?.focus({ preventScroll: true });
      (result.current?.querySelector<HTMLElement>('[data-current]') ?? result.current)?.scrollIntoView({
        block: 'nearest',
      });
    });
  }
  function caption(side: Side) {
    const right = side === 'target';
    const name = inputLabel(task, right);
    const encoding = right ? options.targetEncoding : task.encoding;
    return (
      <header className="rp-line" key={side} data-side={side}>
        <h2>{sideLabel[side]}</h2>
        {name && (
          <span title={name}>
            {name} · {encoding || '文本'}
          </span>
        )}
        <div className="rp-line rp-end">
          <FileButton side={side} />
          <button className="text-button" aria-label={'编辑' + sideLabel[side]} onClick={() => source(side)}>
            <Pencil size={13} />
            编辑
          </button>
        </div>
      </header>
    );
  }
  function cell(row: CompareRow, side: Side) {
    const other = side === 'target',
      line = other ? row.right : row.left;
    const field = row.field;
    const text = field
      ? ((other ? field.after : field.before) ??
        (field.kind === 'moved' ? (other ? field.path : field.from) : undefined))
      : line
        ? (other ? right : left)[line - 1]
        : undefined;
    const changed = row.block != null && text != null;
    const file = other ? target : input;
    const last = changed && !field && line === (other ? right : left).length;
    return (
      <div
        key={side}
        className="dc-cell"
        data-side={side}
        data-missing={text == null || undefined}
        data-edit={changed || undefined}
      >
        <span className="dc-num">
          {line && (
            <button
              className="text-button"
              tabIndex={changed && row.block === index ? 0 : -1}
              aria-label={'编辑' + sideLabel[side] + '第 ' + line + ' 行'}
              onClick={() => source(side, row)}
            >
              {line}
            </button>
          )}
        </span>
        <b>{changed ? (other ? '+' : '−') : ''}</b>
        <code>
          <Value text={text ?? ''} />
          {last && !file.endsWith('\n') && <small>末尾无换行</small>}
        </code>
      </div>
    );
  }
  const labels = blocks.map((row) => sources(rows[row]));
  const selection = labels.length <= 6 ? labels.join('、') : labels[index];
  return (
    <DocumentFrame
      inputLabel="原始文本"
      second="修改后文本"
      secondFileLabel="选择修改后文本文件"
      secondAccept=""
      outputLabel={ready ? '差异对照' : json ? '对比结构' : '对比文本'}
      onShow={(side) => {
        if (side === 'output') back();
        else source(side);
        return true;
      }}
      commands={
        <button type="button" className="text-button" onClick={swap} disabled={busy}>
          <ArrowLeftRight size={14} />
          交换文本
        </button>
      }
      settings={
        <>
          <SegmentedControl
            label="比较操作"
            value={merge ? 'merge' : 'compare'}
            options={[
              { value: 'compare', label: '双向比较' },
              { value: 'merge', label: '三方合并' },
            ]}
            onChange={(v) => open(v === 'merge')}
          />
          {controls}
        </>
      }
      help={
        <p>
          每侧文本最多 500,000 字符。按 Alt + ↑ 或 ↓ 跳转变化块，点行号可编辑对应版本。JSON
          可按数组中的标识字段对齐，数字按原文比较。
        </p>
      }
    >
      {ready && !maximized && (
        <nav
          className="rp-line dc-nav"
          aria-label="差异导航"
          onKeyDown={(e) => {
            if (e.altKey && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
              e.preventDefault();
              navigate(index + (e.key === 'ArrowDown' ? 1 : -1));
            }
          }}
        >
          <strong>
            {blocks.length ? blocks.length + (json ? ' 项结构差异' : ' 处变化') : json ? '结构一致' : '文本一致'}
          </strong>
          {!!ignored && <span>已忽略 {ignored} 项</span>}
          {blocks.length > 0 && (
            <span aria-live="polite">
              第 {selection} 行 · {index + 1} / {blocks.length}
            </span>
          )}
          <div className="rp-line rp-end">
            {!reading || raw ? (
              <button className="text-button" onClick={back}>
                返回差异对照
              </button>
            ) : (
              <button className="text-button" onClick={() => showRaw(true)}>
                {json ? '查看 JSON' : '查看补丁'}
              </button>
            )}
            <button className="secondary-button" disabled={blocks.length <= 1} onClick={() => navigate(index - 1)}>
              <ArrowUp size={14} />
              上一处
            </button>
            <button className="secondary-button" disabled={blocks.length <= 1} onClick={() => navigate(index + 1)}>
              <ArrowDown size={14} />
              下一处
            </button>
            <button className="secondary-button" onClick={() => void download()}>
              {json ? '导出差异' : '导出补丁'}
            </button>
          </div>
        </nav>
      )}
      <div hidden={reading}>
        <DocumentPair>
          {sides.map((side) => (
            <DocumentCode
              key={side}
              side={side}
              title={sideLabel[side]}
              label={sideLabel[side]}
              regionName={sideLabel[side] + '区'}
              language={inputLanguage}
              hidden={reading}
              onReady={(editor) => {
                view.current[side] = editor;
              }}
              highlight={side === 'input' ? current?.left : current?.right}
              hideTools
              actions={
                <>
                  {side === 'target' && target && (
                    <button
                      className="text-button"
                      aria-label="清空修改后文本"
                      disabled={busy}
                      onClick={() =>
                        edit({ options: { ...options, target: '', targetFileName: '', targetEncoding: '' } })
                      }
                    >
                      清空
                    </button>
                  )}
                  <FileButton side={side} />
                </>
              }
            />
          ))}
        </DocumentPair>
      </div>
      {reading && raw && (
        <DocumentCode side="output" title={json ? '字段差异 JSON' : '补丁源码'} language={json ? 'json' : 'diff'} />
      )}
      {reading && !raw && (
        <section
          ref={result}
          tabIndex={-1}
          className="output-card dc-view"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const right = (e.target as HTMLElement).closest('[data-side]')?.getAttribute('data-side') === 'target';
            const files = e.dataTransfer.files;
            if (files.length) void load(files, right);
          }}
          aria-label="差异对照"
          onKeyDown={(e) => {
            if (e.altKey && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
              e.preventDefault();
              navigate(index + (e.key === 'ArrowDown' ? 1 : -1));
            }
          }}
        >
          <ResultPager
            pages={Math.ceil(rows.length / perPage)}
            page={page}
            onPage={(n) => {
              go(n);
              const first = rows.slice(n * perPage, (n + 1) * perPage).find((r) => r.block != null);
              if (first?.block != null) point(first.block);
            }}
            jumpLabel="差异页"
          />
          <div className="dc-pair dc-head">{sides.map(caption)}</div>
          <ResultSelection className="dc-lines" onCopy={copy}>
            {rows.slice(page * perPage, (page + 1) * perPage).map((row, i) => {
              const serial = page * perPage + i;
              if (row.omitted)
                return (
                  <div key={serial} className="dc-gap">
                    <button type="button" className="text-button" onClick={() => source('input', row)}>
                      省略 {row.omitted} 行相同内容 · 查看原文
                    </button>
                  </div>
                );
              return (
                <div
                  className="dc-pair dc-row"
                  key={serial}
                  data-row={serial}
                  data-same={
                    (row.block == null && row.left && row.right && left[row.left - 1] === right[row.right - 1]) ||
                    undefined
                  }
                  data-current={index === row.block || undefined}
                >
                  {row.field && (
                    <div className="dc-field">
                      <strong>{action[row.field.kind]}</strong>
                      <button className="text-button" title="复制字段路径" onClick={() => void copy(row.field!.path)}>
                        {row.field.path}
                      </button>
                    </div>
                  )}
                  {sides.map((side) => cell(row, side))}
                </div>
              );
            })}
            {!rows.length && <p className="dc-gap">{json ? '没有字段变化' : '两份文本均为空'}</p>}
          </ResultSelection>
          <div className="dc-pair dc-end">
            {sides.map((side) => (
              <footer key={side} data-side={side}>
                {side === 'input' ? left.length : right.length} 行{json ? ' · JSON' : ''}
              </footer>
            ))}
          </div>
        </section>
      )}
      <MergeDialog active={merge} close={() => open(false)} />
    </DocumentFrame>
  );
}
