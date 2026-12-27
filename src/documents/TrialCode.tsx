import { useState, useRef, type ReactNode } from 'react';
import { copyText } from '../motion-primitives';
import { FileUp, Download } from 'lucide-react';
import { readText, saveText, safeFilename } from '../files';
import { type EditorLanguage } from '../CodeEditor';
import { ReportCard } from '../analysis/ReportControls';
import { EditorBody } from './DocumentCode';
import { useDocuments } from './document-context';
import './trial-code.css';

export function useTrialSource(clear: (message?: string) => void) {
  const [value, set] = useState({ text: '', file: '' });
  const [loading, wait] = useState(false);
  const token = useRef(0);
  function change(text: string, file = '') {
    token.current++;
    set({ text, file });
    wait(false);
    clear();
  }
  async function load(file: File) {
    const id = ++token.current;
    wait(true);
    try {
      const data = await readText(file);
      if (id === token.current) change(data.text, file.name);
    } catch (error) {
      if (id === token.current) clear((error as Error).message);
    } finally {
      if (id === token.current) wait(false);
    }
  }
  return { ...value, change, load, loading };
}
export function TrialSource({
  source,
  title,
  label,
  language,
  busy,
  accept,
  children,
  sample,
  onSample,
}: {
  source: ReturnType<typeof useTrialSource>;
  title: string;
  label: string;
  language: EditorLanguage;
  busy: boolean;
  accept: string;
  children?: ReactNode;
  sample: string;
  onSample?: () => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const disabled = busy || source.loading;
  return (
    <ReportCard
      className="trial-code trial-source"
      title={title}
      actions={
        <>
          <button
            type="button"
            className="text-button"
            disabled={disabled}
            onClick={() => {
              source.change(sample);
              onSample?.();
            }}
          >
            填入示例
          </button>
          <input
            ref={file}
            type="file"
            accept={accept}
            hidden
            aria-label={label}
            disabled={disabled}
            onChange={(e) => {
              const next = e.target.files?.[0];
              e.target.value = '';
              if (next) void source.load(next);
            }}
          />
          <button type="button" className="text-button" disabled={disabled} onClick={() => file.current?.click()}>
            <FileUp size={14} />
            {source.loading ? '正在读取' : label}
          </button>
        </>
      }
      footer={
        <>
          {source.file && <strong>{source.file}</strong>}
          <span>{source.text.length.toLocaleString()} 字符</span>
          <span className="rp-end">文件上限 8 MB · 200 万字符</span>
        </>
      }
    >
      <EditorBody
        value={source.text}
        label={title}
        language={language}
        wrap
        readOnly={disabled}
        onChange={(v) => source.change(v, source.file)}
      />
      {children}
    </ReportCard>
  );
}
export function TrialOutput({
  title,
  output,
  name,
  language,
  subtitle,
  children,
  actions,
  localFeedback = false,
}: {
  localFeedback?: boolean;
  title: string;
  output: string;
  name: string;
  language: EditorLanguage;
  subtitle?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const { copy, onNotice } = useDocuments();
  const [notice, show] = useState({ message: '', error: false });
  const notify: typeof onNotice = localFeedback ? (message, kind) => show({ message, error: kind === 'error' }) : onNotice;
  async function copyPreview() {
    if (!localFeedback) return copy(output);
    try {
      await copyText(output);
      notify('已复制预览', 'success');
    } catch {
      notify('剪贴板不可用，请选中文本后手动复制。', 'error');
    }
  }
  const filename = safeFilename(name);
  async function save() {
    try {
      await saveText(output, filename, notify);
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }
  return (
    <ReportCard
      className="trial-code trial-output"
      title={title}
      subtitle={subtitle}
      actions={
        output && (
          <>
            {actions}
            <button type="button" className="text-button" onClick={() => void copyPreview()}>
              复制预览
            </button>
            <button type="button" className="text-button" onClick={() => void save()}>
              <Download size={14} />
              导出文件
            </button>
          </>
        )
      }
      footer={
        output && (
          <>
            <span>建议文件名 {filename}</span>
            {localFeedback && notice.message && (
              <span className="rp-end" role={notice.error ? 'alert' : 'status'}>
                {notice.message}
              </span>
            )}
          </>
        )
      }
    >
      {output ? <EditorBody language={language} value={output} label={title} readOnly wrap /> : <p>生成后在这里查看预览。</p>}
      {children}
    </ReportCard>
  );
}
