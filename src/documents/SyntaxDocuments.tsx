import { useState, useEffect, useMemo, useRef } from 'react';
import { Copy, ArrowRight } from 'lucide-react';
import { TextInput } from '../TextControl';
import { usePages } from '../analysis/ReportControls';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { useDocuments } from './document-context';
import { lineIndex } from './source-range';
import './syntax.css';

const patterns = [
  'console.log($value)',
  'fetch($url)',
  '$object.$property',
  'const $name = $value;',
  '$left === $right',
  '$item && $item.name',
];
const expressions: Record<string, string> = {
  MemberExpression: '成员访问',
  OptionalMemberExpression: '可选成员访问',
  Identifier: '标识符',
  CallExpression: '函数调用',
  NumericLiteral: '数字字面量',
  StringLiteral: '字符串字面量',
  BooleanLiteral: '布尔字面量',
  ObjectExpression: '对象表达式',
  ArrayExpression: '数组表达式',
  ArrowFunctionExpression: '箭头函数',
  BinaryExpression: '二元表达式',
  LogicalExpression: '逻辑表达式',
  ThisExpression: 'this 表达式',
  TemplateLiteral: '模板字符串',
  NewExpression: '实例化表达式',
  VariableDeclaration: '变量声明',
};
export default function SyntaxDocuments() {
  const { ready, task, option, busy, copy, focusDocument, maximized, download } = useDocuments();
  const { input, options } = task;
  const matches = ready ? (task.details?.syntax ?? []) : [];
  const many = matches.length > 1;
  const pattern = options.pattern;
  const [index, choose] = useState(0);
  const [query, search] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLTableRowElement>(null);
  const code = useMemo(() => input.replace(/\r\n?/g, '\n'), [input]);
  const positions = useMemo(() => lineIndex(code).starts, [code]);
  const filtered = useMemo(
    () =>
      matches
        .map((item, i) => ({ item, i }))
        .filter(({ item }) => !query || input.slice(item.start, item.end).toLowerCase().includes(query.toLowerCase())),
    [matches, query, input],
  );
  const pages = usePages(filtered, 40, pattern + '#' + query, '匹配结果');
  const selected = pages.visible.find((x) => x.i === index) ?? pages.visible[0];
  useEffect(() => {
    choose(0);
    search('');
  }, [input, pattern]);
  useEffect(() => {
    if (!box.current || !current.current) return;
    const row = current.current,
      host = box.current;
    if (row.offsetTop < host.scrollTop + 36 || row.offsetTop + row.clientHeight > host.scrollTop + host.clientHeight)
      host.scrollTop = Math.max(0, row.offsetTop - host.clientHeight / 3);
  }, [index, pages.page]);
  const marks = useMemo(
    () =>
      pages.visible.map(({ item, i }) => {
        const from = positions[item.line - 1] + item.column - 1;
        const to = from + input.slice(item.start, item.end).replace(/\r\n?/g, '\n').length;
        return { from, to, active: i === selected?.i };
      }),
    [input, positions, selected, filtered, pages.start],
  );
  function jump(i: number) {
    const item = matches[i];
    if (item) {
      choose(i);
      focusDocument('input', positions[item.line - 1] + item.column - 1);
    }
  }
  function returnToMatch() {
    current.current?.querySelector('button')?.focus();
  }
  return (
    <DocumentFrame
      accept=".js,.jsx,.mjs,.cjs,.ts,.tsx,.mts,.cts,.txt"
      inputLabel="源代码"
      outputLabel="匹配结果"
      onShow={(side) => {
        if (side === 'output' && selected) {
          returnToMatch();
          return true;
        }
      }}
      settings={
        <>
          <label className="syntax-pattern">
            模板
            <TextInput
              aria-label="JS 或 TS 语法模板"
              value={pattern}
              disabled={busy}
              onChange={(e) => option({ pattern: e.target.value })}
              placeholder="console.log($value)"
            />
          </label>
          <select
            className="syntax-presets"
            aria-label="常用模板"
            value=""
            disabled={busy}
            onChange={(e) => option({ pattern: e.target.value })}
          >
            <option value="" disabled>
              常用模板
            </option>
            {patterns.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </>
      }
      help={
        <p>输入一个 JS 或 TS 表达式或语句。以 $ 开头的占位符匹配语法节点，重复占位符要求结构相同。检索仅解析源码。</p>
      }
    >
      <DocumentPair initialRatio={49} single={!many}>
        <DocumentCode
          side="input"
          title="源代码"
          language="typescript"
          placeholder="粘贴 JS 或 TS 代码"
          highlight={selected?.item.line}
          marks={marks}
          onCursor={(from) => {
            const hit = marks.findIndex((range) => from >= range.from && from < range.to);
            if (hit >= 0) choose(pages.visible[hit].i);
          }}
          footer={
            ready ? (
              <>
                <span>
                  {positions.length} 行 · {matches.length} 处匹配
                </span>
                {selected && (
                  <button type="button" className="text-button rp-end" onClick={returnToMatch}>
                    返回第 {selected.i + 1} 处匹配
                  </button>
                )}
              </>
            ) : undefined
          }
        />
        {ready && !maximized && (
          <section className="report-card output-card syntax-matches" tabIndex={-1}>
            <header className="rp-line">
              <h2>
                {many
                  ? '语法匹配 · ' + matches.length + ' 处'
                  : selected
                    ? '第 ' + selected.item.line + ' 行 · 第 ' + selected.item.column + ' 列'
                    : '没有匹配的语法节点'}
              </h2>
              {matches.length > 8 && (
                <TextInput
                  type="search"
                  aria-label="搜索匹配代码"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                  placeholder="搜索匹配代码"
                />
              )}
              <button type="button" className="text-button rp-end" onClick={download}>
                导出 CSV
              </button>
            </header>
            {matches.length > 0 && (
              <div className="rp-table syntax-table" ref={box}>
                <table aria-label="匹配位置与捕获变量">
                  <thead className={many ? '' : 'sr-only'}>
                    <tr>
                      <th>行 · 列</th>
                      <th>捕获与绑定值</th>
                      <th>表达式类型</th>
                      <th>复制</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pages.visible.map(({ item, i }) => {
                      const entries = item.bindings.length ? item.bindings : [{ ...item, name: '' }];
                      return entries.map((binding, j) => {
                        const value = input.slice(binding.start, binding.end);
                        return (
                          <tr
                            key={i + '-' + j}
                            data-selected={selected?.i === i}
                            ref={selected?.i === i && !j ? current : undefined}
                          >
                            {j === 0 && (
                              <td rowSpan={entries.length}>
                                <button
                                  type="button"
                                  aria-label={'定位第 ' + item.line + ' 行第 ' + item.column + ' 列'}
                                  className="text-button"
                                  onClick={() => jump(i)}
                                >
                                  {item.line} · {item.column}
                                </button>
                              </td>
                            )}
                            <td>
                              <button
                                type="button"
                                aria-label={'选择第 ' + (i + 1) + ' 处' + (binding.name ? ' ' + binding.name : '')}
                                className="binding"
                                aria-pressed={i === selected?.i}
                                onClick={() => choose(i)}
                              >
                                {binding.name && (
                                  <>
                                    <code>{binding.name}</code>
                                    <ArrowRight size={14} />
                                  </>
                                )}
                                <code>{value}</code>
                              </button>
                            </td>
                            <td>
                              <span title={binding.type}>{expressions[binding.type] ?? binding.type}</span>
                            </td>
                            <td>
                              <button
                                className="text-button"
                                type="button"
                                aria-label={
                                  '复制第 ' + (i + 1) + ' 处' + (binding.name ? ' ' + binding.name + ' 的值' : '代码')
                                }
                                onClick={() => {
                                  choose(i);
                                  copy(value);
                                }}
                              >
                                <Copy size={14} />
                                复制值
                              </button>
                            </td>
                          </tr>
                        );
                      });
                    })}
                  </tbody>
                </table>
                {!selected && <p>没有符合搜索条件的代码。</p>}
              </div>
            )}
            {(pages.pager || query) && (
              <footer className="rp-line">
                <span>{filtered.length} 处匹配</span>
                {pages.pager}
              </footer>
            )}
          </section>
        )}
      </DocumentPair>
    </DocumentFrame>
  );
}
