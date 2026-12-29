import { Copy, Download } from 'lucide-react';
import { MotionButton } from '../Motion';
import { useDocuments } from './document-context';

export function GeneratedCopy({ count, password }: { count: number; password?: boolean }) {
  const { task, ready, copy } = useDocuments();
  return (
    <MotionButton
      className="secondary-button generated-copy"
      variant="copy"
      disabled={!ready}
      onClick={() => void copy(task.output, password ? '已复制全部 ' + count + ' 条密码' : undefined)}
    >
      <Copy size={14} />
      {count === 1 && !password ? '复制标识' : '复制全部 ' + count.toLocaleString() + ' 条'}
    </MotionButton>
  );
}

export function GeneratedExport() {
  const { ready, resultRouting, download } = useDocuments();
  return (
    <>
      {resultRouting}
      <button
        type="button"
        className="secondary-button"
        aria-label="导出结果文件"
        disabled={!ready}
        onClick={() => void download()}
      >
        <Download size={14} />
        导出全部
      </button>
    </>
  );
}
