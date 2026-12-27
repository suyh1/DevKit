import { toolClient } from '../tool-clients';
import { toolWorkerUrl } from '../tool-plugins';
import { localEntry } from '../../shared/workspace-plugins.mjs';
import { useOfficialPlugins } from '../official-plugins';
import FloatingDetails from '../FloatingDetails';
import { TextArea, TextInput } from '../TextControl';
import { useEffect, useRef, useState } from 'react';
import { FileCode2, Play } from 'lucide-react';
import CodeEditor, { type EditorLanguage } from '../CodeEditor';
import LocalFilePicker from '../LocalFilePicker';
import SegmentedControl from '../SegmentedControl';
import { saveText, readText } from '../files';
import { copyText } from '../motion-primitives';
import { clampValues } from './upgrades';
import type { Opt } from './tabular';
const modeNames: Record<string, string> = {
  patchMode: '补丁模式',
  unit: '单位',
  direction: '转换方向',
  style: '代码风格',
  dialect: '方言',
};
const choiceNames: Record<string, string> = {
  generate: '生成并预演',
  apply: '应用已有补丁',
  'yaml-toml': 'YAML → TOML',
  'toml-yaml': 'TOML → YAML',
};
const specs: Record<
  string,
  { title: string; sample: string; options: Opt; labels: Record<string, string | string[]>; ext: string }
> = {
  json: {
    title: '生成 JSON Patch 并在另一份文档预演',
    sample: '{\n  "id": 1,\n  "state": "open"\n}',
    options: { patchMode: 'generate', target: '{\n  "id": 1,\n  "state": "closed"\n}', third: '{\n  "id": 2,\n  "state": "open"\n}' },
    labels: { patchMode: ['generate', 'apply'], target: '目标 JSON', third: '应用补丁的文档' },
    ext: 'json',
  },
  yaml: {
    title: 'YAML ↔ TOML',
    sample: 'app:\n  name: DevKit\n  ports: [8080, 8081]',
    options: { direction: 'yaml-toml' },
    labels: { direction: ['yaml-toml', 'toml-yaml'] },
    ext: 'txt',
  },
  uuid: { title: '生成或解析 UUID v7', sample: '5', options: {}, labels: {}, ext: 'txt' },
  'css-unit': {
    title: '响应字号 clamp()',
    sample: '',
    options: { fromWidth: '320', toWidth: '1280', fromSize: '14', toSize: '22' },
    labels: {
      fromWidth: '最小视口 px',
      toWidth: '最大视口 px',
      fromSize: '起始字号 px',
      toSize: '结束字号 px',
    },
    ext: 'css',
  },

};
function DocumentInput({ label, value, onChange, language, mounted }: {
  label: string; value: string; onChange: (value: string) => void; language: EditorLanguage; mounted: boolean;
}) {
  return <section className="upgrade-document" aria-label={label}>
    <header><FileCode2 size={15} aria-hidden="true" />{label}</header>
    {mounted && <CodeEditor language={language} label={label} value={value} onChange={onChange} wrap />}
  </section>;
}

