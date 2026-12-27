import { useMemo, useRef, useState, useEffect } from 'react';
import { FileUp } from 'lucide-react';
import { Modal } from '../project-components';
import { copyText } from '../motion-primitives';
import { saveText } from '../files';
import { EditorBody } from './DocumentCode';
import { useDocuments } from './document-context';
import { useTrialSource } from './TrialCode';
import { useUpgrade } from './use-upgrade';
import { mergeResult, type Choices, type Version } from './merge-result';
import SegmentedControl from '../SegmentedControl';

const names = { o: '祖先', a: '本地', b: '对方' };
const roles = ['o', 'a', 'b'] as const;
export default function MergeDialog({ active, close }: { active: boolean; close: () => void }) {
  const { task, narrow } = useDocuments();
  const { output, clear, busy, error, run } = useUpgrade('diff');
  const [choices, choose] = useState<Choices>({});
  const [index, point] = useState(0);
  const [tab, setTab] = useState<'a' | 'b'>('a');
  const [base, setBase] = useState('');
  const [other, change] = useState('');
  const [notice, tell] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const section = useRef<HTMLElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const { conflicts, remaining, text } = useMemo(
    () => mergeResult(output ? JSON.parse(output) : [], choices),
    [output, choices],
  );
  const item = conflicts[index];
  const ready = !!output && text !== undefined;
  function reset(message = '') {
    clear(message);
    choose({});
    point(0);
    tell('');
  }
  const local = useTrialSource(reset);
  const disabled = local.loading || busy;
  function step(delta: number) {
    if (conflicts.length < 2) return;
    point((index + delta + conflicts.length) % conflicts.length);
  }
  useEffect(() => {
    if (output && active) requestAnimationFrame(() => section.current?.scrollIntoView({ block: 'nearest' }));
  }, [output, index, active]);
  if (!active) return null;
  async function save() {
    if (!ready) return;
    try {
      tell(await saveText(text, (local.file?.replace(/\.[^.]+$/, '') || 'devkit') + '-已合并.txt'));
    } catch (e) {
      tell((e as Error).message);
    }
  }
  function version(key: Version) {
    const isLocal = key === 'a',
      ancestor = key === 'o';
    const title = ancestor ? '共同祖先' : names[key] + '版本';
    const value = ancestor ? base : isLocal ? local.text : other;
    const hidden = !ancestor && narrow && tab !== key;
    return (
      <section className="report-card" hidden={hidden}>
        <header className="rp-line">
          <h2>{title}</h2>
          {isLocal && local.file && <span title={local.file}>{local.file}</span>}
          <span>
            {value ? value.split('\n').length : 0} 行 · {value.length.toLocaleString()} 字符
          </span>
          {isLocal && (
            <button
              type="button"
              className="text-button rp-end"
              disabled={disabled}
              onClick={() => picker.current?.click()}
            >
              <FileUp size={14} />
              读取本地版本
            </button>
          )}
        </header>
        <EditorBody
          hidden={hidden}
          className="patch-editor"
          label={title}
          value={value}
          wrap
          language="text"
          readOnly={disabled}
          onChange={(v) => {
            if (isLocal) {
              local.change(v, local.file);
              return;
            }
            if (ancestor) setBase(v);
            else change(v);
            reset();
          }}
        />
        {isLocal && <footer>文本文件最多 8 MB · 200 万字符</footer>}
      </section>
    );
  }
  return (
    <Modal
      title="三方合并"
      className="doc-patch report-detail dc-merge"
      closeLabel="关闭三方合并"
      close={close}
      wide
      description="在副本中合并，关闭后保留本次草稿。"
      footer={
        <footer>
          {error ? (
            <span className="rp-warn" role="alert">
              {error}
            </span>
          ) : (
            <span role="status" className="rp-warn">
              {notice}
            </span>
          )}
          {output && (
            <strong aria-live="polite">
              {remaining ? '剩余 ' + remaining + ' 处冲突' : conflicts.length ? '冲突已解决' : '无冲突'}
            </strong>
          )}
          <button
            className="secondary-button"
            disabled={!ready}
            onClick={() => {
              if (ready)
                void copyText(text)
                  .then(() => tell('已复制结果'))
                  .catch(() => tell('无法访问剪贴板'));
            }}
          >
            复制结果
          </button>
          <button className="secondary-button" disabled={!ready} onClick={() => void save()}>
            导出结果
          </button>
          {busy ? (
            <button className="secondary-button" onClick={() => reset()}>
              取消合并
            </button>
          ) : (
            <button
              ref={start}
              className="run-button"
              disabled={disabled}
              onClick={() => {
                reset();
                run(local.text, { base, target: other });
              }}
            >
              运行
            </button>
          )}
        </footer>
      }
    >
      <div
        className="dc-drafts"
        data-upgrade="diff"
        onKeyDown={(e) => {
          if (e.altKey && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
            e.preventDefault();
            step(e.key === 'ArrowDown' ? 1 : -1);
          }
        }}
      >
        <div className="rp-line">
          <button
            className="secondary-button"
            disabled={disabled}
            data-modal-focus
            onClick={() => {
              setBase('甲\n原文\n尾');
              local.change('甲\n本地修改\n尾');
              change('甲\n对方修改\n尾');
              setTab('a');
            }}
          >
            填入示例
          </button>
          <button
            className="text-button"
            disabled={disabled}
            onClick={() => {
              local.change(task.input, task.fileName);
              change(task.options.target ?? '');
              setTab('a');
            }}
          >
            使用当前两份文本
          </button>
          <input
            hidden
            type="file"
            ref={picker}
            aria-label="选择本地版本文件"
            disabled={disabled}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) {
                reset();
                void local.load(file);
              }
            }}
          />
          {narrow && (
            <SegmentedControl
              className="rp-end"
              label="查看版本"
              value={tab}
              options={[
                { value: 'a', label: '本地版本' },
                { value: 'b', label: '对方版本' },
              ]}
              onChange={setTab}
            />
          )}
        </div>
        {version('o')}
        <div className="dc-versions" data-narrow={narrow || undefined}>
          {version('a')}
          {version('b')}
        </div>
        {output && (
          <section className="report-card dc-conflict" ref={section}>
            {item && (
              <>
                <header className="rp-line">
                  <h2 aria-live="polite">
                    冲突 {index + 1} / {conflicts.length}
                  </h2>
                  <span>选择要保留的片段</span>
                  <div className="rp-end rp-line">
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={conflicts.length < 2}
                      onClick={() => step(-1)}
                    >
                      上一处冲突
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={conflicts.length < 2}
                      onClick={() => step(1)}
                    >
                      下一处冲突
                    </button>
                  </div>
                </header>
                <fieldset key={item.index} aria-label={'冲突 ' + (index + 1)}>
                  {roles.map((key) => {
                    const lines = item.values[key];
                    return (
                      <label key={key}>
                        <span>
                          <input
                            type="radio"
                            name="fragment"
                            aria-label={names[key]}
                            checked={choices[item.index] === key}
                            onChange={() => {
                              choose({ ...choices, [item.index]: key });
                              tell('');
                            }}
                          />
                          {names[key]}
                        </span>
                        <pre>{!lines.length ? '（删除此段）' : lines.join('\n') || '（空行）'}</pre>
                      </label>
                    );
                  })}
                </fieldset>
              </>
            )}
            {ready && (
              <details open={!item} className="dc-resolved">
                <summary>合并后的文档 · {text.length.toLocaleString()} 字符</summary>
                <pre>{text}</pre>
              </details>
            )}
          </section>
        )}
      </div>
    </Modal>
  );
}
