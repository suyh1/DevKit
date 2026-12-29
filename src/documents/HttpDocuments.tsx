import { useState } from 'react';
import { useConfirmation } from '../Confirmation';
import { savedHttpConfig } from '../http-model';
import { ArrowRight } from 'lucide-react';
import { Modal } from '../project-components';
import HttpRequestInput from '../HttpRequestInput';
import SegmentedControl from '../SegmentedControl';
import { DocumentPair, DocumentFrame } from './DocumentFrame';
import { useDocuments } from './document-context';
import DocumentCode, { EditorBody } from './DocumentCode';
import { useUpgrade } from './use-upgrade';
import { TrialSource, TrialOutput, useTrialSource } from './TrialCode';
import './http-documents.css';

const styles = [
  { value: 'fetch', label: 'Fetch' },
  { value: 'axios', label: 'Axios' },
];
const sample = [
  "curl -X POST 'https://example.org/orders'",
  "  -H 'Content-Type: application/json'",
  '  --data-raw \'{"id":1}\'',
].join(' \\\n');

function CurlDialog({ close }: { close: () => void }) {
  const { task, edit, invalidDraft } = useDocuments();
  const [style, setStyle] = useState(task.options.style === 'axios' ? 'axios' : 'fetch');
  const { run, busy, error, clear, output } = useUpgrade('http-code');
  const source = useTrialSource(clear);
  const label = style === 'axios' ? 'Axios' : 'Fetch';
  const separator = output.indexOf('\n\n');
  const code = separator > 0 ? output.slice(separator + 2) : '';
  const maskHeaders = task.options.maskHeaders || 'off';
  function generate() {
    if (!source.loading && !busy) run(source.text, { style, maskHeaders });
  }
  function apply() {
    if (separator <= 0 || invalidDraft) return;
    // Only the explicit import replaces the request. Keep the unmasked original
    // in its draft so switching code style never edits the actual credentials.
    edit({ input: output.slice(0, separator), fileName: '', encoding: '', options: { ...task.options, style } }, true);
    close();
  }
  return (
    <Modal
      title="从 POSIX cURL 导入"
      description="只解析一条命令。不执行命令、不发送请求。"
      wide
      className="report-detail doc-patch curl-dialog"
      closeLabel="关闭 cURL 导入"
      close={close}
      footer={
        <footer>
          {error ? (
            <span className="task-error" role="alert">
              {error}
            </span>
          ) : (
            <span role="status">
              {maskHeaders === 'on' ? '预览已遮盖常用认证头，导入草稿将保留原值。' : '导入会替换当前请求，可撤销。'}
            </span>
          )}
          <button type="button" className="secondary-button" onClick={close}>
            取消
          </button>
          {busy ? (
            <button type="button" className="secondary-button" onClick={() => clear()}>
              停止生成
            </button>
          ) : (
            <button
              type="button"
              className={code ? 'secondary-button' : 'run-button'}
              onClick={generate}
              disabled={source.loading}
            >
              生成预览
            </button>
          )}
          {code && (
            <button type="button" className="run-button" onClick={apply} disabled={invalidDraft}>
              导入到请求表单
            </button>
          )}
        </footer>
      }
    >
      <div
        className="curl-view"
        data-local-run
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            generate();
          }
        }}
      >
        <div className="rp-line">
          <b>POSIX cURL</b>
          <ArrowRight size={14} aria-hidden />
          <SegmentedControl
            label="预览代码风格"
            options={styles}
            disabled={busy}
            value={style}
            onChange={(v) => {
              if (v !== style) {
                clear();
                setStyle(v);
              }
            }}
          />
        </div>
        <DocumentPair className="curl-pair">
          <TrialSource
            source={source}
            title="命令文本"
            sample={sample}
            busy={busy}
            label="读取命令文本"
            language="shell"
            accept=".txt,.sh,.curl"
          />
          <TrialOutput
            key={style + Boolean(code)}
            localFeedback
            language="javascript"
            title={label + ' 代码预览'}
            output={code}
            name={'request-' + style + '.js'}
          />
        </DocumentPair>
      </div>
    </Modal>
  );
}

