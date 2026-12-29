import ResultPager from '../ResultPager';
import { useMemo, useRef, useState } from 'react';
import SegmentedControl from '../SegmentedControl';
import { PairFiles, ReportCard, EditLink, ExportReport, usePages } from './ReportControls';
import { type ContractSummary, type ContractSource, type ContractIssue } from './contract-source';
import { useReport } from './report-context';
import SourceLines from './SourceLines';
import './comparison.css';
import './contract.css';

const labels: [string, string] = ['旧契约', '新契约'];

function FileSection({ side, data, title }: { side: 'input' | 'target'; data: ContractSource; title: string }) {
  const { task } = useReport();
  const label = labels[side === 'input' ? 0 : 1];
  const source = side === 'input' ? task.input : task.options.target;
  const key = data.operations.get(title);
  const path = title.slice(title.indexOf(' ') + 1);
  const pos = key ?? data.paths.get(path) ?? data.root;
  return (
    <ReportCard
      title={label + '原文'}
      subtitle={pos && '第 ' + pos.line + ' 行'}
      actions={<EditLink line={pos?.line} side={side} label={'定位' + label} />}
    >
      <SourceLines value={source} label={label + '中的操作'} marked={pos} />
    </ReportCard>
  );
}

// The report writer emits a fixed set of Markdown nodes. Render user-supplied
// paths and field names as plain text, including underscores and apparent HTML.
function Preview({ changes, current }: { changes: ContractIssue[]; current?: ContractIssue }) {
  const pages = Math.ceil(changes.length / 40);
  const offset = changes.findIndex((item) => item === current);
  const number = Math.max(0, Math.floor(offset / 40));
  const [page, go] = useState(number);
  const visible = changes.slice(page * 40, page * 40 + 40);
  return (
    <>
      <div className="contract-preview" role="region" tabIndex={0} aria-label="Markdown 预览">
        {page === 0 && <h2>OpenAPI 兼容性报告</h2>}
        {visible.map((item) => (
          <div
            key={item.title}
            data-current={item === current}
            ref={(el) => {
              if (el && item === current && el.parentElement) el.parentElement.scrollTop = Math.max(0, el.offsetTop - 60);
            }}
          >
            <h3>{item.title}</h3>
            <ul>
              {item.issues.map((issue, i) => (
                <li key={i}>{issue}</li>
              ))}
            </ul>
          </div>
        ))}
        {!changes.length && <p>本次检查未发现操作、请求参数或响应字段的不兼容变化。</p>}
      </div>
      <ResultPager page={page} pages={pages} onPage={go} label="报告预览分页" jumpLabel="报告页码" />
    </>
  );
}
function ContractResult({ data }: { data: ContractSummary }) {
  const { report, copy, narrow, task } = useReport();
  const [selected, pick] = useState('');
  const [source, show] = useState<boolean>();
  const [display, expand] = useState<boolean>();
  const [mode, view] = useState('text');
  const target = useRef<HTMLDivElement>(null);
  const { changes, added, left, right } = data;
  const problems = changes.length > 0;
  const showFiles = source ?? problems;
  const showReport = display ?? problems;
  const items = useMemo(() => [...changes.filter((c) => c.removed), ...changes.filter((c) => !c.removed)], [changes]);
  const action = items.find((item) => item.title === selected) ?? items[0];
  const heading = action?.title ?? added[0] ?? left.first ?? right.first ?? '无接口操作';
  const label = action?.removed ? '已移除' : action ? '需核对' : added.length ? '新增' : '兼容';
  const lines = useMemo(() => action && new Set([action.line]), [action]);
  const pages = usePages(items, 20, report, '变更操作');
  function locate() {
    requestAnimationFrame(() => {
      target.current?.focus({ preventScroll: true });
      target.current?.scrollIntoView({ block: 'nearest' });
    });
  }
  return (
    <>
      <ReportCard
        title={
          <>
            <span className="contract-tag" data-impact={!!action}>
              {label}
            </span>{' '}
            {heading}
          </>
        }
        className="rp-output contract-summary"
        subtitle={[task.fileName || '旧版', '→', task.options.targetFileName || '新版', items.length + ' 项变化'].join(' ')}
        actions={<ExportReport />}
        footer={
          <>
            <span>旧版 {left.count} 个操作</span>
            <span>新版 {right.count} 个操作</span>
            {!!added.length && <span>新增 {added.length} 项</span>}
            <div className="rp-line rp-end">
              <button
                className="text-button"
                aria-expanded={showFiles}
                onClick={() => {
                  show(!showFiles);
                  if (!showFiles) locate();
                }}
              >
                {showFiles ? '收起契约' : '核对两份契约'}
              </button>
              <button className="text-button" aria-expanded={showReport} onClick={() => expand(!showReport)}>
                {showReport ? '收起报告' : '查看报告'}
              </button>
            </div>
          </>
        }
      >
        {action ? (
          <ul>
            {action.issues.map((issue, i) => (
              <li key={i}>{issue}</li>
            ))}
          </ul>
        ) : (
          <p>{left.count === 1 && !added.length ? '新契约保留了该操作。' : ''}本次检查未发现不兼容变化。</p>
        )}
        {added.length > 0 && (action || added.length > 1) && (
          <details className="contract-more">
            <summary>新增的操作 · {added.length}</summary>
            <div>
              {added.map((title) => (
                <code key={title}>{title}</code>
              ))}
            </div>
          </details>
        )}
        {items.length > 1 && (
          <div className="contract-issues">
            {pages.visible.map((item) => (
              <button
                key={item.title}
                className="text-button"
                aria-current={item === action}
                onClick={() => {
                  pick(item.title);
                  show(true);
                  if (narrow) locate();
                }}
              >
                <b>{item.title}</b> {item.issues[0]}
              </button>
            ))}
            {pages.pager}
          </div>
        )}
      </ReportCard>
      {showFiles && (
        <div ref={target} tabIndex={-1} className="contract-files" aria-label={'核对 ' + heading}>
          <FileSection side="input" title={heading} data={left} />
          <FileSection side="target" title={heading} data={right} />
        </div>
      )}
      {showReport && (
        <ReportCard
          className="contract-markdown"
          title="兼容性报告 · Markdown"
          actions={
            <SegmentedControl
              label="报告查看方式"
              value={mode}
              options={[
                { value: 'text', label: '源码' },
                { value: 'preview', label: '预览' },
              ]}
              onChange={view}
            />
          }
          footer={
            <>
              <span>
                旧版 {left.version} → 新版 {right.version}
              </span>
              <button className="text-button rp-end" onClick={() => copy(report)}>
                复制报告
              </button>
            </>
          }
        >
          {mode === 'text' ? (
            <SourceLines value={report} label="报告原文" lines={lines} />
          ) : (
            <Preview key={heading} changes={changes} current={action} />
          )}
        </ReportCard>
      )}
    </>
  );
}
function summary(source: string, data?: ContractSource) {
  if (data) return data.format + ' · OpenAPI ' + data.version + ' · ' + data.count + ' 个操作';
  if (!source.trim()) return 'JSON / YAML';
  const version = source.match(/(?:^|\n|\{|,)\s*["']?openapi["']?\s*:\s*['"]?([\d.]+)/)?.[1];
  return (source.trimStart().startsWith('{') ? 'JSON / YAML' : 'YAML') + (version ? ' · OpenAPI ' + version : '');
}
export default function ContractReport() {
  const { task, header, ready, report } = useReport();
  const data = ready ? task.details?.contract : undefined;
  return (
    <>
      {header(
        <PairFiles labels={labels} summary={[summary(task.input, data?.left), summary(task.options.target, data?.right)]} />,
      )}
      {data ? (
        <ContractResult data={data} />
      ) : (
        ready && (
          <ReportCard className="rp-output" title="兼容性报告" actions={<ExportReport />}>
            <SourceLines value={report} label="报告原文" />
          </ReportCard>
        )
      )}
    </>
  );
}
