import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Download, QrCode } from 'lucide-react';
import type { Task } from './workbench';
import { inputHistory } from './task-input';
import { useConfirmation } from './Confirmation';
import { useSingleFile } from './ToolFileAssignment';
import type { Notify } from './ToastStack';
import FileWorkbench, { type FileAnalysisDraft } from './analysis/FileWorkbench';
import SegmentedControl from './SegmentedControl';
import { TextArea } from './TextControl';
import LocalFilePicker from './LocalFilePicker';
import { MotionButton } from './Motion';
import { readText, saveBlob } from './files';
import { makeQr, qrMetrics } from './visual-tools';
import './analysis/reports.css';
import './qr-workbench.css';

const correction = { L: '约 7%', M: '约 15%', Q: '约 25%', H: '约 30%' };
const sizes = [256, 384, 512, 1024];

export type VisualProps = {
  task: Task;
  onEdit: (patch: Partial<Task>) => void;
  onNotice: Notify;
  headingActions?: ReactNode;
  initialDraft?: FileAnalysisDraft;
  onDraft?: (draft: FileAnalysisDraft) => void;
};
export default function QrWorkbench({ task, onEdit, onNotice, headingActions, initialDraft, onDraft }: VisualProps) {
  const { input, options } = task;
  const scan = options.view === 'scan';
  const canvas = useRef<HTMLCanvasElement>(null);
  const source = useRef<HTMLTextAreaElement>(null);
  const [loading, read] = useState(false);
  const [saving, write] = useState(false);
  const [error, warn] = useState('');
  const [settled, prepare] = useState(input);
  const level = options.level ?? 'M';
  const size = Number(options.size);
  const hint = useId();
  const link = useId();
  const [fileSize, remember] = useState<number>();
  const [previous, retain] = useState<{ input: ReturnType<typeof inputHistory>; size?: number }>();
  const confirm = useConfirmation();
  const pickFile = useSingleFile(load);
  function rememberDraft() {
    retain({ input: inputHistory(task), size: fileSize });
  }
  async function fromScan(text: string) {
    if (!text || loading || saving) return;
    if (input && input !== text && !(await confirm({
      title: '替换当前生成草稿？',
      detail: '已有草稿 ' + input.length.toLocaleString() + ' 个字符。识别内容仅用于离线生成二维码，链接不会打开。替换后可撤销。',
      cancel: '保留草稿', confirm: '替换并生成', primary: true,
    }))) return;
    if (input !== text) {
      rememberDraft();
      remember(undefined);
    }
    warn('');
    onEdit({ options: { ...options, view: 'generate' },
      ...(input !== text && { input: text, fileName: undefined, encoding: undefined }) });
    requestAnimationFrame(() => source.current?.focus());
  }
  function undo() {
    if (!previous) return;
    warn('');
    remember(previous.size);
    onEdit({ ...previous.input, options: { ...options, view: 'generate' } });
    retain(undefined);
    requestAnimationFrame(() => source.current?.focus());
  }
  useEffect(() => {
    const timer = setTimeout(() => prepare(input), 140);
    return () => clearTimeout(timer);
  }, [input]);
  const result = useMemo(() => {
    if (!settled) return {};
    try {
      return { qr: makeQr(settled, { level }) };
    } catch (reason) {
      return { error: reason instanceof Error ? reason.message : '无法生成二维码。' };
    }
  }, [settled, level]);
  const bytes = useMemo(() => new TextEncoder().encode(input).length, [input]);
  const qr = settled === input && sizes.includes(size) ? result.qr : undefined;
  const count = qr?.getModuleCount() ?? 0;
  const { cell, origin } = qrMetrics(count, size);
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!qr || !ctx) return;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = 'black';
    for (let y = 0; y < count; y++)
      for (let x = 0; x < count; x++) {
        if (qr.isDark(y, x)) ctx.fillRect(origin + x * cell, origin + y * cell, cell, cell);
      }
  }, [qr, count, size, cell, origin]);
  async function load(file?: File) {
    if (!file || loading) return;
    read(true);
    warn('');
    try {
      const data = await readText(file);
      rememberDraft();
      remember(file.size);
      onEdit({ input: data.text, fileName: file.name, encoding: data.encoding });
    } catch (reason) {
      warn(file.name + ' · ' + (reason as Error).message);
      requestAnimationFrame(() => source.current?.focus());
    } finally {
      read(false);
    }
  }
  async function save() {
    if (!qr || !canvas.current || saving) return;
    write(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.current!.toBlob(resolve, 'image/png'));
      if (!blob) throw Error('PNG 编码失败');
      const message = await saveBlob(blob, 'devkit-qr.png');
      onNotice(message, message === '已取消保存' ? 'info' : 'success');
    } catch (reason) {
      onNotice((reason as Error).message, 'error');
    } finally {
      write(false);
    }
  }
  const sizeLabel = size + ' × ' + size + ' px';
  return (
    <div className="visual-workbench report-desk qr-workbench" data-live-tool="qr-code">
      <div className="rp-line qr-toolbar">
        <SegmentedControl
          label="二维码模式"
          disabled={loading || saving}
          value={scan ? 'scan' : 'generate'}
          options={[
            { value: 'generate', label: '生成' },
            { value: 'scan', label: '识别' },
          ]}
          onChange={(view) => {
            if (view !== (scan ? 'scan' : 'generate')) onEdit({ options: { ...options, view } });
          }}
        />
        <div className="rp-line rp-end">
          {headingActions}
          {!scan && (
            <MotionButton
              className="run-button"
              disabled={!qr || loading || saving}
              onClick={save}
              title={qr ? sizeLabel + '，每模块 ' + cell + ' px，保存 PNG' : '输入内容后可保存'}
              aria-label="保存二维码 PNG"
            >
              <Download size={15} />
              {saving ? '正在保存' : '保存 PNG'}
            </MotionButton>
          )}
        </div>
      </div>
      <div className="qr-columns" hidden={scan}>
        <section
          className="report-card qr-form"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            if (!loading && !saving) void pickFile(event.dataTransfer.files);
          }}
        >
          <header className="rp-line">
            <h2>
              <label htmlFor={link}>文本或链接</label>
            </h2>
            <div className="rp-line rp-end">
              {previous ? (
                <button type="button" className="text-button" disabled={loading || saving} onClick={undo}>撤销替换</button>
              ) : <span>导入将替换当前内容</span>}
              <LocalFilePicker
                label="导入文本文件"
                showSelection={false}
                disabled={loading}
                onFiles={pickFile}
              />
            </div>
          </header>
          <div className="qr-text">
            <TextArea
              id={link}
              ref={source}
              value={input}
              maxLength={2_000_000}
              disabled={loading}
              rows={1}
              placeholder="输入文本或网址，也可拖入本地文本文件"
              spellCheck={false}
              onChange={(e) => {
                warn('');
                retain(undefined);
                onEdit({ input: e.target.value, fileName: undefined, encoding: undefined });
                remember(undefined);
              }}
            />
            {error && (
              <p role="alert" className="task-error">
                {error}
              </p>
            )}
            <span>UTF-8 · {bytes.toLocaleString()} 字节</span>
          </div>
          <div className="qr-choice">
            <div className="rp-line">
              <strong>纠错级别</strong>
              <div className="rp-end" role="group" aria-describedby={hint} aria-label="纠错说明">
                <SegmentedControl
                  label="纠错级别"
                  className="field-level"
                  value={level}
                  disabled={loading}
                  options={Object.keys(correction).map((value) => ({ value, label: value }))}
                  onChange={(value) => onEdit({ options: { ...options, level: value } })}
                />
              </div>
            </div>
            <span id={hint}>
              {level} 可恢复{correction[level as keyof typeof correction] ?? '未知比例的'}
              受损码字。级别越高，可容纳的内容越少。
            </span>
          </div>
          <div className="rp-line qr-choice">
            <strong>导出尺寸</strong>
            <SegmentedControl
              label="导出尺寸（px）"
              value={options.size}
              disabled={loading}
              className="field-size rp-end"
              options={sizes.map((n) => ({ value: String(n), label: String(n) }))}
              onChange={(value) => onEdit({ options: { ...options, size: value } })}
            />
          </div>
        </section>
        <section className="report-card visual-preview qr-preview" aria-label="二维码预览">
          <header className="rp-line">
            <QrCode size={17} />
            <h2>二维码预览</h2>
            <span className="rp-end">PNG</span>
          </header>
          {task.fileName && (
            <p className="qr-file">
              {task.fileName}
              {fileSize != null && ' · ' + fileSize.toLocaleString() + ' 字节'}
              {task.encoding && ' · ' + task.encoding}
            </p>
          )}
          {qr ? (
            <div className="qr-proof">
              <canvas
                ref={canvas}
                width={size}
                height={size}
                aria-label={'二维码预览 · ' + sizeLabel}
                style={{ maxWidth: size }}
              />
            </div>
          ) : (
            <p role="status">
              {settled !== input
                ? '正在更新预览…'
                : result.error || (!sizes.includes(size) ? '请选择图片尺寸。' : '输入内容后预览二维码。')}
            </p>
          )}
          {settled === input && result.error && level !== 'L' && bytes <= 2953 && (
            <button type="button" className="text-button" onClick={() => onEdit({ options: { ...options, level: 'L' } })}>
              保留内容，改用 L 级纠错
            </button>
          )}
          {qr && (
            <footer className="rp-line" role="status">
              <strong>{sizeLabel}</strong>
              <span>
                {count} × {count} 个模块
              </span>
              <span>每模块 {cell} px</span>
              {cell < 3 && <span>建议增大尺寸以便扫码</span>}
            </footer>
          )}
        </section>
      </div>
      <div hidden={!scan}>
        <FileWorkbench id="qr-code" initialDraft={initialDraft} onDraft={onDraft} onGenerateQr={fromScan} />
      </div>
    </div>
  );
}
