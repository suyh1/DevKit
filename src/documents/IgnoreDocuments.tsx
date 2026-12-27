import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Plus, FileUp } from 'lucide-react';
import { TextInput } from '../TextControl';
import { usePages } from '../analysis/ReportControls';
import { useDocuments } from './document-context';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { matchingRules, pathDecisions, type Hit } from './path-decisions';
import { lineIndex } from './source-range';
import './ignore.css';

export default function IgnoreDocuments() {
  const { task, busy, ready, edit, copy, focusDocument, targetFile, maximized } = useDocuments();
  const { input, options, output } = task;
  const target = options.target || '';
  const [pending, typePath] = useState('');
  const [append, add] = useState(false);
  const [editPaths, modify] = useState(false);
  const [selected, select] = useState<{path:string;index:number}>();
  const [query, filter] = useState('');
  const [scope, choose] = useState('全部');
  const [hits, mark] = useState<Hit[]>([]);
  const [rule, point] = useState<number>();
  const list = useRef<HTMLDivElement>(null);
  const paths = useMemo(() => pathDecisions(ready ? output : ''), [ready, output]);
  const multiple = paths.length > 1;
  const matches = useMemo(
    () =>
      paths.filter(
        (row) =>
          (scope === '全部' || row.decision.startsWith(scope)) && row.path.toLowerCase().includes(query.toLowerCase()),
      ),
    [paths, scope, query],
  );
  const pages = usePages(matches, 50, query + '#' + scope + '#' + output.length, '路径');
  const current =
    pages.visible.find((row) => row.path === selected?.path && row.index === selected?.index) ??
    pages.visible.find((row) => row.decision.includes('重新包含')) ??
    pages.visible[0];
  const source = useMemo(() => lineIndex(input.replace(/\r\n?/g, '\n')), [input]);
  const editing = !ready || editPaths;
  useEffect(() => {
    filter('');
    choose('全部');
  }, [target]);
  useEffect(() => {
    if (ready) {
      modify(false);
      add(false);
    }
  }, [ready]);
  useEffect(() => {
    const controller = new AbortController();
    point(undefined);
    mark([]);
    if (current?.line && (multiple || source.starts.length > 1))
      void matchingRules(input, current.path, controller.signal)
        .then((rows) => {
          if (!controller.signal.aborted) mark(rows);
        })
        .catch(() => {});
    return () => controller.abort();
  }, [current, input, source, multiple]);
  function swap() {
    edit({
      input: target,
      fileName: options.targetFileName || undefined,
      encoding: options.targetEncoding || undefined,
      options: { ...options, target: input, targetFileName: task.fileName ?? '', targetEncoding: task.encoding ?? '' },
    });
  }
  function locate(n: number) {
    point(n);
    focusDocument('input', source.starts[n - 1]);
  }
  function back() {
    if (!ready) return focusDocument('target');
    modify(false);
    requestAnimationFrame(() => {
      const button = list.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]');
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: 'nearest' });
    });
  }
  const upload = (
    <button className="text-button" type="button" disabled={busy} onClick={() => targetFile.current?.click()}>
      <FileUp size={14} />
      导入路径清单
    </button>
  );
  const controls = (
    <>
      <button type="button" className="text-button" aria-expanded={append} disabled={busy} onClick={() => add(!append)}>
        <Plus size={15} />
        添加路径
      </button>
      {ready && !editing && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            modify(true);
            focusDocument('target');
          }}
        >
          批量编辑
        </button>
      )}
      {ready && editing && (
        <button type="button" className="text-button" onClick={back}>
          返回判定
        </button>
      )}
    </>
  );
  const addOne = append && (
    <form
      className="rp-line path-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (pending.trim()) {
          const value = target + (target && !target.endsWith('\n') ? '\n' : '') + pending;
          edit({ options: { ...options, target: value } }, ready);
          typePath('');
          select({path:pending,index:target.split(/\r?\n/).filter(Boolean).length});
          filter('');
          choose('全部');
        }
      }}
    >
      <TextInput
        autoFocus
        aria-label="追加相对路径"
        placeholder="如 logs/server.log"
        value={pending}
        onChange={(e) => typePath(e.target.value)}
      />
      <button className="secondary-button" type="submit" disabled={busy || !pending.trim()}>
        {ready ? '追加并检查' : '追加'}
      </button>
    </form>
  );
  const summary = paths
    .map(({ path, decision, line }) => [path, decision, ...(line ? ['规则 ' + line] : [])].join(' · '))
    .join('\n');
  return (
    <DocumentFrame
      accept=".gitignore,.txt,.ignore"
      inputLabel="忽略规则"
      second="路径清单"
      secondAccept=".txt,.gitignore,.list,.csv"
      outputLabel="判定"
      undoInMenu
      onShow={(side) => {
        if (side === 'target') modify(true);
        if (side === 'output') {
          back();
          return true;
        }
      }}
      inputExtra={
        <button type="button" disabled={busy} onClick={swap}>
          <ArrowLeftRight size={14} />
          交换规则与路径
        </button>
      }
      settings={
        <>
          <strong>.gitignore</strong>
          {upload}
          {controls}
        </>
      }
      help={
        <p>
          每行一个相对仓库根目录的路径。路径使用正斜线或反斜线。以 !
          开头的规则可重新包含匹配文件，但不能越过被排除的父目录。
        </p>
      }
    >
      <DocumentPair initialRatio={56}>
        <DocumentCode
          side="input"
          title="忽略规则"
          language="text"
          placeholder="每行一条 .gitignore 规则"
          highlight={rule || current?.line || undefined}
          footer={
            <>
              <span>{input ? source.starts.length : 0} 行规则</span>
              {current && (
                <button className="text-button rp-end" onClick={back}>
                  返回选中路径
                </button>
              )}
            </>
          }
        />
        <DocumentCode
          side="target"
          title="路径清单"
          hideTools
          language="text"
          label="相对路径清单"
          hidden={!editing}
          placeholder="每行一个仓库相对路径，也可批量导入"
          heading={editing && addOne}
          actions={
            target && (
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => edit({ options: { ...options, target: '', targetEncoding: '', targetFileName: '' } })}
              >
                清空路径
              </button>
            )
          }
        />
        {ready && !editing && !maximized && (
          <section className="report-card output-card ignore-paths" tabIndex={-1}>
            <header className="rp-line">
              <h2>路径与判定</h2>
              {options.targetFileName && <span>{options.targetFileName}</span>}
              {multiple && (
                <select aria-label="筛选判定" className="rp-end" value={scope} onChange={(e) => choose(e.target.value)}>
                  {['全部', '忽略', '保留', '无效路径'].map((k) => (
                    <option key={k} value={k}>
                      {k === '全部' ? '全部路径' : k}
                    </option>
                  ))}
                </select>
              )}
              {paths.length > 8 && (
                <TextInput
                  type="search"
                  value={query}
                  aria-label="查找路径"
                  placeholder="查找路径"
                  onChange={(e) => filter(e.target.value)}
                />
              )}
            </header>
            {addOne}
            <div className="path-list" ref={list}>
              {pages.visible.map((row) => (
                <button
                  type="button"
                  key={row.index}
                  aria-pressed={current === row}
                  onClick={() => {
                    select(row);
                    point(undefined);
                  }}
                >
                  <code>{row.path}</code>
                  <span>{row.line ? '规则 ' + row.line : row.decision === '保留' ? '未命中' : ''}</span>
                  <strong data-decision={row.decision.slice(0, 2)}>{row.decision}</strong>
                </button>
              ))}
              {!matches.length && <p role="status">{paths.length ? '没有匹配路径' : '请添加相对路径。'}</p>}
            </div>
            {current && (multiple || !current.line || hits.length>1 || current.decision.includes('重新包含')) && (
              <div className="path-reason">
                {current.line ? (
                  <>
                    <strong>
                      {current.decision.includes('重新包含')
                        ? hits.some((hit) => !hit.include && hit.position < current.line)
                          ? '先忽略，再重新包含'
                          : '命中重新包含规则'
                        : current.decision + ' · 规则 ' + current.line}
                    </strong>
                    <ol>
                      {hits.map((hit) => (
                        <li key={hit.position}>
                          <button
                            type="button"
                            onClick={() => locate(hit.position)}
                            aria-label={'定位规则 ' + hit.position}
                            aria-current={current.line === hit.position ? 'true' : undefined}
                          >
                            <span>第 {hit.position} 行</span>
                            <code>{hit.raw}</code>
                            <span>{hit.position === current.line ? '生效' : hit.include ? '重新包含' : '忽略'}</span>
                          </button>
                        </li>
                      ))}
                    </ol>
                    {current.decision.includes('重新包含') && <p>第 {current.line} 行以 ! 开头，保留匹配的路径。</p>}
                    {current.decision === '忽略' && hits.some((hit) => hit.include && hit.position > current.line) && (
                      <p>父目录被忽略，重新包含规则未生效。</p>
                    )}
                  </>
                ) : (
                  <p>{current.reason}</p>
                )}
              </div>
            )}
            <footer className="rp-line">
              {pages.pager}
              <span>共 {matches.length} 条路径</span>
              <button className="text-button rp-end" disabled={!paths.length} onClick={() => copy(summary)}>
                复制判定
              </button>
              {!!current?.line && (
                <button className="secondary-button" onClick={() => locate(current.line)}>
                  定位生效规则
                </button>
              )}
            </footer>
          </section>
        )}
      </DocumentPair>
    </DocumentFrame>
  );
}
