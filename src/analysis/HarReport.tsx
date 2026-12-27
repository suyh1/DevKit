import { useEffect, useState } from 'react';
import SegmentedControl from '../SegmentedControl';
import { useReport } from './report-context';
import { ExportReport, ReportCard, ImportLink } from './ReportControls';
import AnalysisTable from './AnalysisTable';
import LargeReportDialog from './LargeReportDialog';
import HarChart from './HarChart';
import { requests, sortOptions } from './har-timing';

export default function HarReport() {
  const { narrow, task, header, copy, option, disabled, ready, report } = useReport();
  const sort = task.options.sort;
  const domain = sort === 'domain';
  const [large, showLarge] = useState(false);
  const [active, select] = useState<{ id: string; open: boolean }>();
  const [table, show] = useState(false);
  useEffect(() => {
    select(undefined);
    show(false);
  }, [task.input]);
  const actions = (
    <>
      {!domain && (
        <button type="button" className="text-button" onClick={() => show(!table)}>
          {table ? '返回瀑布图' : '查看表格'}
        </button>
      )}
      <ExportReport />
    </>
  );
  const single = ready && !narrow && !domain && !table && report.split('\n', 3).length === 2 ? requests(report)[0] : undefined;
  const settings = (
    <>
      <button type="button" className="text-button" disabled={disabled} onClick={() => showLarge(true)}>
        直接分析大文件 · 128 MiB
      </button>
      <SegmentedControl
        label="查看方式"
        value={sort}
        options={sortOptions}
        disabled={disabled}
        onChange={(v) => {
          if (v !== sort) option({ sort: v }, ready);
        }}
      />
    </>
  );
  const chart = (
    <HarChart text={report} copy={copy} active={active} setActive={select} bySize={sort === 'large'} actions={actions} />
  );
  return (
    <>
      {header(
        <>
          <ImportLink side="input" label="打开 HAR" />
          {!single && settings}
        </>,
      )}
      {ready &&
        (domain || table ? (
          <ReportCard title={domain ? '域名汇总' : '请求明细'} actions={actions} className="rp-output">
            <div className="rp-body-table">
              <AnalysisTable text={report} tool="har-waterfall" />
            </div>
          </ReportCard>
        ) : single ? (
          <div className="har-single">
            <aside className="report-card">
              <h2>当前请求</h2>
              <code>
                {single.method} {single.address}
              </code>
              {single.host && <span>{single.host}</span>}
              {single.status && <span>HTTP {single.status}</span>}
              <h3>查看方式</h3>
              {settings}
            </aside>
            {chart}
          </div>
        ) : (
          chart
        ))}
      {large && <LargeReportDialog id={task.toolId} preset={task.options} close={() => showLarge(false)} />}
    </>
  );
}
