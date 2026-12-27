import { useMemo } from 'react';
import { ResultTable } from './AnalysisTable';
import { reportTable } from './report-model';
import type { LogSource } from './log-details';
import { byAnalysis } from './catalog';
import { errorRate, formatLatency, logKind, type LogDetails } from './log-details';

export function LogOptions({
  format,
  view,
  disabled,
  change,
  file = false,
}: {
  format?: string;
  view?: string;
  disabled: boolean;
  change: (key: string, value: string) => void;
  file?: boolean;
}) {
  const labels = byAnalysis.get('log-analyze')!.labels;
  function field(key: string, name: string, value: string) {
    const list = labels[key] as [string, string][];
    return (
      <select
        aria-label={(file ? '大文件' : '') + name}
        disabled={disabled}
        value={value}
        onChange={(e) => change(key, e.target.value)}
      >
        {list.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    );
  }
  return (
    <>
      {field('format', '日志格式', format || 'auto')}
      {field('view', 'CSV 报告范围', view || 'paths')}
    </>
  );
}

export function LogFileSummary({ logs }: { logs: LogDetails }) {
  return (
    <div className="rp-line log-file-summary" role="status">
      <strong>{logKind(logs)}</strong>
      <span>已识别 {logs.count.toLocaleString()} 条</span>
      <span>
        异常 {logs.errors.toLocaleString()} 条 · {errorRate(logs)}
      </span>
      <span>未识别 {logs.unknown.toLocaleString()} 条</span>
      {logs.slowest && (
        <span>
          最慢 {formatLatency(logs.slowest.latencyMs)} · 第 {logs.slowest.line.toLocaleString()} 行
        </span>
      )}
    </div>
  );
}

// The exported CSV stays byte-identical. The preview leads with source line,
// request, status and time. The original and secondary fields open on demand.
export function LogRecordTable({
  text,
  originals,
  view,
  copy,
}: {
  text: string;
  originals: LogSource[];
  view?: string;
  copy: (text: string) => void;
}) {
  const records = useMemo(() => {
    const { header, rows } = reportTable(text);
    if (view === 'unparsed') return [header, ...rows];
    const keys = view === 'errors' ? [2, 4, 5, 1, 0, 3, 6] : [3, 4, 5, 6, 0, 1, 2, 7];
    const reorder = (row: string[]) => keys.map((key) => row[key]);
    return [
      ['原始行号', ...reorder(header)],
      ...rows.map((row, n) => [String(originals[n]?.line ?? ''), ...reorder(row)]),
    ];
  }, [text, originals, view]);
  function detail(row: string[]) {
    const source = originals[records.indexOf(row) - 1];
    return source ? (
      <section className="log-original">
        <div className="rp-line">
          <h3>日志原文 · 第 {source.line} 行</h3>
          <button type="button" className="text-button rp-end" onClick={() => copy(source.raw)}>
            复制原始行
          </button>
        </div>
        {view !== 'unparsed' && <pre tabIndex={0}>{source.raw}</pre>}
      </section>
    ) : null;
  }
  return (
    <div className="log-preview-records" data-view={view}>
      <ResultTable
        records={records}
        tool="log-analyze"
        columnLimit={5}
        moreFields={Math.max(0, records[0].length - 5)}
        details={detail}
      />
    </div>
  );
}
