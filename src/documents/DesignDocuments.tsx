import { useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, Copy } from 'lucide-react';
import type { EditorView } from '@codemirror/view';
import ResultPager from '../ResultPager';
import { formatJson } from '../json-format';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { useDocuments } from './document-context';
import { markPoint } from './type-links';
import { dimensionPreview, tokenLinks } from './design-token-links';
import './design-tokens.css';

function Swatch({ value }: { value: string }) {
  const size = dimensionPreview(value);
  if (size) return <span aria-label={'尺寸示例 ' + value} className="design-scale" style={{ width: size }} />;
  if (
    value.length <= 140 &&
    !/[;{}]|var\s*\(|url\s*\(/i.test(value) &&
    typeof CSS !== 'undefined' &&
    CSS.supports('color', value)
  )
    return <span className="design-color" aria-label={'色样 ' + value} style={{ backgroundColor: value }} />;
  return null;
}

export default function DesignDocuments() {
  const { task, ready, busy, onNotice, focusDocument, copy, edit, option, maximized } = useDocuments();
  const json = task.options.format === 'json';
  const [selected, pick] = useState('');
  const source = useRef<EditorView | null>(null);
  const target = useRef<EditorView | null>(null);
  const items = ready ? task.details?.tokens : undefined;
  const links = useMemo(
    () => (items ? tokenLinks(task.input, task.output, items, json) : undefined),
    [items, task.input, task.output, json],
  );
  const index = Math.max(0, items?.findIndex((t) => t.name === selected) ?? 0);
  const item = items?.[index];
  const page = Math.floor(index / 30);
  const name = item?.name ?? '';
  const path = item?.path.join(' › ');
  const left = links?.left.get(name),
    right = links?.right.get(name);
  // Only a different token should reveal its counterpart. Focusing one
  // editor must not scroll the other one back into the stacked viewport.
  const sourceMarks = useMemo(() => markPoint(left), [left]);
  const targetMarks = useMemo(() => markPoint(right), [right]);
  function pretty() {
    try {
      const input = formatJson(task.input, { indent: '2' });
      if (input.length > 2_000_000) throw Error('排版后超过 2,000,000 字符。');
      if (task.input !== input) edit({ input }, ready);
    } catch (e) {
      onNotice((e as Error).message, 'error');
    }
  }
  function point(side: 'input' | 'output', from: number, line: number) {
    const left = side === 'input';
    if (!(left ? source : target).current?.hasFocus) return;
    const name = (left ? links?.from : links?.to)?.at(from, line)?.target;
    if (name) pick(name);
  }
  function locate(name: string, side: 'input' | 'output') {
    const pos = (side === 'input' ? links?.left : links?.right)?.get(name);
    pick(name);
    if (pos) focusDocument(side, pos.start);
  }
  return (
    <DocumentFrame
      inputLabel="源令牌"
      outputLabel={ready ? '目标代码' : '转换令牌'}
      allowLayout
      settings={
        <>
          <button type="button" className="text-button" disabled={busy || !task.input} onClick={pretty}>
            排版 JSON
          </button>
          {!!items && (
            <span className="design-summary" role="status">
              <Check size={14} />
              已检查 {items.length.toLocaleString()} 项
            </span>
          )}
        </>
      }
    >
      <DocumentPair minWidth={900}>
        <DocumentCode
          side="input"
          title="设计令牌"
          language="json"
          preserveLineEndings
          placeholder="输入 JSON 令牌，支持嵌套组和 $value"
          highlight={left?.line}
          marks={sourceMarks}
          onReady={(view) => {
            source.current = view;
          }}
          onCursor={(from, _, line) => point('input', from, line)}
          footer={
            item && links ? (
              <>
                <Swatch value={links.resolve(item.value)} />
                <code>{path}</code>
                <span>{item.value}</span>
              </>
            ) : undefined
          }
        />
        <DocumentCode
          side="output"
          title="目标代码"
          language={json ? 'json' : 'css'}
          value={ready ? task.output : ''}
          placeholder="转换后逐项核对变量名与实际值"
          copyLabel={json ? '复制扁平 JSON' : '复制全部 CSS'}
          onReady={(view) => {
            target.current = view;
          }}
          onCursor={(from, _, line) => point('output', from, line)}
          highlight={right?.line}
          marks={targetMarks}
          actions={
            <select
              aria-label="目标格式"
              value={json ? 'json' : 'css'}
              disabled={busy}
              onChange={(e) => option({ format: e.target.value }, ready)}
            >
              <option value="css">CSS 变量</option>
              <option value="json">扁平 JSON</option>
            </select>
          }
          footer={
            item && links ? (
              <>
                <Swatch value={links.resolve(item.value)} />
                <code>{name}</code>
                {left && (
                  <button type="button" className="text-button rp-end" onClick={() => locate(name, 'input')}>
                    定位源令牌
                  </button>
                )}
              </>
            ) : undefined
          }
        />
      </DocumentPair>
      {items && links && !maximized && (
        <section className="design-checks" aria-label="令牌路径与目标变量">
          <header className="rp-line">
            <h2>路径检查 · {items.length.toLocaleString()} 项</h2>
            <div className="rp-end">
              <ResultPager
                page={page}
                pages={Math.ceil(items.length / 30)}
                onPage={(p) => pick(items[p * 30].name)}
                label="令牌检查分页"
                jumpLabel="令牌检查页码"
              />
            </div>
          </header>
          {!items.length && <span>没有可转换的令牌。以 $ 开头的元数据不会单独输出。</span>}
          <div className="design-pairs" key={page}>
            {items.slice(page * 30, page * 30 + 30).map((token) => {
              const path = token.path.join('.');
              return (
                <article
                  className="report-card design-pair"
                  key={token.name}
                  data-selected={token.name === name}
                >
                  <button
                    type="button"
                    className="design-link"
                    aria-pressed={token.name === name}
                    aria-label={'检查 ' + path}
                    onClick={() => pick(token.name)}
                  >
                    <b>
                      {token.path.map((part, i) => (
                        <span key={i}>
                          {i > 0 && (
                            <>
                              <wbr />.
                            </>
                          )}
                          {part}
                        </span>
                      ))}
                    </b>
                    <ArrowRight size={15} />
                    <code>{token.name}</code>
                  </button>
                  <div className="rp-line design-example">
                    <Swatch value={links.resolve(token.value)} />
                    <code>{token.value}</code>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={'复制值 ' + path}
                      onClick={() => void copy(token.value)}
                    >
                      <Copy size={14} />
                    </button>
                    <span className="rp-end design-summary">
                      <Check size={13} />
                      命名通过
                    </span>
                  </div>
                  {token.name === name && (
                    <div className="rp-line design-where">
                      {left && (
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => locate(token.name, 'input')}
                        >
                          源文件第 {left.line} 行
                        </button>
                      )}
                      {right && (
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => locate(token.name, 'output')}
                        >
                          目标第 {right.line} 行
                        </button>
                      )}
                      {token.references.length > 0 && (
                        <details>
                          <summary>引用 {token.references.length} 项</summary>
                          {Array.from(new Set(token.references)).map((ref) => (
                            <button type="button" className="text-button" key={ref} onClick={() => pick(ref)}>
                              {ref}
                            </button>
                          ))}
                        </details>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}
      {ready && !items && !maximized && <p>再次转换可检查每条源路径。</p>}
    </DocumentFrame>
  );
}
