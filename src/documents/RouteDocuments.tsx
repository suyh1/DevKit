import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, ArrowRight, Copy, FileUp, Plus, PencilLine } from 'lucide-react';
import { TextInput } from '../TextControl';
import ActionPopover from '../ActionPopover';
import { usePages } from '../analysis/ReportControls';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { useDocuments } from './document-context';
import { lineIndex } from './source-range';
import { routeDecisions, routeHints } from './route-decisions';
import './routes.css';

const size = 40;
export default function RouteDocuments() {
  const { task, ready, busy, option, edit, maximized, focusDocument, targetFile, copy } = useDocuments();
  const { input, options, output, details } = task;
  const target = options.target ?? '';
  const mode = options.mode || 'nginx';
  const [editing, write] = useState(false);
  const [adding, add] = useState(false);
  const [pending, type] = useState('');
  const [filter, scope] = useState('');
  const [query, search] = useState('');
  const [index, choose] = useState(0);
  const [alternative, showRule] = useState<number>();
  const [locateLast, setLast] = useState(false);
  const list = useRef<HTMLElement>(null);
  const results = useMemo(
    () => (ready ? routeDecisions(output, mode, target, details?.rules) : []),
    [ready, output, mode, target, details],
  );
  const matches = useMemo(
    () =>
      results.filter(
        (row) =>
          (!filter || filter === row.state) &&
          row.path.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
      ),
    [filter, query, results],
  );
  const pages = usePages(matches, size, undefined, '路径');
  const current = pages.visible.find((entry) => entry.index === index) ?? pages.visible[0];
  const lines = useMemo(() => lineIndex(input.replace(/\r\n?/g, '\n')), [input]);
  const positions = useMemo(() => lineIndex(target.replace(/\r\n?/g, '\n')), [target]);
  const active = alternative && current?.other.includes(alternative) ? alternative : current?.line;
  const showInput = editing || !ready || !!maximized;
  useEffect(() => {
    if (ready) {
      write(false);
      if (locateLast) {
        choose(Math.max(0, results.length - 1));
        pages.change(Math.max(0, Math.ceil(results.length / size) - 1));
        setLast(false);
      }
    }
  }, [ready, locateLast, results.length]);
  useEffect(() => {
    scope('');
    search('');
    choose(0);
    showRule(undefined);
  }, [target, mode]);
  function select(n: number) {
    choose(n);
    showRule(undefined);
  }
  function locate(n?: number) {
    showRule(n);
    focusDocument('input', n ? lines.starts[n - 1] : undefined);
  }
  function changePath() {
    write(true);
    focusDocument('target', current?.pathLine ? positions.starts[current.pathLine - 1] : undefined);
  }
  function back() {
    if (!ready) return changePath();
    write(false);
    requestAnimationFrame(() => {
      const button = list.current?.querySelector<HTMLElement>('.rt-list button[aria-current]');
      const anchor = button || list.current;
      anchor?.focus({ preventScroll: true });
      anchor?.scrollIntoView({ block: 'nearest' });
    });
  }
  function swap() {
    edit({
      input: target,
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
  const addOne = adding && (
    <form
      className="rt-add rp-line"
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending.trim() || busy) return;
        const value = target + (target && !target.endsWith('\n') ? '\n' : '') + pending;
        setLast(ready);
        option({ target: value }, ready);
        add(false);
        type('');
      }}
    >
      <TextInput
        autoFocus
        aria-label="新增路径"
        value={pending}
        onChange={(e) => type(e.target.value)}
        placeholder="/static/logo.png"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            add(false);
          }
        }}
      />
      <button className="secondary-button" type="submit" disabled={busy || !pending.trim()}>
        {ready ? '追加并匹配' : '追加'}
      </button>
    </form>
  );
  const summary = results
    .map((row) =>
      [row.path, row.state, row.line ? '规则 ' + row.line + ' · ' + row.label : '', row.reason, row.params]
        .filter(Boolean)
        .join(' · '),
    )
    .join('\n');
  const switcher = (
    <>
      <label className="rp-line rt-switch">
        规则类型
        <select value={mode} disabled={busy} onChange={(e) => option({ mode: e.target.value })}>
          <option value="nginx">Nginx location</option>
          <option value="route">Express 路径参数</option>
          <option value="glob">Glob 通配符</option>
        </select>
      </label>
      <ActionPopover className="rt-help" label="规则语法" triggerClassName="text-button" trigger="规则语法" keepOpen>
        <p>{routeHints[mode]}</p>
        <p>规则每行一条。空行和以 # 开头的规则会跳过，行号仍按原文计数。</p>
      </ActionPopover>
    </>
  );
  const pathButtons = (
    <>
      <button
        className="text-button"
        type="button"
        aria-expanded={adding}
        onClick={() => add(!adding)}
        disabled={busy}
      >
        <Plus size={14} />
        追加路径
      </button>
      <button className="text-button" type="button" onClick={() => targetFile.current?.click()} disabled={busy}>
        <FileUp size={14} />
        导入路径
      </button>
    </>
  );
  return (
    <DocumentFrame
      inputLabel="规则"
      second="路径"
      outputLabel="路径判定"
      secondFileLabel="选择路径文件"
      secondAccept=".txt,.list,.csv,.log"
      inputExtra={
        <button type="button" onClick={swap} disabled={busy}>
          <ArrowLeftRight size={14} />
          交换规则与路径
        </button>
      }
      onShow={(side) => {
        if (side === 'output') {
          back();
          return true;
        }
        if (side === 'input') {
          locate(active);
          return true;
        }
        if (side === 'target') write(true);
      }}
      settings={switcher}
      extra={pathButtons}
      description={
        !maximized && (
          <>
            <p className="rt-syntax">{routeHints[mode]}{!ready && input && ' 切换模式会保留规则和路径，请核对语法。'}</p>
            {addOne}
          </>
        )
      }
      problem={
        task.error &&
        /^第 \d+ 行/.test(task.error) && (
          <button type="button" className="text-button" onClick={() => locate(Number(task.error.match(/\d+/)?.[0]))}>
            定位规则
          </button>
        )
      }
    >
      <DocumentPair initialRatio={54} className="rt-pair">
        <DocumentCode
          side="input"
          title="规则"
          label="路由规则"
          regionName="规则区"
          language={mode === 'nginx' ? 'nginx' : 'text'}
          highlight={active}
          placeholder={mode === 'nginx' ? 'location = /health' : mode === 'route' ? '/users/:id' : '/static/**'}
          onCursor={(_, __, line) => {
            if (!ready || line === active) return;
            const pos = matches.findIndex((row) => row.line === line);
            if (pos >= 0) {
              select(matches[pos].index);
              pages.change(Math.floor(pos / size));
            }
          }}
          footer={
            <>
              <span>
                {input ? lines.starts.length : 0} 行 ·{' '}
                {mode === 'nginx' ? 'Nginx' : mode === 'route' ? 'Express' : 'Glob'}
              </span>
              {current && (
                <button type="button" className="text-button rp-end" onClick={back}>
                  返回选中路径
                </button>
              )}
            </>
          }
        />
        <DocumentCode
          side="target"
          title="路径"
          label="待测路径"
          regionName="路径区"
          hideTools
          hidden={!showInput}
          placeholder="每行一条路径或 URL"
          language="text"
          highlight={current?.pathLine}
          actions={
            ready && (
              <button type="button" className="text-button" onClick={back}>
                返回路径判定
              </button>
            )
          }
        />
        {ready && !showInput && (
          <section className="report-card output-card rt-decisions" ref={list} tabIndex={-1}>
            <header className="rp-line">
              <h2>路径与判定</h2>
              <div className="rp-line rp-end">
                {results.length > 10 && (
                  <TextInput
                    type="search"
                    aria-label="查找路径"
                    placeholder="查找路径"
                    value={query}
                    onChange={(e) => {
                      search(e.target.value);
                      pages.change(0);
                    }}
                  />
                )}
                {results.length > 1 && (
                  <select
                    aria-label="判定筛选"
                    value={filter}
                    onChange={(e) => {
                      scope(e.target.value);
                      pages.change(0);
                      showRule(undefined);
                    }}
                  >
                    <option value="">全部路径 · {results.length}</option>
                    {[...new Set(results.map((row) => row.state))].map((state) => (
                      <option value={state} key={state}>
                        {state} · {results.filter((row) => row.state === state).length}
                      </option>
                    ))}
                  </select>
                )}
                <button type="button" className="text-button" onClick={changePath}>
                  <PencilLine size={14} />
                  编辑路径
                </button>
              </div>
            </header>
            <div className="rt-list">
              {pages.visible.map((row) => (
                <button
                  key={row.index}
                  type="button"
                  aria-current={row === current || undefined}
                  onClick={() => select(row.index)}
                  data-state={row.state}
                >
                  <code>{row.path}</code>
                  {row.line && <span>规则 {row.line}</span>}
                  <strong>{row.label}</strong>
                </button>
              ))}
              {!matches.length && <p role="status">没有符合条件的路径。</p>}
            </div>
            {pages.pager}
            {current && (
              <div className="rt-reason" aria-live="polite">
                <strong>{current.reason}</strong>
                {current.raw && <code>{current.raw}</code>}
                {mode === 'nginx' && current.label === '优先前缀' && (
                  <p>此路径已由优先前缀接管，不再检查后面的正则规则。</p>
                )}
                {current.params && (
                  <p>
                    捕获参数 <code>{current.params}</code>
                  </p>
                )}
                {!!current.other.length && (
                  <div className="rp-line">
                    <span>{mode === 'glob' ? '最后一条命中生效' : '其他匹配前缀'}</span>
                    {current.other.map((n) => (
                      <button className="text-button" type="button" key={n} onClick={() => locate(n)}>
                        规则 {n}
                      </button>
                    ))}
                    {current.count > current.other.length + 1 && <span>共 {current.count} 条命中</span>}
                  </div>
                )}
              </div>
            )}
            <footer className="rp-line">
              <button type="button" className="text-button" onClick={() => copy(summary)}>
                <Copy size={14} />
                复制判定
              </button>
              {current?.line && (
                <button type="button" className="text-button rp-end" onClick={() => locate(current.line)}>
                  定位规则
                  <ArrowRight size={14} />
                </button>
              )}
            </footer>
          </section>
        )}
      </DocumentPair>
    </DocumentFrame>
  );
}