export default function HttpDocuments() {
  const { task, ready, busy, onEdit, onDebug, onNotice, wrap, tabSize, onValidityChange, invalidDraft, attach, option, maximized } =
    useDocuments();
  const confirm = useConfirmation();
  async function handoff() {
    if (!onDebug) return;
    let stripped = false;
    if (!(await confirm({
      title: '在 HTTP 调试中打开草稿？',
      detail: '完整草稿将保留网址、请求头和正文原值。精简草稿会移除常见认证头、敏感查询参数与正文，请另行核对自定义字段。两种方式都不会发送请求。',
      confirm: '保留原值打开', cancel: '取消',
      alternative: { label: '移除敏感内容后打开', choose: () => { stripped = true; } },
    }))) return;
    try { onDebug(stripped ? savedHttpConfig(task.input, false) : task.input); }
    catch (error) { onNotice(String(error), 'error'); }
  }
  const [dialog, setDialog] = useState(false);
  const style = task.options.style || 'fetch';
  const masked = task.options.maskHeaders === 'on';
  const curl = style === 'curl';
  const canHandoff = !!task.input && !busy && !invalidDraft;
  const title = curl ? 'POSIX shell' : style === 'axios' ? 'JavaScript · Axios' : 'JavaScript · Fetch';
  function change(key: string, value: string) {
    if (task.options[key] !== value) option({ [key]: value }, ready && !invalidDraft);
  }
  return (
    <>
      <DocumentFrame
        accept=".json,.txt"
        inputLabel="编辑请求"
        outputLabel="查看代码"
        hidePrevious
        settings={
          <>
            <SegmentedControl
              label="代码风格"
              value={style}
              options={[...styles, { value: 'curl', label: 'cURL' }]}
              disabled={busy}
              onChange={(v) => change('style', v)}
            />
            <label>
              常用认证头
              <select
                aria-label="常用认证头"
                value={masked ? 'on' : 'off'}
                disabled={busy}
                onChange={(e) => change('maskHeaders', e.target.value)}
              >
                <option value="off">保留原值</option>
                <option value="on">遮盖</option>
              </select>
            </label>
          </>
        }
        help={
          <>
            <p>只生成代码。GET 与 HEAD 不携带正文。切换方法后可在原表单切回继续编辑。</p>
            <p>
              遮盖仅适用于生成代码中的 Authorization、Proxy-Authorization、Cookie、X-API-Key 和 X-Auth-Token。网址、正文、配置
              JSON 和调试草稿保留原值。
            </p>
          </>
        }
      >
        <DocumentPair initialRatio={45} minWidth={810} className="http-code-pair">
          <DocumentCode
            side="input"
            title="请求草稿"
            extraClass="http-code-source"
            footer={<span>{invalidDraft ? '请求头需修正' : '配置 JSON 与表单同步'}</span>}
            body={
              <div data-block-run={invalidDraft}>
                <HttpRequestInput
                  advanced
                  generator={{
                    editor: EditorBody,
                    importCurl: (
                      <button
                        className="text-button"
                        type="button"
                        disabled={busy || invalidDraft}
                        onClick={() => setDialog(true)}
                      >
                        导入 cURL
                      </button>
                    ),
                    onReady: (view) => attach('input', view),
                  }}
                  value={task.input}
                  disabled={busy}
                  onChange={(input) => onEdit({ input })}
                  onValidityChange={onValidityChange}
                  wrap={wrap}
                  tabSize={tabSize}
                />
              </div>
            }
          />
          <DocumentCode
            side="output"
            title={title}
            language={curl ? 'shell' : 'javascript'}
            value={ready ? task.output : ''}
            copyLabel="复制代码"
            placeholder="生成后在这里查看请求代码"
            footer={
              <>
                <span>未发送请求{masked ? ' · 仅代码遮盖常用认证头' : ''}</span>
                {onDebug && (
                  <button
                    className="secondary-button rp-end"
                    type="button"
                    disabled={!canHandoff}
                    onClick={() => void handoff()}
                  >
                    <ArrowRight size={14} />
                    打开 HTTP 调试{masked ? '（含原值）' : ''}
                  </button>
                )}
              </>
            }
          />
        </DocumentPair>
        {maximized === undefined && task.status === 'stale' && (
          <p className="rp-scope" role="status">
            请求已更新，请重新生成代码。
          </p>
        )}
      </DocumentFrame>
      {dialog && <CurlDialog close={() => setDialog(false)} />}
    </>
  );
}
