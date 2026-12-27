import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, FileUp, Heading, Link2Off, Table2, Braces, Copy } from 'lucide-react';
import { usePages } from '../analysis/ReportControls';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import { lintLocations, orderedLint } from './document-diagnostics';
import { lineIndex } from './source-range';
import './document-diagnostics.css';

const icons = { 标题: Heading, 锚点: Link2Off, 表格: Table2, 代码围栏: Braces };
const pageSize = 40;
export default function LintDocuments() {
  const { task, ready, busy, maximized, focusDocument, inputFile, copy } = useDocuments();
  const { input, output } = task;
  const [order, sort] = useState('asc');
  const [scope, filter] = useState('');
  const [selected, choose] = useState<string>();
  const problems = useMemo(() => (ready ? lintLocations(input, output) : []), [ready, input, output]);
  const lines = useMemo(() => (input ? lineIndex(input).starts.length : 0), [input]);
  const marked = useMemo(() => problems.map((row) => row.line), [problems]);
  const groups = useMemo(() => [...new Set(problems.map((row) => row.group))], [problems]);
  const group = groups.some((key) => key === scope) ? scope : '';
  const matches = useMemo(() => orderedLint(problems, group, order), [problems, group, order]);
  const pages = usePages(matches, pageSize, undefined, '问题');
  const current = pages.visible.find((row) => row.key === selected) ?? pages.visible[0];
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const area = list.current;
    const issue = area?.querySelector<HTMLElement>('article[data-selected=true]');
    if (!area || !issue) return;
    const box = area.getBoundingClientRect(),
      card = issue.getBoundingClientRect();
    if (card.top < box.top || card.height > box.height) area.scrollTop += card.top - box.top;
    else if (card.bottom > box.bottom) area.scrollTop += card.bottom - box.bottom;
  }, [current, order, group, pages.page]);
  function arrange(key: string, by: string) {
    const position = current ? orderedLint(problems, key, by).indexOf(current) : -1;
    choose(position < 0 ? undefined : current?.key);
    pages.change(position < 0 ? 0 : Math.floor(position / pageSize));
    sort(by);
    filter(key);
  }
  function chooseRow(key: string) {
    choose(key);
    const index = matches.findIndex((row) => row.key === key);
    if (index >= 0) pages.change(Math.floor(index / pageSize));
  }
  function locate() {
    focusDocument('input', current?.from);
  }
  const controls = (
    <span className="di-context">
      {task.fileName || 'Markdown'} · {lines} 行
    </span>
  );
  return (
    <DocumentFrame
      outputLabel="文档问题"
      inputLabel="Markdown"
      settings={controls}
      accept=".md,.markdown,.txt,.mdx"
      extra={
        <button type="button" className="text-button" disabled={busy} onClick={() => inputFile.current?.click()}>
          <FileUp size={14} />
          打开文件
        </button>
      }
      help={
        <p>
          按行检查标题层级、重复标题、页内锚点、表格和代码围栏。选择问题后用「定位原文」回到源行。编辑完成后重新检查文档。
        </p>
      }
    >
      <DocumentPair initialRatio={62} single={!ready}>
        <DocumentCode
          side="input"
          title="Markdown"
          label="Markdown 文档"
          placeholder="粘贴 Markdown，或打开本地文档"
          language="markdown"
          hideTools
          extraClass="di-source"
          diagnosticLines={marked}
          preserveLineEndings
          onCursor={(_, __, line) => {
            if (current?.line === line) return;
            const match = matches.find((row) => row.line === line);
            if (match) chooseRow(match.key);
          }}
          highlight={current?.line}
          actions={
            <button type="button" className="text-button" disabled={!input} onClick={() => copy(input)}>
              <Copy size={14} />
              复制原文
            </button>
          }
          footer={
            <span>
              共 {lines} 行 {current ? ' · 正在检查第 ' + current.line + ' 行' : ''}
            </span>
          }
        />
        {ready && !maximized && (
          <section className="output-card di-lint" tabIndex={-1} aria-label="文档问题">
            <header className="rp-line">
              <h2 aria-live="polite">
                {matches.length}
                {group ? ' / ' + problems.length : ''} 个问题
              </h2>
              {problems.length > 1 && (
                <div className="rp-line rp-end">
                  <select aria-label="报告排序" value={order} onChange={(e) => arrange(group, e.target.value)}>
                    <option value="asc">行号升序</option>
                    <option value="desc">行号降序</option>
                    <option value="group">按分类</option>
                    <option value="report">报告顺序</option>
                  </select>
                  <select aria-label="问题分类" value={group} onChange={(e) => arrange(e.target.value, order)}>
                    <option value="">全部分类</option>
                    {groups.map((key) => (
                      <option value={key} key={key}>
                        {key} · {problems.filter((row) => row.group === key).length}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </header>
            {problems.length === 0 && (
              <p className="report-card" role="status">
                当前检查范围内未发现问题。
              </p>
            )}
            <div className="di-problems" ref={list}>
              {pages.visible.map((row) => {
                const Icon = icons[row.group as keyof typeof icons];
                const expanded = row === current;
                return (
                  <article key={row.key} className="report-card" data-selected={expanded}>
                    <button
                      type="button"
                      className="di-title"
                      aria-expanded={expanded}
                      onClick={() => chooseRow(row.key)}
                    >
                      <Icon size={20} aria-hidden="true" />
                      <strong>{row.problem}</strong>
                      <span>
                        第 {row.line} 行 ·{' '}
                        {row.detail.length > 56 ? Array.from(row.detail).slice(0, 56).join('') + '…' : row.detail}
                      </span>
                    </button>
                    {expanded && (
                      <div className="di-advice">
                        {row.example ? (
                          <div className="di-rewrite">
                            <code>{row.raw}</code>
                            <ArrowRight size={14} />
                            <code>{row.example}</code>
                          </div>
                        ) : (
                          <code>{row.raw}</code>
                        )}
                        <div className="rp-line">
                          <span>{row.suggestion}</span>
                          {row.example && (
                            <button type="button" className="text-button rp-end" onClick={() => copy(row.example!)}>
                              复制建议
                            </button>
                          )}
                          <button
                            className={'text-button' + (row.example ? '' : ' rp-end')}
                            type="button"
                            onClick={locate}
                          >
                            定位原文
                            <ArrowRight size={14} />
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
            {pages.pager}
          </section>
        )}
      </DocumentPair>
    </DocumentFrame>
  );
}
