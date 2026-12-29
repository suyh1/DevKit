import { useSingleFile } from '../ToolFileAssignment';
import { useEffect, useRef, useState } from 'react';
import { ClipboardCopy, ScanLine, X } from 'lucide-react';
import LocalFilePicker from '../LocalFilePicker';
import { MotionButton } from '../Motion';
import { copyText } from '../motion-primitives';
import ResultSelection from '../ResultSelection';
import { ReportCard } from './ReportControls';

type Props = {
  file?: File;
  pick: (file?: File) => void;
  run: () => void;
  cancel: () => void;
  busy: boolean;
  error: string;
  result?: string;
  onGenerate?: (text: string) => void;
};

export default function QrReader({ file, pick, run, cancel, busy, error, result, onGenerate }: Props) {
  const panel = useRef<HTMLElement>(null);
  const sequence = useRef(0);
  const [summary, show] = useState<{ file: File; url: string; width: number; height: number }>();
  const [problem, warn] = useState('');
  const [loading, read] = useState(false);
  const [status, notice] = useState('');
  useEffect(
    () => () => {
      sequence.current++;
    },
    [],
  );
  useEffect(
    () => () => {
      if (summary) URL.revokeObjectURL(summary.url);
    },
    [summary],
  );
  // Validate a replacement before discarding the last readable file and result.
  async function load(next: File) {
    const id = ++sequence.current;
    read(true);
    warn('');
    notice('');
    let url = '';
    try {
      if (next.size > 64 * 1024 * 1024) throw Error('图片不得超过 64 MiB');
      const img = new Image();
      url = URL.createObjectURL(next);
      img.src = url;
      await img.decode().catch(() => {
        throw Error('图片无法读取，请选择完整的原图');
      });
      if (id !== sequence.current) return;
      if (!img.naturalWidth || !img.naturalHeight || img.naturalWidth * img.naturalHeight > 24_000_000)
        throw Error('单幅图片上限为 2400 万像素');
      show({ file: next, url, width: img.naturalWidth, height: img.naturalHeight });
      url = '';
      pick(next);
    } catch (e) {
      if (id === sequence.current) {
        warn(next.name + ' · ' + (e as Error).message);
        panel.current?.focus({ preventScroll: true });
      }
    } finally {
      if (url) URL.revokeObjectURL(url);
      if (id === sequence.current) read(false);
    }
  }
  useEffect(() => {
    if (file && file !== summary?.file) void load(file);
  }, [file]);
  async function copy(text: string) {
    try {
      await copyText(text);
      notice('已复制到剪贴板');
    } catch {
      notice('复制失败，请手动选择文本');
    }
  }
  const pickFile = useSingleFile(load);
  return (
    <section
      ref={panel}
      tabIndex={0}
      data-file-tool="qr-code"
      className="qr-reader"
      aria-label="从图片或截图识别二维码"
      onPaste={(event) => {
        const pasted = event.clipboardData.files;
        if (!pasted.length) return;
        event.preventDefault();
        event.stopPropagation();
        if (!busy && !loading) void pickFile(pasted);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy && !loading) void pickFile(event.dataTransfer.files);
      }}
    >
      <div className="rp-line qr-import">
        <LocalFilePicker
          label="选择图片"
          accept="image/*"
          showSelection={false}
          disabled={loading || busy}
          onFiles={pickFile}
        />
        <span>拖入图片，或聚焦此区域后粘贴截图 · 最大 64 MiB</span>
        {busy ? (
          <button type="button" className="secondary-button rp-end" onClick={cancel}>
            取消识别
          </button>
        ) : (
          <MotionButton
            className="run-button rp-end"
            disabled={!file || loading}
            onClick={() => {
              warn('');
              notice('');
              run();
            }}
          >
            <ScanLine size={15} />
            识别二维码
          </MotionButton>
        )}
      </div>
      {problem && (
        <p className="task-error" role="alert">
          {problem}
        </p>
      )}
      {loading && (
        <p className="rp-scope" role="status">
          正在读取图片…
        </p>
      )}
      {summary && (
        <div className="qr-columns">
          <ReportCard
            title="二维码图片"
            subtitle={summary.file.name}
            actions={
              <button
                type="button"
                className="icon-button"
                aria-label="移除图片"
                disabled={loading}
                onClick={() => {
                  show(undefined);
                  pick();
                  notice('');
                  warn('');
                  panel.current?.focus();
                }}
              >
                <X size={15} />
              </button>
            }
            footer={
              <span>
                {summary.width} × {summary.height} px · {summary.file.size.toLocaleString()} 字节
              </span>
            }
          >
            <img className="qr-original" src={summary.url} alt="待识别的本地图片" />
          </ReportCard>
          {result !== undefined ? (
            <ReportCard
              title="识别结果"
              subtitle="纯文本"
              actions={
                <MotionButton variant="copy" className="secondary-button" onClick={() => copy(result)}>
                  <ClipboardCopy size={15} />
                  复制结果
                </MotionButton>
              }
              footer={
                <>
                  <span>内容仅在本地显示，链接不会自动打开。</span>
                  {onGenerate && (
                    <button type="button" className="secondary-button" disabled={busy || loading || !result}
                      onClick={() => onGenerate(result)}>用识别结果生成</button>
                  )}
                  {status && <span role="status">{status}</span>}
                </>
              }
            >
              <ResultSelection className="qr-selection" onCopy={copy}>
                <pre>{result}</pre>
              </ResultSelection>
            </ReportCard>
          ) : error ? (
            <p className="task-error" role="alert">
              {error}
            </p>
          ) : busy ? (
            <p role="status">正在识别…</p>
          ) : null}
        </div>
      )}
    </section>
  );
}
