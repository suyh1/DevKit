import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { safeFilename, saveText } from './files';
import { Modal } from './project-components';
import { canReadReview, reportScopes, reviewManifest, reviewReport, verifyReviewTarget, type ReportScope, type Review } from './nginx-review';
import './nginx-review-export.css';

export default function NginxReviewExport({ review, onResult }: { review: Review; onResult: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="text-button" disabled={!canReadReview()} onClick={() => setOpen(true)}>
      导出审阅报告
    </button>
    {open && createPortal(<ExportScope review={review} close={() => setOpen(false)} onResult={onResult} />, document.body)}
  </>;
}

function ExportScope({ review, close, onResult }: { review: Review; close: () => void; onResult: (message: string) => void }) {
  const [scope, setScope] = useState<ReportScope>('summary');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const { changed, unchanged, complete } = useMemo(() => reviewManifest(review), [review]);
  const count = review.data.files.length;
  const name = safeFilename(review.instance.name + '-' + reportScopes[scope] + '.json');
  const allowed = canReadReview();
  async function save() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      await verifyReviewTarget(review.instance, controller.signal);
      controller.signal.throwIfAborted();
      const report = reviewReport(review, scope, confirmed);
      const result = await saveText(JSON.stringify(report, null, 2), name);
      if (controller.signal.aborted) return;
      onResult(result);
      close();
    } catch (failure) {
      if (!controller.signal.aborted) setError((failure as Error).message);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <Modal title="导出审阅报告" className="ng-review-export" busy={busy} close={close} closeLabel="返回审阅"
    description={review.instance.name + ' · 已读取 ' + count + ' 份配置 · 变更 ' + changed.length + ' 份'}
    footer={<footer>
      <button type="button" className="secondary-button" onClick={close}>返回审阅</button>
      <button type="button" className="run-button" onClick={() => void save()}
        disabled={!allowed || (scope === 'full' && !confirmed)}>
        {busy ? '正在核对…' : '另存' + reportScopes[scope]}
      </button>
    </footer>}>
    <div className="ng-report-options">
      {(Object.keys(reportScopes) as ReportScope[]).map(value => (
        <label key={value}>
          <input type="radio" name="report-scope" value={value} checked={scope === value}
            disabled={value === 'diff' && !changed.length || value === 'full' && !complete}
            onChange={() => { setScope(value); setConfirmed(false); setError(''); }} />
          <span><strong>{reportScopes[value]}</strong>
            <small>{value === 'summary' ? '含实例名、文件名、引用关系和审阅状态，不含正文及完整路径。'
              : value === 'diff' ? changed.length ? '仅附变更行，可能含密码、地址等配置值。' : '暂无变更，可导出影响摘要查看引用。'
              : complete ? '附全部磁盘配置和变更文件的' + (review.date ? '备份' : '草稿') + '全文，可能含敏感信息。'
                : '部分配置无法读取，请重新审阅后再导出全文。'}</small>
          </span>
        </label>
      ))}
      <div className="ng-report-files" tabIndex={0} aria-label="报告文件范围">
        <p>变更 {changed.length} 份 · {changed.join('、') || '无'}</p>
        <p>未修改 {unchanged.length} 份 · {unchanged.join('、') || '无'}</p>
      </div>
      {scope === 'full' && <label>
        <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
        <span>我已核对文件范围，确认导出全部 {count} 份配置正文。</span>
      </label>}
      <p>JSON · <bdi>{name}</bdi> · {window.devkitDesktop ? '下一步选择保存位置' : '保存至浏览器下载位置'}</p>
      {!allowed && <p role="alert">已失去查看配置的权限，无法导出。</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  </Modal>;
}
