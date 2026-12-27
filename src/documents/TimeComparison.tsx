import { useMemo, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { Modal } from '../project-components';
import { copyText } from '../motion-primitives';
import { saveText } from '../files';
import { usePages } from '../analysis/ReportControls';
import { TextInput } from '../TextControl';
import { EditorBody } from './DocumentCode';
import { useDocuments } from './document-context';
import { useTrialSource } from './TrialCode';
import { useUpgrade } from './use-upgrade';
import { comparableRows } from './time-records';

export function TimeUnit({
  unit,
  change,
  disabled,
}: {
  unit: string;
  change: (unit: string) => void;
  disabled: boolean;
}) {
  return (
    <select aria-label="时间戳单位" disabled={disabled} value={unit} onChange={(e) => change(e.target.value)}>
      <option value="s">秒 (s)</option>
      <option value="ms">毫秒 (ms)</option>
    </select>
  );
}

export default function TimeComparison({ active, close }: { active: boolean; close: () => void }) {
  const { task } = useDocuments();
  const { busy, output, error, run, clear } = useUpgrade('timestamp');
  const [notice, tell] = useState('');
  const [unit, set] = useState('ms');
  const [expanded, expand] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  function reset(message = '') {
    tell('');
    clear(message);
  }
  const source = useTrialSource(reset);
  const rows = useMemo(() => (output ? comparableRows(output) : []), [output]);
  const { visible, pager } = usePages(rows, 50, output, '比较结果');
  const lines = useMemo(() => source.text.split(/\r?\n/), [source.text]);
  const multi = lines.length > 2 || expanded;
  const disabled = busy || source.loading;
  if (!active) return null;
  function value(index: number) {
    return (
      <label>
        时刻 {index + 1}
        <TextInput
          aria-label={'时刻 ' + (index + 1)}
          value={lines[index] ?? ''}
          placeholder="时间戳或带时区的 ISO 日期"
          disabled={disabled}
          onPaste={(e) => {
            const field = e.currentTarget;
            const text = e.clipboardData.getData('text');
            if (!/[\n\r]/.test(text)) return;
            e.preventDefault();
            const value =
              field.value.slice(0, field.selectionStart ?? 0) + text + field.value.slice(field.selectionEnd ?? 0);
            const updated = [...lines];
            updated[index] = value;
            expand(true);
            source.change(updated.join('\n'), source.file);
          }}
          onChange={(e) => {
            const modified = [...lines];
            modified[index] = e.target.value;
            source.change(modified.join(source.text.includes('\r\n') ? '\r\n' : '\n'), source.file);
          }}
        />
      </label>
    );
  }
  return (
    <Modal
      title="比较两个时刻或相邻记录"
      className="doc-patch report-detail time-compare"
      closeLabel="关闭时刻比较"
      close={close}
      wide
      description="按输入顺序计算相邻间隔和距首行的时间，结果单位为毫秒。"
      footer={
        <footer>
          {error ? (
            <span role="alert" className="rp-warn">
              {error}
            </span>
          ) : (
            <span role="status" className="rp-warn">
              {notice}
            </span>
          )}
          {output && (
            <strong>
              {unit === 's' ? '秒' : '毫秒'}输入 · {rows.length - 1} 组 · ms · CSV
            </strong>
          )}
          <button
            type="button"
            className="secondary-button"
            disabled={!output}
            onClick={() =>
              void copyText(output)
                .then(() => tell('已复制结果'))
                .catch(() => tell('无法访问剪贴板'))
            }
          >
            复制结果
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={!output}
            onClick={() =>
              void saveText(output, 'timestamp-result.csv')
                .then(tell)
                .catch((e) => tell(e.message))
            }
          >
            导出结果
          </button>
          {busy ? (
            <button className="secondary-button" onClick={() => reset()}>
              取消比较
            </button>
          ) : (
            <button
              type="button"
              className="run-button"
              disabled={disabled}
              onClick={() => {
                tell('');
                run(source.text, { unit });
              }}
            >
              运行
            </button>
          )}
        </footer>
      }
    >
      <div className="time-compare-body" data-upgrade="timestamp">
        <div className="rp-line">
          <button
            type="button"
            className="secondary-button"
            data-modal-focus
            disabled={disabled}
            onClick={() => {
              expand(false);
              set('ms');
              source.change('2026-01-01T00:00:00Z\n2026-01-02T03:00:00Z');
            }}
          >
            填入示例
          </button>
          <button
            type="button"
            className="text-button"
            disabled={disabled || !task.input}
            onClick={() => {
              expand(false);
              set(task.options.unit);
              source.change(task.input, task.fileName);
            }}
          >
            使用当前记录
          </button>
          <button
            type="button"
            className="text-button rp-end"
            disabled={disabled}
            onClick={() => picker.current?.click()}
          >
            <FileUp size={14} />
            读取时间记录
          </button>
          <input
            type="file"
            ref={picker}
            hidden
            aria-label="读取时间记录文件"
            disabled={disabled}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) {
                reset();
                expand(true);
                void source.load(file);
              }
            }}
          />
        </div>
        <section className="report-card">
          <header className="rp-line">
            <h2>时间记录</h2>
            <TimeUnit
              disabled={disabled}
              unit={unit}
              change={(v) => {
                reset();
                set(v);
              }}
            />
            {source.file && <span title={source.file}>{source.file}</span>}
            {lines.length <= 2 && (
              <button className="text-button rp-end" disabled={disabled} onClick={() => expand(!expanded)}>
                {multi ? '两个时刻' : '多行输入'}
              </button>
            )}
          </header>
          {multi ? (
            <EditorBody
              className="patch-editor"
              label="时间记录原文"
              value={source.text}
              language="text"
              wrap
              readOnly={disabled}
              onChange={(s) => source.change(s, source.file)}
            />
          ) : (
            <div className="time-two">
              {value(0)}
              {value(1)}
            </div>
          )}
          <footer>每行一个时刻 · 文本文件最多 8 MB、200 万字符{multi && ' · 首尾空白不参与比较'}</footer>
        </section>
        {output && (
          <section className="report-card time-result">
            <header className="rp-line">
              <h2>比较结果</h2>
              <span>{rows.length} 条记录</span>
              {pager}
            </header>
            <div className="time-scroll" tabIndex={0} role="region" aria-label="相邻时刻差值">
              <table>
                <thead>
                  <tr>
                    {['行', 'UTC', '距上一行', '距首行', '单位'].map((label) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible.map(([n, utc, last, first]) => (
                    <tr key={n}>
                      <th scope="row">{n}</th>
                      <td>{utc}</td>
                      <td>{last || '无前值'}</td>
                      <td>{first}</td>
                      <td>ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </Modal>
  );
}