function inputLanguage(id: string, source: string, direction: string): EditorLanguage {
  if (id === 'json' || (id === 'sql' && /^\s*[\[{]/.test(source))) return 'json';
  if (id === 'yaml') return direction === 'yaml-toml' ? 'yaml' : 'toml';
  return 'text';
}

export default function UpgradePanel({ id, current }: { id: string; current?: string }) {
  const plugins = useOfficialPlugins();
  const extra = toolClient(id)?.extra;
  const spec = extra ?? specs[id];
  const [source, setSource] = useState(''),
    [o, options] = useState<Opt>({}),
    [result, setResult] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [savedReport, setSavedReport] = useState('');
  const [width, resize] = useState(768);
  const worker = useRef<Worker | null>(null);
  const [opened, setOpened] = useState(false);
  useEffect(() => () => worker.current?.terminate(), []);
  if (!spec) return null;
  const opts = { ...spec.options, ...o };
  const applyPatch = id === 'json' && opts.patchMode === 'apply';
  const documents = id === 'json';
  const sourceLabel = id === 'json' ? (applyPatch ? 'JSON Patch' : '源 JSON')
    : extra?.sourceLabel ?? '输入内容';
  const sourceLanguage = inputLanguage(id, source, opts.direction);
  const codeSource = documents || id === 'yaml';
  function clear() {
    worker.current?.terminate();
    worker.current = null;
    setBusy(false);
    setResult('');
    setError('');
  }
  function updateSource(value: string) {
    clear();
    setSource(value);
  }
  function updateOption(key: string, value: string) {
    clear();
    options({ ...o, [key]: value });
  }
  function run() {
    clear();
    setBusy(true);
    const url = extra && toolWorkerUrl(id,plugins);
    const w = url ? new Worker(url, { type:'module' }) : new Worker(new URL('./upgrade.worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    const stop = () => {
      w.terminate();
      setBusy(false);
    };
    const timer = setTimeout(() => {
      if (worker.current === w) {
        stop();
        setError('处理超时');
      }
    }, 12000);
    w.onmessage = (e) => {
      clearTimeout(timer);
      if (e.data.error) setError(e.data.error);
      else setResult(e.data.output);
      stop();
    };
    w.onerror = () => {
      clearTimeout(timer);
      stop();
      setError('处理模块加载失败');
    };
    w.postMessage({ id: localEntry(id), input: source, options: opts, operation: extra?.operation });
  }
  const ready = !!result;
  const output = result;
  let size = 0;
  if (id === 'css-unit')
    try {
      const c = clampValues(opts);
      size = Math.max(Math.min(c.a, c.b), Math.min(Math.max(c.a, c.b), c.intercept + c.slope * width));
    } catch {
      /* invalid fields */
    }
  return (
    <FloatingDetails className="analysis-file upgrade-workbench" data-upgrade={id}
      onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
      <summary>{spec.title}</summary>
      <div className="upgrade-tools">
        {id === 'json' && <SegmentedControl label="补丁模式" value={opts.patchMode}
          options={['generate', 'apply'].map(value => ({ value, label: choiceNames[value] }))}
          onChange={value => updateOption('patchMode', value)} />}
        <div className="analysis-actions">
          <button
            className="secondary-button"
            onClick={() => {
              clear();
              setSource(applyPatch ? '[\n  { "op": "replace", "path": "/state", "value": "closed" }\n]' : spec.sample);
              options(applyPatch ? { ...spec.options, patchMode: 'apply' } : { ...spec.options });
            }}
          >
            填入示例
          </button>
          {!!current?.trim() && id !== 'css-unit' && (
            <button
              className="secondary-button"
              onClick={() => updateSource(current)}
            >
              使用当前输入
            </button>
          )}
          {id !== 'css-unit' && (
            <LocalFilePicker
              label="读取文件"
              onFiles={async ([file]) => {
                try {
                  const r = await readText(file);
                  updateSource(r.text);
                } catch (err) {
                  setError(String(err));
                }
              }}
            />
          )}
        </div>
      </div>
      {id !== 'css-unit' && <div className="upgrade-documents">
        {codeSource ? <DocumentInput label={sourceLabel} language={sourceLanguage} mounted={opened}
          value={source} onChange={updateSource} />
          : <label>{sourceLabel}<TextArea rows={4} value={source} onChange={e => updateSource(e.target.value)} /></label>}
        {documents && Object.entries(spec.labels).map(([key, label]) => typeof label === 'string' && !(applyPatch && key === 'target') &&
          <DocumentInput key={key} label={label} value={opts[key]} language={sourceLanguage} mounted={opened}
            onChange={value => updateOption(key, value)} />)}
      </div>}
      {!documents && Object.keys(spec.labels).length > 0 && <div className="analysis-fields upgrade-options">
        {Object.entries(spec.labels)
          .map(([k, label]) =>
            Array.isArray(label) ? (
              <div className="file-format" key={k}>
                <span>{modeNames[k]}</span>
                <SegmentedControl
                  label={modeNames[k]}
                  value={opts[k]}
                  options={label.map((value) => ({ value, label: choiceNames[value] ?? value }))}
                  onChange={value => updateOption(k, value)}
                />
              </div>
            ) : (
              <label key={k}>
                {label}
                {extra?.multiline
                  ? <TextArea rows={2} value={opts[k]} onChange={event => updateOption(k, event.target.value)} />
                  : <TextInput value={opts[k]} onChange={event => updateOption(k, event.target.value)} />}
              </label>
            ),
          )}
      </div>}
      {id === 'css-unit' && (
        <label>
          预览视口 {width}px
          <input type="range" min={Math.min(200, Number(opts.fromWidth) || 200)} max={Math.max(2000, Number(opts.toWidth) || 2000)} value={width} onChange={(e) => resize(+e.target.value)} />
          <span>
            <button type="button" className="text-button" disabled={!(Number(opts.fromWidth) > 0)} onClick={() => resize(Number(opts.fromWidth))}>起始宽度</button>
            <button type="button" className="text-button" disabled={!(Number(opts.toWidth) > 0)} onClick={() => resize(Number(opts.toWidth))}>结束宽度</button>
          </span>
          <span style={{ fontSize: Math.min(96, size) }}>响应式字号 {size.toFixed(2)}px</span>{size > 96 && <small>仅预览限制为 96px，导出使用计算值。</small>}
        </label>
      )}
      <button className="run-button upgrade-run" disabled={busy} onClick={run}>
        <Play size={14} aria-hidden="true" />
        {busy ? '处理中…' : '运行'}
      </button>
      {error && <p role="alert">{error}</p>}
      {savedReport && <p role="status">{savedReport}</p>}
      {result && (
        <>
          <pre>{output}</pre>
          <div className="analysis-actions">
            <button disabled={!ready} onClick={() => void copyText(output).catch(() => setError('复制失败'))}>
              复制结果
            </button>
            <button
              disabled={!ready}
              onClick={() =>
                void saveText(output, id + '-result.' + spec.ext).then(setSavedReport).catch((e) => setError(String(e)))
              }
            >
              导出结果
            </button>
          </div>
        </>
      )}
    </FloatingDetails>
  );
}
