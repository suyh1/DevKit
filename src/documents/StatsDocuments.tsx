import { useEffect, useMemo, useState, useRef } from 'react';
import { Copy, Download } from 'lucide-react';
import { editorPositions } from '../editor-positions';
import { ReportCard } from '../analysis/ReportControls';
import { saveText } from '../files';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import { DocumentFrame } from './DocumentFrame';
import { endingParts, type Stats, type StatsReport } from './stats';
import './stats.css';

// Run the same offline transformation for selections. Their reports are ephemeral,
// and must never replace a full-document result or survive a source edit.
function useSelectionStats(text: string | undefined) {
  const [data, set] = useState<{ input: string; report: StatsReport }>();
  useEffect(() => {
    if (!text) {
      set(undefined);
      return;
    }
    let worker: Worker | undefined, timer: number;
    let live = true;
    function finish(report: StatsReport) {
      if (!live || !text) return;
      live = false;
      window.clearTimeout(timer);
      worker?.terminate();
      set({ input: text, report });
    }
    const pending = window.setTimeout(() => {
      worker = new Worker(new URL('../tool.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e) => finish(e.data);
      worker.onerror = () => finish({ output: '', error: '无法统计选区，请重新选择。' });
      timer = window.setTimeout(() => finish({ output: '', error: '统计超时，请缩小选区。' }), 10000);
      worker.postMessage({ id: 'text-stats', input: text, options: {} });
    }, 100);
    return () => {
      live = false;
      window.clearTimeout(pending);
      window.clearTimeout(timer);
      worker?.terminate();
    };
  }, [text]);
  return data?.input === text ? data?.report : undefined;
}
function Encoding({ stats, cluster }: { stats: Stats; cluster?: StatsReport['details'] }) {
  const glyph = cluster?.cluster;
  return (
    <ReportCard title="编码口径">
      <div className="ts-counts rp-line">
        <span>
          <strong>{stats.utf16Units}</strong> UTF-16 单元
        </span>
        <span>
          <strong>{stats.unicodeCodePoints}</strong> 码点
        </span>
      </div>
      {glyph && (
        <p className="ts-cluster">
          <bdi>{glyph.value}</bdi> 是 1 个字符簇，含 {glyph.points} 个码点和 {glyph.units} 个 UTF-16 单元。
        </p>
      )}
    </ReportCard>
  );
}
function Endings({ stats }: { stats: Stats }) {
  const entries = endingParts(stats);
  return (
    <ReportCard title="换行组成">
      <div className="ts-endings">
        <div className="ts-track" aria-hidden="true">
          {entries.map((e) => (
            <i key={e.key} data-ending={e.key} style={{ width: e.width + '%' }} />
          ))}
        </div>
        <div className="rp-line">
          {entries.map((e) => (
            <span key={e.key}>
              <i data-ending={e.key} />
              {e.label} · {e.count}
            </span>
          ))}
        </div>
      </div>
    </ReportCard>
  );
}
export default function StatsDocuments() {
  const { task, ready, narrow, maximized, copy, onNotice } = useDocuments();
  const { input } = task;
  const [selection, select] = useState<{ from: number; to: number }>();
  const [scope, choose] = useState('all');
  const [open, toggle] = useState(false);
  const info = useRef<HTMLDivElement>(null);
  const positions = useMemo(() => editorPositions(input), [input]);
  useEffect(() => {
    select(undefined);
    choose('all');
  }, [input]);
  const range = scope === 'selected' ? selection : undefined;
  const slice = range ? input.slice(range.from, range.to) : undefined;
  const data = useSelectionStats(ready ? slice : undefined);
  const report = ready ? (range ? data : task) : undefined;
  const output = report?.output;
  const stats = useMemo<Stats | undefined>(() => (output ? JSON.parse(output) : undefined), [output]);
  const summary = useRef<HTMLDivElement>(null);
  const inline = stats && stats.lines <= 1 && !report?.details?.cluster && !open;
  const panel = stats && (!inline || open);
  function details() {
    toggle(!open);
    if (!open) requestAnimationFrame(() => info.current?.scrollIntoView({ block: 'nearest' }));
  }
  async function save() {
    if (!output) return;
    try {
      await saveText(output, range ? 'devkit-text-selection-' + range.from + '-' + range.to + '.json' : 'devkit-text-stats.json', onNotice);
    } catch (e) {
      onNotice((e as Error).message, 'error');
    }
  }
  const readings = stats && output && !maximized && (
    <div
      className="ts-summary output-card rp-line"
      ref={summary}
      tabIndex={-1}
      aria-label={range ? '选区统计读数' : '全文统计读数'}
    >
      <div className="rp-line">
        <span>
          UTF-8 字节 <strong>{stats.utf8Bytes}</strong>
        </span>
        <span>
          字符簇 <strong>{stats.graphemeClusters}</strong>
        </span>
      </div>
      <div className="rp-line">
        <span>
          行数 <strong>{stats.lines}</strong>
        </span>
        <span>
          非空行 <strong>{stats.nonEmptyLines}</strong>
        </span>
      </div>
      <button className="text-button rp-end" onClick={() => void copy(output)}>
        <Copy size={14} />
        {range ? '复制选区统计' : '复制全文统计'} · {stats.utf16Units.toLocaleString()} 码元
      </button>
    </div>
  );
  return (
    <DocumentFrame
      outputLabel={ready ? '统计读数' : '统计文本'}
      showRouting={!range}
      commands={
        <>
          <button className="text-button" aria-expanded={open} disabled={!stats} onClick={details}>
            {open ? '收起明细' : '统计明细'}
          </button>
          {range && output && (
            <button className="text-button" onClick={() => void save()}>
              <Download size={14} />
              导出选区统计 · {(range.to - range.from).toLocaleString()} 码元
            </button>
          )}
        </>
      }
      settings={
        <>
          <select aria-label="统计范围" value={scope} onChange={(e) => choose(e.target.value)}>
            <option value="all">全文统计</option>
            <option value="selected" disabled={!selection}>
              选区统计
            </option>
          </select>
          <span className="ts-range" aria-live="polite">
            {range
              ? '选区 · 偏移 ' + range.from + '–' + range.to + ' · ' + (range.to - range.from) + ' 个 UTF-16 单元'
              : '全文 · ' + input.length.toLocaleString() + ' 个 UTF-16 单元'}
          </span>
          {range && ready && !report && <span role="status">正在统计选区…</span>}
        </>
      }
      onShow={(side) => {
        if (side === 'output' && summary.current) {
          summary.current.focus({ preventScroll: true });
          summary.current.scrollIntoView({ block: 'nearest' });
          return true;
        }
      }}
    >
      {range && report?.error && (
        <div role="alert" className="task-error">
          {report.error}
        </div>
      )}
      {!narrow && readings}
      <div className="ts-body" data-side={(panel && !narrow && !maximized) || undefined}>
        <DocumentCode
          side="input"
          title="原文"
          language="text"
          preserveLineEndings
          onCursor={(from, to) => {
            select(from === to ? undefined : { from: positions.source(from), to: positions.source(to) });
            choose(from === to ? 'all' : 'selected');
          }}
          footer={
            !stats ? (
              <span>
                {range ? '选区' : '全文'} · {(slice ?? input).length} 个 UTF-16 单元
              </span>
            ) : (
              <>
                <span>
                  {range ? '选区 · ' : ''}
                  {stats.lines > 1 ? '字符簇包含空白与换行' : '无换行'}
                </span>
                {inline && (
                  <span className="rp-end">
                    UTF-16 单元 {stats.utf16Units} · 码点 {stats.unicodeCodePoints}
                  </span>
                )}
                {narrow && !inline && (
                  <button className="text-button rp-end" onClick={details}>
                    {open ? '收起口径' : '展开口径'}
                  </button>
                )}
              </>
            )
          }
        />
        {narrow && readings}
        {stats && panel && !maximized && (!narrow || open) && (
          <div className="ts-side" ref={info}>
            <Encoding stats={stats} cluster={report?.details} />
            <Endings stats={stats} />
            {open && (
              <ReportCard title="分词与空白">
                <div className="ts-counts rp-line">
                  <span>
                    单词 <strong>{stats.words}</strong>
                  </span>
                  <span>
                    空白码点 <strong>{stats.whitespaceCodePoints}</strong>
                  </span>
                </div>
                <p>{stats.note}</p>
                <details className="ts-raw">
                  <summary>统计 JSON</summary>
                  <pre>{output}</pre>
                </details>
              </ReportCard>
            )}
          </div>
        )}
      </div>
    </DocumentFrame>
  );
}
