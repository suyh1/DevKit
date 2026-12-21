import { base64File } from '../base64-file';
import { toolClient } from '../tool-clients';
import { toolWorkerUrl } from '../tool-plugins';
import { localEntry } from '../../shared/workspace-plugins.mjs';
import { useOfficialPlugins } from '../official-plugins';
import FloatingDetails from '../FloatingDetails';
import { TextArea, TextInput } from '../TextControl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FileCode2, Play } from 'lucide-react';
import CodeEditor, { type EditorLanguage } from '../CodeEditor';
import LocalFilePicker from '../LocalFilePicker';
import { SurfaceLight } from '../SurfaceEffects';
import { MotionButton } from '../Motion';
import SegmentedControl from '../SegmentedControl';
import { saveText, readText, saveBlob } from '../files';
import { copyText } from '../motion-primitives';
import { clampValues, type MergeBlock } from './upgrades';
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
  diff: {
    title: '三方合并',
    sample: '甲\n本地修改\n尾',
    options: { base: '甲\n原文\n尾', target: '甲\n对方修改\n尾' },
    labels: { base: '共同祖先', target: '对方版本' },
    ext: 'txt',
  },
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
  sql: {
    title: '从 CSV / JSON 生成批量 INSERT',
    sample: '[{"id":"001","note":null},{"id":"002","note":""}]',
    options: { table: 'orders', columns: '', nullMarker: '\\N', dialect: 'postgresql', batch: '100' },
    labels: {
      table: '目标表',
      columns: '选取字段（留空使用全部）',
      nullMarker: 'CSV 空值标记（区分空字符串）',
      dialect: ['postgresql', 'mysql', 'sqlite'],
      batch: '每批行数',
    },
    ext: 'sql',
  },
  'http-code': {
    title: '从 POSIX cURL 导入',
    sample:
      "curl -X POST 'https://example.org/orders' -H 'Content-Type: application/json' --data-raw '{\"id\":1}'",
    options: { style: 'fetch' },
    labels: { style: ['fetch', 'axios'] },
    ext: 'txt',
  },
  timestamp: {
    title: '比较两个时刻或相邻记录',
    sample: '2026-01-01T00:00:00Z\n2026-01-02T03:00:00Z',
    options: { unit: 'ms' },
    labels: { unit: ['ms', 's'] },
    ext: 'csv',
  },
  cron: {
    title: '按 IANA 时区预览',
    sample: '30 1 * * *',
    options: { zone: 'America/New_York', start: '2026-10-31T00:00:00Z', count: '5' },
    labels: { zone: '目标时区', start: '起始 ISO 时刻', count: '次数' },
    ext: 'csv',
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
export function Base64Files() {
  const [value, setValue] = useState(''),
    [name, setName] = useState('decoded.bin'),
    [error, setError] = useState(''),
    [savedFile, setSavedFile] = useState(''),
    [dataUrl, asUrl] = useState(true);
  const seq = useRef(0);
  async function encode(file?: File) {
    const run = ++seq.current;
    if (!file) return;
    try {
      if (file.size > 16_000_000) throw Error('文件上限 16 MB');
      const r = new FileReader();
      const data = await new Promise<string>((ok, no) => {
        r.onload = () => ok(String(r.result));
        r.onerror = () => no(Error('文件读取失败'));
        r.readAsDataURL(file);
      });
      if (seq.current !== run) return;
      setValue(dataUrl ? data : data.slice(data.indexOf(',') + 1));
      setSavedFile('');
      setName(file.name);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function restore() {
    setSavedFile('');
    try {
      setSavedFile(await saveBlob(base64File(value), name || 'decoded.bin'));
      setError('');
    } catch (e) {
      setError('无法恢复：' + (e as Error).message);
    }
  }
  return (
    <FloatingDetails className="analysis-file" data-upgrade="base64">
      <summary>文件与 Base64 / Data URL 互转</summary>
      <label>
        <input className="form-check" type="checkbox" checked={dataUrl} onChange={(e) => asUrl(e.target.checked)} />
        编码时附带 Data URL
      </label>
      <div className="file-source">
        <LocalFilePicker label="编码文件" hint="也可拖入文件 · 最大 16 MB" onFiles={(files) => void encode(files[0])} />
        {!value && !error && <SurfaceLight />}
      </div>
      {value.length > 100_000 && <p role="status">仅预览前 4096 字符，复制与还原使用全部 {value.length} 字符。
        <MotionButton className="text-button" onClick={() => { seq.current++; setValue(''); setSavedFile(''); setError(''); }}>清空后重新粘贴</MotionButton></p>}
      <TextArea
        readOnly={value.length > 100_000}
        aria-label="文件 Base64"
        rows={5}
        value={value.length > 100_000 ? value.slice(0, 4096) : value}
        onChange={(e) => {
          seq.current++;
          setSavedFile(''); setError('');
          setValue(e.target.value);
        }}
      />
      <label>
        恢复文件名
        <TextInput value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="analysis-actions">
        <MotionButton className="secondary-button" disabled={!value} onClick={() => void copyText(value).catch(() => setError('复制失败'))}>复制编码</MotionButton>
        <MotionButton className="secondary-button" onClick={() => void restore()}>还原并保存</MotionButton>
      </div>
      {error && <p role="alert">{error}</p>}
      {savedFile && <p role="status">{savedFile}</p>}
    </FloatingDetails>
  );
}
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
  if (id === 'http-code') return 'shell';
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
  const [chosen, choose] = useState<Record<number, 'a' | 'b' | 'o'>>({}),
    [width, resize] = useState(768);
  const worker = useRef<Worker | null>(null);
  const [opened, setOpened] = useState(false);
  useEffect(() => () => worker.current?.terminate(), []);
  const blocks = useMemo<MergeBlock[]>(() => result && id === 'diff' ? JSON.parse(result) : [], [id, result]);
  if (!spec) return null;
  const opts = { ...spec.options, ...o };
  const applyPatch = id === 'json' && opts.patchMode === 'apply';
  const documents = id === 'json' || id === 'diff';
  const sourceLabel = id === 'json' ? (applyPatch ? 'JSON Patch' : '源 JSON') : id === 'diff' ? '本地版本'
    : extra?.sourceLabel ?? '输入内容';
  const sourceLanguage = inputLanguage(id, source, opts.direction);
  const codeSource = documents || ['sql', 'yaml', 'http-code'].includes(id);
  const scalarSource = id === 'cron';
  function clear() {
    worker.current?.terminate();
    worker.current = null;
    setBusy(false);
    setResult('');
    setError('');
    choose({});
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
  const ready = !!result && blocks.every((b, i) => !b.conflict || !!chosen[i]);
  const output =
    id === 'diff'
      ? blocks.flatMap((b, i) => b.ok ?? (chosen[i] ? b.conflict![chosen[i]] : [])).join('\n')
      : result;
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
          : <label>{sourceLabel}{scalarSource
            ? <TextInput value={source} onChange={e => updateSource(e.target.value)} />
            : <TextArea rows={4} value={source} onChange={e => updateSource(e.target.value)} />}</label>}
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
      {blocks.map(
        (b, i) =>
          b.conflict && (
            <fieldset key={i}>
              <legend>冲突 {i + 1}</legend>
              {(['o', 'a', 'b'] as const).map((k) => (
                <label key={k}>
                  <input
                    type="radio"
                    checked={chosen[i] === k}
                    onChange={() => choose({ ...chosen, [i]: k })}
                  />
                  {{ a: '本地', b: '对方', o: '祖先' }[k]}
                  <pre>{b.conflict![k].join('\n')}</pre>
                </label>
              ))}
            </fieldset>
          ),
      )}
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
