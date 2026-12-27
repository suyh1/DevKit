import { useState } from 'react';
import { ArrowLeftRight, Download, FileUp } from 'lucide-react';
import { Modal } from '../project-components';
import { readText, saveText } from '../files';
import SegmentedControl from '../SegmentedControl';
import { useUpgrade } from './use-upgrade';
import { useDocuments } from './document-context';
import { EditorBody } from './DocumentCode';

type Source = 'yaml' | 'toml';
const example = {
  yaml: 'name: DevKit\nport: 1420\nplatforms:\n  - Windows\n  - Linux',
  toml: 'name = "DevKit"\nport = 1420\nplatforms = ["Windows", "Linux"]',
};
export default function TomlDialog({ close }: { close: () => void }) {
  const { width, task, wrap, copy } = useDocuments();
  const [source, setSource] = useState<Source>(task.options.mode === 'toml-yaml' ? 'toml' : 'yaml');
  const target = source === 'yaml' ? 'toml' : 'yaml';
  const [drafts, store] = useState<Partial<Record<Source, { text: string; file?: string }>>>(() =>
    task.options.mode.startsWith(source) ? { [source]: { text: task.input, file: task.fileName } } : {},
  );
  const draft = drafts[source] ?? { text: '' };
  const [message, notice] = useState('');
  const [reading, read] = useState(false);
  const [side, choose] = useState('input');
  const compact = width < 800;
  const { output, error, clear, busy, run } = useUpgrade('yaml');
  function update(text: string, file?: string) {
    store({ ...drafts, [source]: { text, file } });
    clear();
    notice('');
    choose('input');
  }
  async function load(file: File) {
    read(true);
    try {
      update((await readText(file)).text, file.name);
    } catch (e) {
      notice((e as Error).message);
    } finally {
      read(false);
    }
  }
  function swap() {
    if (!drafts[target] && output) store({ ...drafts, [target]: { text: output } });
    clear();
    notice('');
    setSource(target);
    choose('input');
  }
  const from = source.toUpperCase(),
    to = target.toUpperCase();
  const save = async () => {
    try {
      notice(await saveText(output, 'config.' + target));
    } catch (e) {
      notice((e as Error).message);
    }
  };
  return (
    <Modal
      title="YAML ↔ TOML"
      description="独立转换，关闭后原文和结果保持不变。"
      wide
      className="doc-patch report-detail toml-dialog"
      closeLabel="关闭独立转换"
      close={close}
      footer={
        <footer>
          {error ? (
            <span className="task-error" role="alert">
              {error}
            </span>
          ) : (
            <span role="status">{message}</span>
          )}
          <button className="secondary-button" onClick={close}>
            关闭
          </button>
          {busy ? (
            <button className="secondary-button" onClick={() => clear()}>
              取消转换
            </button>
          ) : (
            <button
              className="run-button"
              disabled={reading}
              onClick={() => {
                notice('');
                choose('output');
                run(draft.text, { direction: source + '-' + target });
              }}
            >
              转为 {to}
            </button>
          )}
        </footer>
      }
    >
      <div className="rp-line patch-options">
        <strong>{from}</strong>
        <button
          type="button"
          className="secondary-button"
          onClick={swap}
          disabled={busy || reading}
          aria-label="交换独立转换方向"
        >
          <ArrowLeftRight size={15} />
        </button>
        <strong>{to}</strong>
        <button className="text-button" disabled={busy || reading} onClick={() => update(example[source])}>
          填入示例
        </button>
        <span className="rp-end rp-scope">源配置最多 8 MB、2,000,000 字符</span>
      </div>
      {compact && output && (
        <SegmentedControl
          label="转换文档"
          value={side}
          onChange={choose}
          options={[
            { value: 'input', label: from + ' 原文' },
            { value: 'output', label: to + ' 结果' },
          ]}
        />
      )}
      <div className="patch-documents">
        <section className="report-card" hidden={compact && !!output && side !== 'input'}>
          <header className="rp-line">
            <h3>源配置 · {from}</h3>
            {draft.file && <span title={draft.file}>{draft.file}</span>}
            <label className="patch-file rp-end">
              <FileUp size={14} />
              读取 {from}
              <input
                className="sr-only"
                type="file"
                aria-label={'读取源配置 ' + from}
                disabled={busy || reading}
                accept={source === 'yaml' ? '.yaml,.yml,.txt' : '.toml,.txt'}
                onChange={(event) => {
                  const f = event.target.files?.[0];
                  event.target.value = '';
                  if (f) void load(f);
                }}
              />
            </label>
          </header>
          <EditorBody
            className="patch-editor"
            hidden={compact && !!output && side !== 'input'}
            label={from + ' 源配置'}
            language={source}
            wrap={wrap}
            value={draft.text}
            readOnly={busy || reading}
            onChange={(text) => update(text)}
          />
        </section>
        {output && (
          <section className="report-card" hidden={compact && side !== 'output'}>
            <header className="rp-line">
              <h3>结果 · {to}</h3>
              <button className="text-button rp-end" onClick={() => copy(output)}>
                复制结果
              </button>
              <button className="secondary-button" onClick={() => void save()}>
                <Download size={14} />
                导出 {to}
              </button>
            </header>
            <EditorBody
              className="patch-editor"
              hidden={compact && side !== 'output'}
              label={to + ' 转换结果'}
              language={target}
              value={output}
              wrap={wrap}
              readOnly
            />
          </section>
        )}
      </div>
    </Modal>
  );
}
