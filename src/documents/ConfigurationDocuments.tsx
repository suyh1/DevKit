import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Download } from 'lucide-react';
import SegmentedControl from '../SegmentedControl';
import { JsonViewer } from '../JsonViewer';
import { readJsonPreview } from '../json-view-model';
import { changeToolOption } from '../workbench';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import TomlDialog from './TomlDialog';
import { pairedConfigLines } from './configuration-lines';

type Pair = Awaited<ReturnType<typeof pairedConfigLines>>[number];
const formats = ['yaml', 'json', 'toml'];

export default function ConfigurationDocuments() {
  const { task, edit, inputLanguage, outputLanguage, busy, ready, copy, download } = useDocuments();
  const { input, output, options } = task;
  const from = inputLanguage.toUpperCase(),
    to = outputLanguage.toUpperCase();
  const [trial, openTrial] = useState(false);
  const [view, switchView] = useState('text');
  const [matches, setMatches] = useState<Pair[]>([]);
  const [pointer, select] = useState('');
  const selected = matches.find((item) => item.pointer === pointer);
  const json = useMemo(
    () => (ready && outputLanguage === 'json' ? readJsonPreview(output) : null),
    [ready, output, outputLanguage],
  );
  useEffect(() => {
    let current = true;
    setMatches([]);
    select('');
    switchView('text');
    if (ready)
      void pairedConfigLines(input, inputLanguage, output, outputLanguage)
        .then((rows) => {
          if (!current) return;
          setMatches(rows);
          select((rows.find((item) => item.type === '数组') ?? rows[0])?.pointer ?? '');
        })
        .catch(() => {
          /* A positional preview must never invalidate a successful conversion. */
        });
    return () => {
      current = false;
    };
  }, [input, inputLanguage, output, outputLanguage, ready]);
  function inspect(line: number, right: boolean) {
    const match = matches.find((item) => (right ? item.output : item.line) === line);
    if (match) select(match.pointer);
  }
  function direction(a: string, b: string) {
    const mode = a + '-' + b;
    if (mode !== options.mode) edit(changeToolOption(task, 'mode', mode));
  }
  function chooseFormat(value: string, source: boolean) {
    const peer = source ? outputLanguage : inputLanguage;
    const pair = value === 'yaml' ? (peer === 'yaml' ? 'json' : peer) : 'yaml';
    if (source) direction(value, pair);
    else direction(pair, value);
  }
  const selector = (source: boolean) => (
    <select
      aria-label={source ? '源格式' : '目标格式'}
      disabled={busy}
      value={source ? inputLanguage : outputLanguage}
      onChange={(e) => chooseFormat(e.target.value, source)}
    >
      {formats.map((id) => (
        <option value={id} key={id}>
          {id.toUpperCase()}
        </option>
      ))}
    </select>
  );
  return (
    <DocumentFrame
      accept={inputLanguage === 'yaml' ? '.yaml,.yml,.txt' : '.' + inputLanguage + ',.txt'}
      inputLabel={from + ' 原文'}
      outputLabel={to + ' 结果'}
      allowLayout
      commands={
        <button className="text-button" onClick={() => openTrial(true)}>
          独立转换 YAML ↔ TOML
        </button>
      }
      settings={
        <>
          {selector(true)}
          <button
            type="button"
            className="icon-button"
            aria-label="交换转换方向"
            disabled={busy}
            onClick={() => direction(outputLanguage, inputLanguage)}
          >
            <ArrowLeftRight size={15} />
          </button>
          {selector(false)}
          {outputLanguage === 'toml' && <small className="rp-scope">TOML 不支持 null</small>}
          {selected && (
            <span className="rp-scope config-mark" title={selected.pointer}>
              {selected.pointer} · {selected.type} · 第 {selected.line} 行 → 第 {selected.output} 行
            </span>
          )}
        </>
      }
    >
      <DocumentPair single={!ready}>
        <DocumentCode
          side="input"
          title={from + ' 原文'}
          language={inputLanguage}
          highlight={selected?.line}
          onCursor={(_f, _t, line) => inspect(line, false)}
        />
        {ready && (
          <DocumentCode
            side="output"
            title={to + ' 结果'}
            language={outputLanguage}
            highlight={selected?.output}
            onCursor={(_f, _t, line) => inspect(line, true)}
            actions={
              json && (
                <SegmentedControl
                  value={view}
                  onChange={switchView}
                  label="JSON 结果展示"
                  options={[
                    { value: 'text', label: '文本' },
                    { value: 'tree', label: '树' },
                  ]}
                />
              )
            }
            body={
              json && view === 'tree' ? (
                <JsonViewer
                  node={json}
                  text={output}
                  treeOnly
                  onCopy={copy}
                  externalCopy
                  onInspect={(row) => {
                    if (row) select(row.pointer);
                  }}
                />
              ) : null
            }
            footer={
              <>
                <span>
                  {output.trimEnd().split('\n').length} 行 · {to}
                </span>
                <button className="text-button rp-end" onClick={() => void download()}>
                  <Download size={14} />
                  下载 .{outputLanguage}
                </button>
              </>
            }
          />
        )}
      </DocumentPair>
      {trial && <TomlDialog close={() => openTrial(false)} />}
    </DocumentFrame>
  );
}
