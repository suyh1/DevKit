import { useRef, useState } from 'react';
import { Copy, Download, FileUp } from 'lucide-react';
import { Modal } from '../project-components';
import { TextArea } from '../TextControl';
import { copyText } from '../motion-primitives';
import { saveText } from '../files';
import { usePages } from '../analysis/ReportControls';
import { useTrialSource } from './TrialCode';
import { useUpgrade } from './use-upgrade';
import { useDocuments } from './document-context';

export default function UuidDialog({ close }: { close: () => void }) {
  const { task } = useDocuments();
  const { output, busy, run, clear, error } = useUpgrade('uuid');
  const [message, tell] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const revision = useRef(0);
  function reset(error = '') {
    revision.current++;
    clear(error);
    tell('');
  }
  const source = useTrialSource(reset);
  const disabled = busy || source.loading;
  const parse = source.text.includes('-') && !/^\s*-\d+\s*$/.test(source.text);
  const rows = output ? output.split(/\r?\n/).slice(parse ? 1 : 0) : [];
  const count = rows.length;
  const pages = usePages(rows, 50, output, 'UUID v7');
  const file = 'uuid-v7-' + (parse ? 'times-' : 'list-') + count + (parse ? '.csv' : '.txt');
  async function useResult(download: boolean) {
    const current = revision.current;
    try {
      const feedback = download
        ? await saveText(output, file)
        : await copyText(output).then(() => '已复制 ' + count + ' 条' + (parse ? '解析记录' : '标识'));
      if (current === revision.current) tell(feedback);
    } catch (e) {
      if (current === revision.current) tell((e as Error).message);
    }
  }
  function process() {
    reset();
    run(source.text, {});
  }
  return (
    <Modal
      title="生成或解析 UUID v7"
      className="doc-patch report-detail v7-dialog"
      wide
      close={close}
      description="填写 1–1,000 的数量，或粘贴已有标识读取毫秒和 UTC 时刻。支持用空格或换行分隔。"
      closeLabel="关闭 UUID v7"
      footer={
        <footer>
          {error ? (
            <span className="rp-warn" role="alert">
              {error}
            </span>
          ) : (
            <span role="status">{message}</span>
          )}
          {!!output && (
            <>
              <button type="button" className="secondary-button" onClick={() => void useResult(false)}>
                <Copy size={14} />
                复制全部 {count} 条{parse ? '解析记录' : '标识'}
              </button>
              <button type="button" className="secondary-button" onClick={() => void useResult(true)}>
                <Download size={14} />
                导出 {count} 条 {parse ? 'CSV' : 'TXT'}
              </button>
            </>
          )}
          <button type="button" disabled={disabled} className="primary-button" onClick={process}>
            {busy ? '处理中' : parse ? '解析 UUID v7' : '生成 UUID v7'}
          </button>
        </footer>
      }
    >
      <div className="report-card v7-input">
        <header className="rp-line">
          <h2>数量或 UUID v7 标识</h2>
          <div className="rp-line rp-end">
            <button
              type="button"
              className="text-button"
              disabled={disabled}
              onClick={() => source.change('5')}
            >
              填入示例
            </button>
            {!!task.input && (
              <button
                type="button"
                className="text-button"
                disabled={disabled}
                onClick={() => source.change(task.input)}
              >
                沿用 v4 数量
              </button>
            )}
            <input
              type="file"
              accept=".txt,.csv,text/plain"
              hidden
              ref={field}
              aria-label="选择数量或 UUID 文本"
              disabled={disabled}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void source.load(file);
              }}
            />
            <button
              type="button"
              className="text-button"
              disabled={disabled}
              onClick={() => field.current?.click()}
            >
              <FileUp size={14} />
              读取数量或 UUID 文本
            </button>
          </div>
        </header>
        <div>
          <TextArea
            data-modal-focus
            aria-label="数量或 UUID v7 标识"
            rows={1}
            disabled={disabled}
            placeholder="5 或已有的 UUID v7"
            spellCheck={false}
            value={source.text}
            onChange={(e) => source.change(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                process();
              }
            }}
          />
          <div className="rp-line">
            <strong>{parse ? '解析时间' : '生成标识'}</strong>
            {source.file && <span>{source.file}</span>}
            <span className="rp-end">文本上限 8 MB · 200 万字符</span>
          </div>
        </div>
      </div>
      {output && (
        <section className="report-card v7-result">
          <header className="rp-line">
            <h2>
              {parse ? 'UUID v7、毫秒与 UTC' : 'UUID v7 标识'} · {count} 条
            </h2>
            <div className="rp-line rp-end">{pages.pager}</div>
          </header>
          <div className="v7-scroll" key={pages.page} tabIndex={0} role="region" aria-label="UUID v7 结果">
            {pages.visible.map((line, i) => (
              <div className="v7-item" key={i}>
                <span>{pages.start + i + 1}</span>
                {line.split(',').map((s, j) => (
                  <code key={j}>{s}</code>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}
    </Modal>
  );
}
