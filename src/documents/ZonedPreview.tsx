import { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { Modal } from '../project-components';
import { copyText } from '../motion-primitives';
import { saveText } from '../files';
import { useDocuments } from './document-context';
import { useTrialSource } from './TrialCode';
import { useUpgrade } from './use-upgrade';
import ZoneField from './ZoneField';
import { CronRange, CronFields } from './CronFields';
import { zonedGroups } from './cron-times';

const sample = { zone: 'America/New_York', start: '2026-10-31T00:00:00Z', count: '5' };
export default function ZonedPreview({ active, close }: { active: boolean; close: () => void }) {
  const { task } = useDocuments();
  const [options, set] = useState(sample);
  const { output, run, busy, clear, error } = useUpgrade('cron');
  const [message, tell] = useState('');
  const preview = useMemo(() => (output ? zonedGroups(output) : undefined), [output]);
  const chooser = useRef<HTMLInputElement>(null);
  const initialized = useRef(false);
  function reset(error = '') {
    clear(error);
    tell('');
  }
  const source = useTrialSource(reset);
  const disabled = source.loading || busy;
  function change(patch: Record<string, string>) {
    set({ ...options, ...patch });
    reset();
  }
  function current() {
    source.change(task.input, task.fileName);
    set((o) => ({ ...o, start: task.options.start || '', count: task.options.count || '10' }));
  }
  useEffect(() => {
    if (!active || initialized.current) return;
    initialized.current = true;
    if (task.input) current();
  }, [active]);
  if (!active) return null;
  const lines = source.text.split(/\r\n?|\n/);
  const extra = lines.findIndex((v, i) => i > 0 && v.trim());
  return (
    <Modal
      title="按 IANA 时区预览"
      description="按当地时间计算每个触发点，保留 UTC 时刻及偏移。"
      wide
      close={close}
      className="doc-patch report-detail cr-preview"
      closeLabel="关闭时区预览"
      footer={
        <footer>
          {error ? (
            <span role="alert" className="rp-warn">
              {error}
            </span>
          ) : (
            <span role="status" className="rp-warn">
              {message}
            </span>
          )}
          {preview && (
            <strong>
              {preview.zone} · {preview.count} 次 · CSV
            </strong>
          )}
          <button
            type="button"
            className="secondary-button"
            disabled={!output}
            onClick={() =>
              void copyText(output)
                .then(() => tell('已复制结果'))
                .catch(() => tell('剪贴板不可用'))
            }
          >
            复制结果
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={!preview}
            onClick={() => {
              if (!preview) return;
              void saveText(output, 'cron-' + preview.zone.replace(/[^\w.-]/g, '-') + '.csv')
                .then(tell)
                .catch((e) => tell(e.message));
            }}
          >
            导出结果
          </button>
          {busy ? (
            <button type="button" className="secondary-button" onClick={() => reset()}>
              取消预览
            </button>
          ) : (
            <button
              type="button"
              className="run-button"
              disabled={disabled}
              onClick={() => {
                tell('');
                run(source.text, options);
              }}
            >
              运行
            </button>
          )}
        </footer>
      }
    >
      <div className="cr-trial" data-upgrade="cron">
        <div className="rp-line">
          <button
            data-modal-focus
            type="button"
            className="secondary-button"
            disabled={disabled}
            onClick={() => {
              source.change('30 1 * * *');
              set(sample);
            }}
          >
            填入示例
          </button>
          <button type="button" className="text-button" disabled={disabled || !task.input} onClick={current}>
            使用当前 Cron
          </button>
          <button
            type="button"
            className="text-button rp-end"
            onClick={() => chooser.current?.click()}
            disabled={disabled}
          >
            <FileUp size={14} />
            读取 Cron 表达式
          </button>
          <input
            type="file"
            aria-label="读取 Cron 文件"
            ref={chooser}
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) {
                reset();
                void source.load(file);
              }
            }}
          />
        </div>
        <section className="report-card">
          <div className="cr-edit">
            <CronFields
              modal
              text={source.text}
              disabled={disabled}
              change={(v) => source.change(v, source.file)}
              invalid={error}
            />
            {error && extra > 0 && <span role="status">检查第 {extra + 1} 行，文件只接受一条五字段表达式。</span>}
            <div className="rp-line cr-origin">
              {source.file && <span title={source.file}>{source.file}</span>}文本最多 8 MB、200 万字符
            </div>
          </div>
          <div className="rp-line cr-settings">
            <ZoneField zone={options.zone} change={(zone) => change({ zone })} disabled={disabled} />
            <CronRange options={options} change={change} disabled={disabled} max={100} />
          </div>
        </section>
        {preview && (
          <section className="report-card cr-zoned">
            <header className="rp-line">
              <h2>时区触发日程</h2>
              <span>{preview.zone}</span>
              <strong className="rp-end">
                已找到 {preview.count} / {options.count} 次
              </strong>
            </header>
            <div className="cr-days" tabIndex={0} role="region" aria-label="按当地日期分组">
              {preview.groups.map(({ day, rows }, i) => (
                <div key={i}>
                  <h3>{day}</h3>
                  {rows.map(({ iso, value, offset, index, interval, original }) => (
                    <div className="cr-hit" key={iso}>
                      <span>{String(index + 1).padStart(2, '0')}</span>
                      <time dateTime={iso} title={original}>
                        {value}
                      </time>
                      <strong>{offset}</strong>
                      <time dateTime={iso}>{iso}</time>
                      <span>{interval ? Number(Number(interval).toFixed(4)) + ' 小时' : '首次'}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </Modal>
  );
}
