import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff, KeyRound } from 'lucide-react';
import SegmentedControl from '../SegmentedControl';
import { TextInput, TextArea } from '../TextControl';
import FileChecksums from '../FileChecksums';
import { DocumentFrame } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import DocumentRail, { useDocumentRail } from './DocumentRail';
import { useDocuments } from './document-context';
import { useDisclosure } from './PrivateFields';
import DigestResult from './DigestResult';
import './digest.css';

export default function DigestDocuments() {
  const {
    task,
    busy,
    ready,
    width,
    headingActions,
    focusDocument,
    option,
    run,
    status,
    saveUndo,
    onEdit,
    maximized,
  } = useDocuments();
  const sign = task.toolId === 'hmac';
  const { input, options: o } = task;
  const [files, setFiles] = useState(false);
  const [initial, setInitial] = useState<'source' | 'manifest'>();
  const [expected, change] = useState('');
  const keyRoot = useRef<HTMLElement>(null);
  const [visible, toggle] = useDisclosure(keyRoot, 0);
  const missing = sign && !o.key && !!task.error && task.error.includes('密钥');
  const bytes = useMemo(() => new TextEncoder().encode(input).byteLength, [input]);
  const rail = useDocumentRail('摘要与核对', !sign && width >= 1150);
  const tabsRef = useRef<HTMLDivElement>(null);
  const modes = (
    <div ref={tabsRef}>
      <SegmentedControl
        label="摘要来源"
        value={files ? 'files' : 'text'}
        disabled={busy}
        options={[
          { value: 'text', label: '文本' },
          { value: 'files', label: '文件与清单' },
        ]}
        onChange={(mode) => {
          setInitial(undefined);
          setFiles(mode === 'files');
          requestAnimationFrame(() =>
            tabsRef.current?.querySelector<HTMLElement>('button[value=' + mode + ']')?.focus(),
          );
        }}
      />
    </div>
  );
  useLayoutEffect(() => {
    if (missing)
      requestAnimationFrame(() => keyRoot.current?.querySelector<HTMLElement>('input,textarea')?.focus());
  }, [missing, task.revision, task.error]);
  const algorithms = ['SHA-256', 'SHA-384', 'SHA-512'];
  if (!sign) algorithms.push('SHA-1');
  function review() {
    const check = document.querySelector<HTMLInputElement>('.task-pane:not([hidden]) .digest-check input');
    if (check) check.focus();
  }
  const totals = (
    <span>
      {input.length.toLocaleString()} 字符 · {bytes.toLocaleString()} 字节 · UTF-8
    </span>
  );
  const settings = (
    <>
      {!sign && modes}
      <label>
        算法
        <select
          aria-label="摘要算法"
          disabled={busy}
          value={o.algorithm}
          onChange={(event) => option({ algorithm: event.target.value })}
        >
          {algorithms.map((key) => (
            <option key={key} value={key}>
              {key}
              {key === 'SHA-1' ? '（兼容用途）' : ''}
            </option>
          ))}
        </select>
      </label>
      {sign && (
        <SegmentedControl
          label="签名编码"
          disabled={busy}
          value={o.format}
          options={[
            { value: 'hex', label: 'HEX' },
            { value: 'base64', label: 'Base64' },
          ]}
          onChange={(format) => option({ format })}
        />
      )}
    </>
  );
  const alternative = !visible && /[\r\n]/.test(o.key ?? '');
  return (
    <>
      {!files && (
        <DocumentFrame
          inputLabel={sign ? '签名消息' : '原文'}
          outputLabel={ready ? '核对结果' : sign ? '计算签名' : '计算摘要'}
          inlineRun={sign}
          inlineError={missing}
          settings={settings}
          commands={
            sign ? (
              <span className="digest-notice">示例仅载入消息</span>
            ) : (
              rail.opener
            )
          }
          sidePanel={
            rail.expanded ? (
              <DocumentRail rail={rail}>
                <section>
                  <h3>常用操作</h3>
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => {
                      setInitial('source');
                      setFiles(true);
                    }}
                  >
                    文件校验
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => {
                      setInitial('manifest');
                      setFiles(true);
                    }}
                  >
                    清单核对
                  </button>
                  <button type="button" className="text-button" disabled={!ready} onClick={review}>
                    修改期望值
                  </button>
                </section>
              </DocumentRail>
            ) : undefined
          }
          footer={
            sign ? (
              <>
                <button type="button" onClick={() => focusDocument('input')}>
                  签名消息
                </button>
                {ready && (
                  <button type="button" onClick={() => focusDocument('output')}>
                    签名与核对
                  </button>
                )}
              </>
            ) : undefined
          }
        >
          <div className="digest-sources" data-split={sign && !maximized}>
            {sign && !maximized && (
              <section ref={keyRoot} className="report-card signature-key field-key">
                <div className="rp-line">
                  <KeyRound size={17} />
                  <h2>UTF-8 密钥</h2>
                  <button type="button" className="text-button rp-end" aria-pressed={visible} onClick={toggle}>
                    {visible ? <EyeOff size={15} /> : <Eye size={15} />}
                    {visible ? '隐藏密钥' : '显示密钥'}
                  </button>
                </div>
                {visible ? (
                  <TextArea
                    aria-label="UTF-8 密钥"
                    rows={1}
                    autoComplete="off"
                    spellCheck={false}
                    value={o.key}
                    readOnly={busy}
                    aria-invalid={missing}
                    onChange={(event) => option({ key: event.target.value })}
                  />
                ) : (
                  <TextInput
                    type="password"
                    aria-label="UTF-8 密钥"
                    placeholder="输入密钥"
                    autoComplete="off"
                    spellCheck={false}
                    value={o.key}
                    readOnly={busy || alternative}
                    aria-invalid={missing}
                    onPaste={(e) => {
                      const text = e.clipboardData.getData('text/plain');
                      if (!busy && /[\r\n]/.test(text)) {
                        e.preventDefault();
                        const el = e.currentTarget;
                        option({
                          key: alternative
                            ? text
                            : o.key.slice(0, el.selectionStart ?? 0) + text + o.key.slice(el.selectionEnd ?? 0),
                        });
                      }
                    }}
                    onChange={(e) => {
                      if (!alternative) option({ key: e.target.value });
                    }}
                  />
                )}
                {missing && <span role="alert">{task.error}</span>}
                {alternative && (
                  <small>
                    多行密钥已隐藏。显示后可逐行编辑。
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy}
                      onClick={() => option({ key: '' })}
                    >
                      清除密钥
                    </button>
                  </small>
                )}
                {o.key && o.key !== o.key.trim() && <small>首尾空白将原样参与计算。</small>}
                <small>密钥仅保留在内存中，工作区默认排除此任务。</small>
              </section>
            )}
            <DocumentCode
              side="input"
              title={sign ? '待签名消息' : 'UTF-8 文本'}
              label={sign ? '待签名消息' : '待计算摘要的文本'}
              preserveLineEndings
              language="text"
              extraClass="digest-message"
              actions={!sign && totals}
              footer={
                sign ? (
                  <>
                    {totals}
                    <div className="rp-line rp-end">
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => {
                          saveUndo();
                          onEdit({ input: '', fileName: undefined, encoding: undefined });
                        }}
                      >
                        清空
                      </button>
                      {task.status !== 'idle' && !missing && status}
                      {run}
                    </div>
                  </>
                ) : (
                  <span>{input.split(/\r\n?|\n/).length} 行</span>
                )
              }
            />
          </div>
          {ready && !maximized && <DigestResult expected={expected} change={change} />}
        </DocumentFrame>
      )}
      {!sign && (
        <FileChecksums active={files} initial={initial} modes={modes} headingActions={headingActions} />
      )}
    </>
  );
}
