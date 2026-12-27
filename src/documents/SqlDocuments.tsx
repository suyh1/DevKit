import { useState, useEffect, useMemo, useRef, useLayoutEffect } from 'react';
import type { EditorView } from '@codemirror/view';
import { setDiagnostics } from '@codemirror/lint';
import { useDocuments } from './document-context';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { FormatSettings } from './FormatSettings';
import InsertPanel, { dialects } from './InsertPanel';
import { pairedSql, keywordAt, type QueryPair } from './sql-links';
import SegmentedControl from '../SegmentedControl';
import './sql-documents.css';

function showDiagnostic(editor: EditorView, message: string) {
  const position = /第 (\d+) 行第 (\d+) 列/.exec(message);
  if (!position) {
    editor.dispatch(setDiagnostics(editor.state, []));
    return;
  }
  const { doc } = editor.state;
  const target = doc.line(Math.min(doc.lines, Math.max(1, +position[1])));
  const from = Math.min(target.to, target.from + Math.max(0, +position[2] - 1));
  editor.dispatch(setDiagnostics(editor.state, [{ from, to: Math.min(from + 1, doc.length), severity: 'error', message }]));
}
const modes = [
  { value: 'format', label: '格式化' },
  { value: 'insert', label: '批量 INSERT' },
];
const countLines = (s: string) => (s ? s.split(/\r\n?|\n/).length : 0);
export default function SqlDocuments() {
  const { ready, task, edit, option, busy, focusDocument, maximized } = useDocuments();
  const [panel, setPanel] = useState('format');
  const [opened, create] = useState(false);
  const [selected, select] = useState<string>();
  const format = useRef<HTMLDivElement>(null);
  const [editor, bind] = useState<EditorView | null>(null);
  const [result, attach] = useState<EditorView | null>(null);
  const scroll = useRef({ top: 0, left: 0, right: 0, x: 0, y: 0 });
  const insert = panel === 'insert';
  const { input, output, options, error } = task;
  const pairs = useMemo(() => (ready ? pairedSql(input, output, options.dialect) : []), [ready, input, output, options.dialect]);
  const pair = pairs.find((t) => t.input.id === selected);
  useEffect(() => select(undefined), [input]);
  useEffect(() => {
    if (editor) showDiagnostic(editor, error);
  }, [error, editor]);
  const cursor = (side: 'input' | 'output') => (offset: number, _to: number, line: number) => {
    if (!ready) return;
    select(keywordAt(pairs, side, offset, line)?.input.id);
  };
  const points = (side: 'input' | 'output') => {
    const point = pair?.[side];
    return { highlight: point?.line, marks: point ? [{ from: point.start, to: point.end, active: true }] : undefined };
  };
  function switchMode(next: string) {
    if (next === panel) return;
    if (next === 'insert') {
      const wrapper = format.current?.querySelector<HTMLElement>('.rp-scroll');
      const outer = format.current?.closest<HTMLElement>('.task-pane');
      scroll.current = {
        top: wrapper?.scrollTop || outer?.scrollTop || 0,
        left: editor?.scrollDOM.scrollTop || 0,
        right: result?.scrollDOM.scrollTop || 0,
        x: editor?.scrollDOM.scrollLeft || 0,
        y: result?.scrollDOM.scrollLeft || 0,
      };
      create(true);
    }
    setPanel(next);
  }
  const previous = useRef(panel);
  useLayoutEffect(() => {
    const host = format.current;
    if (!host || previous.current === panel) return;
    previous.current = panel;
    const target = insert ? host.nextElementSibling : host;
    target?.querySelector<HTMLElement>('.sql-mode button[aria-pressed=true]')?.focus({ preventScroll: true });
    const shell = host.closest<HTMLElement>('.task-pane');
    if (insert) {
      shell?.scrollTo(0, 0);
      return;
    }
    const job = requestAnimationFrame(() => {
      const { top, left, right, x, y } = scroll.current;
      shell?.scrollTo(0, top);
      host.querySelector('.rp-scroll')?.scrollTo(0, top);
      editor?.scrollDOM.scrollTo(x, left);
      result?.scrollDOM.scrollTo(y, right);
    });
    return () => cancelAnimationFrame(job);
  }, [panel, editor, result, insert]);
  const modesControl = (
    <SegmentedControl label="SQL 操作" value={panel} options={modes} onChange={switchMode} className="sql-mode" />
  );
  function jump(side: 'input' | 'output') {
    focusDocument(side, pair?.[side].start);
    return true;
  }
  const footer = (text: string, point?: QueryPair['input']) => (
    <>
      <span>{countLines(text)} 行</span>
      {point && (
        <span className="rp-end">
          第 {point.statement} 条 · 第 {point.line} 行 · {point.word}
        </span>
      )}
    </>
  );
  return (
    <>
      <div hidden={insert} className="sql-format" ref={format}>
        <DocumentFrame
          settings={
            <>
              {modesControl}
              <label>
                数据库
                <select
                  aria-label="数据库"
                  disabled={busy}
                  value={options.dialect}
                  onChange={(e) => option({ dialect: e.target.value })}
                >
                  {dialects.map(([id, label]) => (
                    <option value={id} key={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <FormatSettings />
              <span className="rp-scope">
                {({ upper: '大写', lower: '小写', preserve: '保留原样' } as Record<string, string>)[options.keywordCase]}
              </span>
            </>
          }
          inputLabel="原文"
          outputLabel="整理结果"
          onShow={(side) => side !== 'target' && jump(side)}
          help={
            <>
              <p>仅整理 SQL 文本。数据库方言适用于当前查询。最多 200,000 字符。</p>
              <p>Ctrl / ⌘ + Alt + G 跳转到行，Ctrl / ⌘ + Shift + M 打开诊断。Ctrl + 空格显示可用补全。</p>
            </>
          }
          allowLayout
          accept=".sql,.txt"
        >
          <DocumentPair className="query-pair" minWidth={700}>
            <DocumentCode
              side="input"
              title="SQL 原文"
              label="SQL 原文"
              language="sql"
              onReady={bind}
              onCursor={cursor('input')}
              {...points('input')}
              footer={footer(input, pair?.input)}
            />
            <DocumentCode
              side="output"
              title="格式化结果"
              label="SQL 整理结果"
              language="sql"
              value={ready ? output : ''}
              onReady={attach}
              onCursor={cursor('output')}
              {...points('output')}
              copyLabel="复制 SQL"
              placeholder="整理后在此核对 SQL"
              footer={footer(ready ? output : '', pair?.output)}
              actions={
                ready && (
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy || output.length > 200_000 || output === input}
                    onClick={() => {
                      edit({ input: output }, true);
                      if (!maximized) focusDocument('input', pair?.output.start);
                    }}
                  >
                    应用到原文
                  </button>
                )
              }
            />
          </DocumentPair>
        </DocumentFrame>
      </div>
      {opened && <InsertPanel hidden={!insert} mode={modesControl} dialect={options.dialect} />}
    </>
  );
}
