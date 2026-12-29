import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Copy, PencilLine } from 'lucide-react';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import { controlLocations } from './document-diagnostics';
import { lineIndex } from './source-range';
import ResultPager from '../ResultPager';
import './document-diagnostics.css';

const batch = 50;

export default function InvisibleDocuments() {
  const { task, busy, ready, option, copy, maximized, focusDocument } = useDocuments();
  const { input, options, output } = task;
  const [chosen, choose] = useState<number>();
  const items = useMemo(() => (ready ? controlLocations(input, output) : []), [input, output, ready]);
  const lineCount = useMemo(() => (input ? lineIndex(input).starts.length : 0), [input]);
  const enabled = options.lineBreaks !== 'off';
  const many = items.length > 1;
  const picked = chosen == null ? undefined : items.find((item) => item.offset === chosen);
  const current = picked ?? items.find((item) => item.code === 'U+200B') ?? items[0];
  const index = current?.index ?? 0,
    page = Math.floor(index / batch);
  const shown = useMemo(() => items.slice(page * batch, (page + 1) * batch), [items, page]);
  const annotations = useMemo(
    () =>
      shown.map((item) => ({
        from: item.from,
        to: item.to,
        label: item.label,
        description: item.name + ' · ' + item.code,
        active: item === current,
      })),
    [shown, current],
  );
  const tags = useRef<HTMLDivElement>(null);
  const editor = useRef<import('@codemirror/view').EditorView | null>(null);
  function selectCharacter() {
    if (!current || !editor.current) return;
    const view = editor.current;
    view.dispatch({ selection: { anchor: current.from, head: current.to }, scrollIntoView: true });
    view.focus();
  }
  function step(delta: number) {
    if (!many) return;
    const target = items[(index + delta + items.length) % items.length];
    choose(target.offset);
    requestAnimationFrame(() =>
      tags.current?.querySelector('button[aria-current]')?.scrollIntoView({ block: 'nearest' }),
    );
  }
  useEffect(() => {
    choose(undefined);
  }, [input]);
  function edit() {
    focusDocument('input', current?.from);
  }
  return (
    <DocumentFrame
      outputLabel="字符位置"
      inputLabel="原文"
      settings={
        <>
          <label className="rp-line">
            <input
              type="checkbox"
              checked={enabled}
              disabled={busy}
              onChange={(e) => {
                choose(current?.offset);
                option({ lineBreaks: e.target.checked ? 'on' : 'off' }, ready);
              }}
            />
            显示换行符
          </label>
          {many && (
            <div className="rp-line" role="group" aria-label="逐个定位">
              <button type="button" className="text-button" onClick={() => step(-1)}>
                <ArrowLeft size={14} />
                上一个
              </button>
              <button type="button" className="text-button" onClick={() => step(1)}>
                下一个
                <ArrowRight size={14} />
              </button>
            </div>
          )}
        </>
      }
      help={
        <p>
          显示换行符会把 CR、LF 和 CRLF 纳入检查。输入菜单中的自动换行只改变排版。行列从 1 开始，列按码点计数，UTF-16
          偏移从 0 开始。标记只用于定位，复制原文保留实际字符。
        </p>
      }
    >
      <DocumentPair initialRatio={70} single={!ready}>
        <DocumentCode
          side="input"
          label="待检查文本"
          placeholder="粘贴文本，检查零宽字符、方向标记或换行符"
          title="待检查文本"
          language="text"
          annotations={annotations}
          onReady={view => { editor.current = view; }}
          extraClass="di-source"
          preserveLineEndings
          onCursor={(from) => {
            const hit = items.find((item) => item.from === from);
            if (hit) choose(hit.offset);
          }}
          actions={
            <button type="button" className="text-button" onClick={() => copy(input)} disabled={!input}>
              <Copy size={14} />
              复制原文
            </button>
          }
          footer={
            <>
              <span>
                {lineCount} 行{current ? ' · 第 ' + current.line + ' 行 第 ' + current.column + ' 列' : ''}
              </span>
              <button type="button" className="text-button" onClick={edit} disabled={busy}>
                <PencilLine size={14} />
                编辑原文
              </button>
            </>
          }
        />
        {ready && !maximized && (
          <section className="report-card output-card di-control" tabIndex={-1}>
            {current ? (
              <>
                <header className="rp-line">
                  <h2>{current.name}</h2>
                  <span>
                    {index + 1} / {items.length}
                  </span>
                  <button className="text-button" type="button" onClick={selectCharacter}>选中原文字符</button>
                  <button className="text-button rp-end" type="button" onClick={() => copy(current.code)}>
                    <Copy size={14} />
                    复制码点
                  </button>
                </header>
                <div aria-live="polite">
                  <code>{current.code}</code>
                  <span>复制原文会保留该字符</span>
                  <span>
                    UTF-16 偏移 {current.offset} · 第 {current.line} 行 第 {current.column} 列
                  </span>
                </div>
              </>
            ) : (
              <p role="status">未发现{enabled ? '' : '换行符以外的'}不可见字符。</p>
            )}
          </section>
        )}
      </DocumentPair>
      {many && !maximized && (
        <section className="report-card di-nav">
          <h2>出现顺序</h2>
          <div
            ref={tags}
            className="di-tags"
            onKeyDown={(e) => {
              const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
              if (!delta) return;
              e.preventDefault();
              step(delta);
              requestAnimationFrame(() =>
                tags.current?.querySelector<HTMLButtonElement>('button[aria-current]')?.focus(),
              );
            }}
          >
            {shown.map((item) => (
              <button
                key={item.offset}
                type="button"
                aria-current={item === current || undefined}
                onClick={() => choose(item.offset)}
                title={item.context}
                aria-label={
                  '第 ' +
                  item.line +
                  ' 行 第 ' +
                  item.column +
                  ' 列，' +
                  item.name +
                  '，' +
                  item.code +
                  '，UTF-16 偏移 ' +
                  item.offset
                }
              >
                <span>
                  第 {item.line} 行 {item.column} 列
                </span>
                <strong>{item.label}</strong>
                <code>{item.code}</code>
                <span>偏移 {item.offset}</span>
              </button>
            ))}
          </div>
          {items.length > batch && (
            <ResultPager
              page={page}
              pages={Math.ceil(items.length / batch)}
              label="位置分页"
              jumpLabel="位置页码"
              onPage={(n) => choose(items[n * batch].offset)}
            />
          )}
        </section>
      )}
    </DocumentFrame>
  );
}
