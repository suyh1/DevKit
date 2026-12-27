import { useRef, useState, useMemo } from 'react';
import type { EditorView } from '@codemirror/view';
import { Download, FileUp } from 'lucide-react';
import { Modal } from '../project-components';
import { EditorBody } from './DocumentCode';
import SegmentedControl from '../SegmentedControl';
import { readText, saveText } from '../files';
import { readJsonPreview, jsonPointerSelection } from '../json-view-model';
import { useUpgrade } from './use-upgrade';
import { useDocuments } from './document-context';

const example = {
  base: '{\n  "id": 1,\n  "state": "open"\n}',
  target: '{\n  "id": 1,\n  "state": "closed"\n}',
  third: '{\n  "id": 2,\n  "state": "open"\n}',
  patch: '[\n  { "op": "replace", "path": "/state", "value": "closed" }\n]',
};
const names = { base: '源 JSON', target: '目标 JSON', third: '应用补丁的文档', patch: 'JSON Patch' };
type Key = keyof typeof names;
type Mode = 'generate' | 'apply';

export default function PatchPanel({
  current,
  path,
  pointer,
  close,
}: {
  current: string;
  path: string;
  pointer: string;
  close: () => void;
}) {
  const { width, copy } = useDocuments();
  const compact = width < 990;
  const [docs, setDocs] = useState({ base: current, target: current, third: current, patch: '' });
  const [files, setFiles] = useState<Partial<Record<Key, string>>>({});
  const [mode, setMode] = useState<Mode>('generate');
  const [part, setPart] = useState('patch');
  const [side, select] = useState<Key>('base');
  const [message, setMessage] = useState('');
  const [reading, setReading] = useState(false);
  const editors = useRef<Partial<Record<Key, EditorView | null>>>({});
  const { busy, output, error, run, clear } = useUpgrade('json');
  const apply = mode === 'apply';
  const selectedLine = useMemo(() => {
    if (!pointer) return;
    const root = readJsonPreview(current);
    if (root) return current.slice(0, jsonPointerSelection(root, pointer).start).split('\n').length;
  }, [current, pointer]);
  const keys: Key[] = apply ? ['patch', 'third'] : ['base', 'target', 'third'];
  const result = output && !apply ? JSON.parse(output) : undefined;
  const preview = apply || part === 'result';
  const data = apply ? output : result ? JSON.stringify(result[part], null, 2) : '';
  const title = apply ? '应用已有 JSON Patch' : '生成 JSON Patch 并在另一份文档预演';
  const label = preview ? '应用预演' : '生成的补丁';
  const filename =
    (files[preview ? 'third' : 'target']?.replace(/\.[^.]*$/, '') || '文档').slice(0, 120) +
    '-' +
    (preview ? '应用预演' : 'JSON-Patch') +
    '.json';
  function change(key: Key, value: string, name?: string) {
    setMessage('');
    clear();
    setDocs((d) => ({ ...d, [key]: value }));
    if (name !== undefined) setFiles((f) => ({ ...f, [key]: name }));
  }
  function locate(key: Key) {
    select(key);
    requestAnimationFrame(() => {
      const view = editors.current[key];
      if (!view) return;
      view.focus();
      view.dom.scrollIntoView({ block: 'nearest' });
    });
  }
  async function read(key: Key, file?: File) {
    if (!file) return;
    setReading(true);
    try {
      const result = await readText(file);
      change(key, result.text, file.name);
      locate(key);
    } catch (e) {
      clear((e as Error).message);
    } finally {
      setReading(false);
    }
  }
  async function save() {
    try {
      setMessage(await saveText(data, filename));
    } catch (e) {
      setMessage((e as Error).message);
    }
  }
  return (
    <Modal
      wide
      title={title}
      description={'当前路径 ' + path + ' · 仅预演，不写入外层文档'}
      close={close}
      closeLabel="关闭补丁面板"
      className="report-detail doc-patch"
      feedback={message}
      headerActions={
        <SegmentedControl
          label="补丁模式"
          value={mode}
          disabled={reading || busy}
          options={[
            { value: 'generate' as Mode, label: '生成补丁' },
            { value: 'apply' as Mode, label: '应用补丁' },
          ]}
          onChange={(v) => {
            if (v === 'apply' && result && !docs.patch) change('patch', JSON.stringify(result.patch, null, 2), '');
            setMode(v);
            setMessage('');
            clear();
            setPart('patch');
            select(v === 'apply' ? 'patch' : 'base');
          }}
        />
      }
      footer={
        <footer>
          {error && (
            <div className="rp-line rp-warn">
              <span role="alert">{error}</span>
              <button type="button" className="text-button" onClick={() => locate(apply ? 'patch' : 'base')}>
                返回{apply ? '补丁' : '源文档'}
              </button>
            </div>
          )}
          <button type="button" className="secondary-button" onClick={close}>
            关闭
          </button>
          {busy ? (
            <button type="button" className="secondary-button" onClick={() => clear()}>
              取消预演
            </button>
          ) : (
            <button
              type="button"
              className="pc-primary"
              disabled={reading}
              onClick={() => {
                setMessage('');
                run(apply ? docs.patch : docs.base, { target: docs.target, third: docs.third, patchMode: mode });
              }}
            >
              {apply ? '预演应用' : '生成并预演'}
            </button>
          )}
        </footer>
      }
    >
      <div className="rp-line patch-options">
        <button
          type="button"
          className="text-button"
          disabled={reading || busy}
          onClick={() => {
            clear();
            setFiles({});
            setDocs(example);
            setMessage('');
          }}
        >
          填入示例
        </button>
        {!!current && (
          <button className="text-button" type="button" disabled={reading || busy} onClick={() => change(side, current, '')}>
            当前输入填入{names[side]}
          </button>
        )}
        {pointer && <code>JSON Pointer　{pointer}</code>}
        <span className="rp-scope rp-end">每份文本最多 8 MB、2,000,000 字符</span>
      </div>
      {compact && (
        <SegmentedControl
          label="当前文档"
          value={side}
          onChange={locate}
          options={keys.map((key) => ({ value: key, label: names[key] }))}
        />
      )}
      <div className="patch-documents">
        {(Object.keys(names) as Key[]).map((key) => (
          <section
            key={key}
            className="report-card"
            hidden={!keys.includes(key) || (compact && key !== side)}
            onFocus={() => select(key)}
          >
            <header className="rp-line">
              <h3>{names[key]}</h3>
              {files[key] && <span>{files[key]}</span>}
              <label className="rp-end patch-file">
                <FileUp size={14} />
                读取文件
                <input
                  type="file"
                  className="sr-only"
                  aria-label={'读取' + names[key]}
                  accept=".json,.jsonpatch,.txt"
                  disabled={reading || busy}
                  onChange={(e) => {
                    void read(key, e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </header>
            <EditorBody
              className="patch-editor"
              hidden={compact && key !== side}
              language="json"
              label={names[key]}
              value={docs[key]}
              highlightLine={docs[key] === current ? selectedLine : undefined}
              onChange={(value) => change(key, value)}
              onReady={(view) => {
                editors.current[key] = view;
              }}
              readOnly={busy || reading}
            />
          </section>
        ))}
      </div>
      {output && (
        <section className="report-card patch-preview">
          <header className="rp-line">
            {apply ? (
              <h3>应用预演</h3>
            ) : (
              <SegmentedControl
                label="预演结果"
                value={part}
                onChange={setPart}
                options={[
                  { value: 'patch', label: '生成的补丁' },
                  { value: 'result', label: '应用预演' },
                ]}
              />
            )}
            <span>
              {preview ? files.third || '应用补丁的文档' : files.target || '目标 JSON'} · {label}
            </span>
            <button className="text-button rp-end" type="button" onClick={() => copy(data)}>
              复制{label}
            </button>
            <button type="button" className="secondary-button" onClick={save}>
              <Download size={14} />
              导出{label}
            </button>
          </header>
          <EditorBody className="patch-editor" label={label} language="json" value={data} readOnly />
        </section>
      )}
    </Modal>
  );
}
