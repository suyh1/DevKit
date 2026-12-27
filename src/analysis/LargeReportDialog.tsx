import { useState } from 'react';
import { FileUp } from 'lucide-react';
import { largeReports } from './large-reports';
import { Modal } from '../project-components';
import FileWorkbench from './FileWorkbench';

export default function LargeReportDialog({
  id,
  preset,
  close,
}: {
  id: string;
  preset: Record<string, string>;
  close: () => void;
}) {
  return (
    <Modal
      title={(id === 'har-waterfall' ? 'HAR ' : id === 'log-analyze' ? '日志 ' : '') + '直接分析大文件'}
      description="单文件最多 128 MiB · 关闭后保留原文本任务"
      close={close}
      closeLabel="关闭大文件分析"
      wide
      className="report-detail large-report-dialog"
      footer={
        <footer>
          <button className="secondary-button" onClick={close}>
            返回文本任务
          </button>
        </footer>
      }
    >
      <FileWorkbench id={id} preset={preset} />
    </Modal>
  );
}

export function LargeReportButton({ id, preset }: { id: string; preset: Record<string, string> }) {
  const [open, show] = useState(false);
  if (!largeReports.has(id)) return null;
  return (
    <>
      <button type="button" className="text-button" onClick={() => show(true)}>
        <FileUp size={15} />直接分析大文件
      </button>
      {open && <LargeReportDialog id={id} preset={preset} close={() => show(false)} />}
    </>
  );
}
