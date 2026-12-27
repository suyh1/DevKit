import { Crosshair } from 'lucide-react';
import { usePages } from '../analysis/ReportControls';
import type { PolicyLine } from '../analysis/policy-lines';
import type { Finding, policyFindings } from './policy-findings';
import { useDocuments } from './document-context';

type Jump = (line: PolicyLine) => void;
export function PolicySummary({ data, jump }: { data: ReturnType<typeof policyFindings>; jump: Jump }) {
  const {
    task: { options: o },
  } = useDocuments();
  const cors = o.mode === 'cors';
  const { result, reason, match, rule } = data;
  const pass = result === '允许加载' || result === '放行';
  return (
    <section className="report-card policy-summary output-card" tabIndex={-1}>
      <div className="rp-line">
        {result && (
          <strong className="policy-label" data-status={pass ? 'pass' : 'bad'}>
            {pass ? '允许' : '阻止'}
          </strong>
        )}
        <h2>{result ? (cors ? result : rule ? '命中 ' + rule : '未设限制') : '策略检查'}</h2>
      </div>
      {!cors && result && <code>{o.testUrl}</code>}
      <div className="rp-line">
        <span>{reason}</span>
        {match && (
          <button type="button" className="text-button rp-end" onClick={() => jump(match)}>
            <Crosshair size={14} />
            {cors ? '定位响应头' : '定位指令'}
          </button>
        )}
      </div>
    </section>
  );
}
export function PolicyIssues({ items, jump }: { items: Finding[]; jump: Jump }) {
  const { visible, pager } = usePages(items, 20, undefined, '策略检查项');
  if (!items.length) return null;
  return (
    <section className="report-card policy-issues">
      {visible.map(({ title, text, status, line }, index) => (
        <div key={index} className="policy-issue">
          <strong
            className="policy-label"
            data-status={status === '高' || status === '失败' ? 'bad' : status === '通过' ? 'pass' : 'note'}
          >
            {status === '高' || status === '中' ? status + '风险' : status}
          </strong>
          {line ? (
            <button className="text-button" type="button" onClick={() => jump(line)}>
              {title}
            </button>
          ) : (
            <b>{title}</b>
          )}
          <span>{text}</span>
        </div>
      ))}
      {pager}
    </section>
  );
}
