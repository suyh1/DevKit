import { createPortal } from 'react-dom';
import { useImperativeHandle, useState, type Ref } from 'react';
import { progressReporter } from './transfer-progress';
export type Reporter = ReturnType<typeof progressReporter>;
export default function TransferProgress({
  ref,
  receive,
  slot,
  onCancel,
}: {
  ref: Ref<Reporter>;
  receive?: boolean;
  slot?: HTMLDivElement | null;
  onCancel: () => void;
}) {
  const [value, setValue] = useState('');
  useImperativeHandle(ref, () => progressReporter(setValue), []);
  const report = value ? (
    <p role="status">
      {value}{' '}
      <button
        type="button"
        onClick={() => {
          setValue(receive ? '正在取消接收…' : '正在暂停上传…');
          onCancel();
        }}
      >
        {receive ? '取消接收' : '暂停上传'}
      </button>
    </p>
  ) : null;
  return slot ? createPortal(report, slot) : report;
}
