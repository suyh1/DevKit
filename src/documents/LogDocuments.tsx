import { useMemo, useRef, useState } from 'react';
import { ArrowUp, Copy, FileText, Files, FileUp } from 'lucide-react';
import AnalysisTable from '../analysis/AnalysisTable';
import { logKind, logError } from '../analysis/log-details';
import { LogOptions } from '../analysis/LogOptions';
import LargeReportDialog from '../analysis/LargeReportDialog';
import { useDocuments } from './document-context';
import { DocumentFrame } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { lineIndex } from './source-range';
import { LogSummary } from './LogSummary';
import './logs.css';

export default function LogDocuments() {
  const { task, ready, busy, option, maximized, inputFile, copy, focusDocument } = useDocuments();
  const { input, output, options } = task;
  const logs = ready ? task.details?.logs : undefined;
  const [large, showLarge] = useState(false);
  const [table, showTable] = useState(false);
  const [selected, select] = useState<{ line: number; input: string }>();
  const source = useMemo(() => input.split(/\r?\n/), [input]);
  const positions = useMemo(() => lineIndex(input.replace(/\r\n?/g, '\n')), [input]);
  const issues = useMemo(() => logs?.rows.filter(logError).map((row) => row.line), [logs]);
  const current = logs
    ? selected?.input === input
      ? selected.line
      : (issues?.[0] ?? logs.rows[0]?.line ?? logs.rejected[0])
    : undefined;
  const summary = useRef<HTMLElement>(null);
  const previous = useRef<{ area: HTMLElement; top: number } | null>(null);
  function pick(line: number) {
    select({ line, input });
  }
  function reveal(line: number) {
    const area =
      summary.current?.closest<HTMLElement>('.document-desk[data-compact] .rp-scroll') ??
      summary.current?.closest<HTMLElement>('.task-pane');
    if (area) previous.current = { area, top: area.scrollTop };
    pick(line);
    focusDocument('input', positions.starts[line - 1]);
  }
  function back() {
    const root = summary.current;
    if (!root) return;
    const event =
      root.querySelector<HTMLElement>('.log-list [aria-pressed=true]') ??
      root.querySelector<HTMLElement>('.log-bars [aria-pressed=true]');
    const target = !table && event ? event : root;
    target.focus({ preventScroll: true });
    if (previous.current?.area.isConnected) previous.current.area.scrollTop = previous.current.top;
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    previous.current = null;
  }
  const row = current ? source[current - 1] : undefined;
  return (
    <DocumentFrame
      inputLabel="日志原文"
      outputLabel="分析汇总"
      settings={
        <>
          <button type="button" className="text-button" disabled={busy} onClick={() => inputFile.current?.click()}>
            <FileUp size={14} />
            打开文件
          </button>
          <button type="button" className="text-button" disabled={busy} onClick={() => showLarge(true)}>
            <Files size={14} />
            直接分析大文件 · 128 MiB
          </button>
          {logs && (
            <span className="log-kind">
              {logKind(logs)} · {logs.count.toLocaleString()} 条
            </span>
          )}
        </>
      }
      extra={
        <>
          <LogOptions
            format={options.format}
            view={options.view}
            disabled={busy}
            change={(key, value) => option({ [key]: value }, ready)}
          />
          {logs && (
            <button type="button" className="text-button" aria-pressed={table} onClick={() => showTable(!table)}>
              <FileText size={14} />
              {table ? '返回汇总' : 'CSV 报告'}
            </button>
          )}
        </>
      }
      help={
        <p>
          自动识别 Nginx / Apache、JSON Lines、Logfmt 和带级别的应用日志。选择请求查看原始行。CSV
          报告范围决定保存内容，查找与图表筛选只影响当前视图。大文件预览前 500 条。
        </p>
      }
      problem={
        task.error?.includes('未能识别') && (
          <button type="button" className="text-button" onClick={() => option({ view: 'unparsed' }, true)}>
            查看未识别原文
          </button>
        )
      }
      onShow={(side) => {
        if (side === 'output') {
          back();
          return true;
        }
        if (side === 'input' && current) {
          reveal(current);
          return true;
        }
      }}
    >
      {ready && (
        <section className="output-card log-output" ref={summary} tabIndex={-1} hidden={!!maximized}>
          {logs && (
            <div hidden={table}>
              <LogSummary trace={logs} current={current} select={pick} locate={reveal} source={source} />
            </div>
          )}
          {(table || !logs) && (
            <div className="report-card log-csv">
              <header className="rp-line">
                <h2>CSV 报告</h2>
                <span>筛选不改变导出范围</span>
              </header>
              <AnalysisTable text={output} tool="log-analyze" />
            </div>
          )}
        </section>
      )}
      <DocumentCode
        side="input"
        title="日志原文"
        extraClass="log-source"
        label="日志记录"
        language="text"
        hideTools
        preserveLineEndings
        placeholder="粘贴日志，或打开本地日志文件"
        highlight={current}
        diagnosticLines={issues}
        onCursor={(_, __, line) => {
          if (logs && source[line - 1]?.trim()) pick(line);
        }}
        actions={
          <>
            {logs && (
              <button type="button" className="text-button" onClick={back}>
                <ArrowUp size={14} />
                回到汇总
              </button>
            )}
            {row !== undefined && (
              <button type="button" className="text-button" onClick={() => copy(row)}>
                <Copy size={14} />
                复制选中行
              </button>
            )}
          </>
        }
        footer={
          <span>
            {current ? '第 ' + current + ' 行 · ' : ''}共 {input ? source.length : 0} 行
          </span>
        }
      />
      {large && <LargeReportDialog id="log-analyze" preset={task.options} close={() => showLarge(false)} />}
    </DocumentFrame>
  );
}
