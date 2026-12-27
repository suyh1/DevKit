import { LogOptions, LogFileSummary, LogRecordTable } from './LogOptions';
import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { saveBlob } from '../files';
import { copyText } from '../motion-primitives';
import SegmentedControl from '../SegmentedControl';
import LocalFilePicker from '../LocalFilePicker';
import { ReportCard } from './ReportControls';
import AnalysisTable from './AnalysisTable';
import { type FileReport } from './file-analysis';
import { sortOptions } from './har-timing';
import HarChart from './HarChart';
import './large-file-report.css';

type Props = {
  id: string;
  file?: File;
  report?: FileReport;
  busy: boolean;
  error: string;
  run: () => void;
  cancel: () => void;
  options: Record<string, string>;
  option: (k: string, v: string) => void;
  pick: (value: File | undefined) => void;
};

export default function LargeFileReport({
  id,
  file,
  report,
  busy,
  error,
  run,
  cancel,
  pick,
  options,
  option,
}: Props) {
  const har = id === 'har-waterfall';
  const label = har ? 'HAR' : '日志';
  const domain = har && options.sort === 'domain';
  const [raw, toggle] = useState(false);
  const [chart, display] = useState(false);
  const [active, select] = useState<{ id: string; open: boolean }>();
  const [message, notify] = useState('');
  useEffect(() => {
    toggle(false);
    notify('');
    select(undefined);
  }, [file, report]);
  const data = report?.data ?? '';
  const title = domain ? 'HAR 域名汇总' : har ? 'HAR 完整请求报告' : '日志完整分析结果';
  const count = report?.recordCount ?? 0;
  const unit = domain ? ' 个域名' : har ? ' 条请求' : ' 条记录';
  const stem = file?.name.replace(/\.[^.]+$/, '').slice(0, 120) || 'report';
  const prefix = data.slice(0, 16000);
  function copy(value: string) {
    void copyText(value).then(
      () => notify('已复制到剪贴板'),
      () => notify('复制失败，请手动选择文本。'),
    );
  }
  async function save() {
    try {
      notify(await saveBlob(new Blob([data], { type: 'text/csv;charset=utf-8' }), stem + '-' + title + '.csv'));
    } catch (e) {
      notify((e as Error).message);
    }
  }
  return (
    <div className="large-file-report" data-file-tool={id}>
      <div className="rp-line file-run-actions">
        <LocalFilePicker
          label={(file ? '更换' : '选择') + label + ' 文件'}
          hint={file ? undefined : '或拖入此处 · 单文件最多 128 MiB'}
          disabled={busy}
          showSelection={false}
          accept={har ? '.har,.json,.txt' : undefined}
          onFiles={(items) => pick(items[0])}
        />
        {file && (
          <>
            <div className="large-file-summary">
              <strong>{file.name}</strong>
              <span>
                {file.size.toLocaleString()} 字节{report ? ' · ' + count.toLocaleString() + unit : ''}
              </span>
            </div>
            <button className="text-button" type="button" disabled={busy} onClick={() => pick(undefined)}>
              移除
            </button>
          </>
        )}
        <div className="rp-line rp-end">
          {!har && <LogOptions file disabled={busy} format={options.format} view={options.view} change={option} />}
          {har && (
            <select
              disabled={busy}
              value={options.sort}
              aria-label="大文件分析方式"
              onChange={(e) => option('sort', e.target.value)}
            >
              {sortOptions.map((o) => (
                <option value={o.value} key={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
          {busy ? (
            <button type="button" className="secondary-button" onClick={cancel}>
              取消分析
            </button>
          ) : (
            <button type="button" className="run-button" disabled={!file} onClick={run}>
              分析大文件
            </button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="task-error">
          {error}
        </p>
      )}
      {busy && <p role="status">正在分析本地文件…</p>}
      {report && (
        <ReportCard
          title={title}
          actions={
            <>
              <button className="text-button" type="button" onClick={() => copy(data)}>
                复制完整报告
              </button>
              <button className="secondary-button" type="button" onClick={save}>
                <Download size={14} />
                下载完整 CSV · {count.toLocaleString()} 条
              </button>
            </>
          }
        >
          {report.logs && <LogFileSummary logs={report.logs} />}
          <div className="rp-line large-file-controls">
            <button type="button" className="text-button" aria-pressed={raw} onClick={() => toggle(!raw)}>
              {raw ? '返回文件报告' : '查看导出数据'}
            </button>
            {!raw && har && !domain && (
              <SegmentedControl
                label="大文件预览"
                value={chart ? 'chart' : 'table'}
                options={[
                  { value: 'table', label: '表格' },
                  { value: 'chart', label: '时间线' },
                ]}
                onChange={(v) => display(v === 'chart')}
              />
            )}
            {raw ? (
              <span className="rp-scope">
                已显示 {prefix.length.toLocaleString()} / {data.length.toLocaleString()} 字符
                {data.length > prefix.length ? ' · 预览已截断' : ''}
              </span>
            ) : (
              <span className="rp-scope">
                {count > 500 ? '预览前 500 条，筛选仅在预览内' : '预览全部 ' + count + unit} · 下载全部{' '}
                {count.toLocaleString()} 条
              </span>
            )}
          </div>
          {message && <p role="status">{message}</p>}
          <div hidden={raw}>
            <div hidden={har && !domain && chart}>
              {report.logs?.original?.length ? (
                <LogRecordTable text={report.rows} originals={report.logs.original} view={options.view} copy={copy} />
              ) : (
                <AnalysisTable text={report.rows} tool={id} />
              )}
            </div>
            {har && !domain && chart && (
              <HarChart
                text={report.rows}
                active={active}
                setActive={select}
                copy={copy}
                bySize={options.sort === 'large'}
              />
            )}
          </div>
          {raw && (
            <pre className="large-file-raw" role="region" tabIndex={0} aria-label="CSV 导出文本">
              {prefix}
            </pre>
          )}
        </ReportCard>
      )}
    </div>
  );
}
