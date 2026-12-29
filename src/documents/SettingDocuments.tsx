import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Copy } from 'lucide-react';
import SegmentedControl from '../SegmentedControl';
import { JsonViewer } from '../JsonViewer';
import { readJsonPreview } from '../json-view-model';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import EnvChanges from './EnvChanges';
import { pairedSettings, escapes } from './setting-values';
import { lineIndex } from './source-range';

type Draft = { input: string; fileName?: string; encoding?: string };
export default function SettingDocuments() {
  const { task, edit, busy, ready, copy, focusDocument } = useDocuments();
  const { input, output, options } = task;
  const environment = task.toolId === 'env';
  const comparing = options.mode === 'compare';
  const encoded = options.mode === 'encode';
  const name = environment ? '.env' : 'Properties';
  const source = encoded ? 'JSON' : name;
  const target = encoded ? name : 'JSON';
  const [view, show] = useState('text');
  const [key, select] = useState<string>();
  const [opened, open] = useState(false);
  const [reveal, setReveal] = useState(false);
  const previous = useRef<{ mode: string; draft: Draft } | undefined>(undefined);
  const compareInput = useRef<Draft | undefined>(undefined);
  const flat = encoded ? output : input,
    json = encoded ? input : output;
  const tree = useMemo(
    () => (!comparing && !encoded && ready ? readJsonPreview(output) : null),
    [ready, output, comparing, encoded],
  );
  const data = useMemo(
    () => (!comparing && ready ? pairedSettings(flat, json, environment ? 'env' : 'properties') : []),
    [flat, json, ready, environment, comparing],
  );
  const current =
    data.find((item) => item.key === key) ??
    data.find((item) => (environment ? item.value.includes('\n') : /\\u[0-9a-fA-F]{4}/.test(item.raw))) ??
    data[0];
  const turns = useMemo(() => (current && !environment ? escapes(current.raw) : []), [current, environment]);
  const hasBreak = current && /\r|\n/.test(current.value);
  const literal = current?.value.includes('\\n');
  const fromLine = encoded ? current?.jsonLine : current?.first;
  const toLine = encoded ? current?.first : current?.jsonLine;
  useEffect(() => {
    if (!ready) {
      show('text');
      open(false);
      setReveal(false);
    }
  }, [ready]);
  function draft() {
    return { input, fileName: task.fileName, encoding: task.encoding };
  }
  function compare(next: boolean) {
    if (next === comparing) return;
    if (next) {
      previous.current = { mode: options.mode, draft: draft() };
      const incoming =
        compareInput.current ?? (encoded ? { input: ready ? output : '', fileName: undefined, encoding: undefined } : draft());
      edit({ ...incoming, options: { ...options, mode: 'compare' } });
    } else {
      compareInput.current = draft();
      edit({ ...previous.current?.draft, options: { ...options, mode: previous.current?.mode ?? 'decode' } });
    }
  }
  function exchange() {
    if (comparing) {
      edit({
        input: options.target ?? '',
        fileName: options.targetFileName || undefined,
        encoding: options.targetEncoding || undefined,
        options: { ...options, target: input, targetFileName: task.fileName || '', targetEncoding: task.encoding || '' },
      });
    } else {
      const transferred = ready ? { input: output, fileName: undefined, encoding: undefined } : {};
      edit({ ...transferred, options: { ...options, mode: encoded ? 'decode' : 'encode' } });
    }
  }
  function pick(line: number, isJson: boolean) {
    const item = data.find((v) => (isJson ? v.jsonLine === line : v.first <= line && v.last >= line));
    if (item) select(item.key);
  }
  function locate() {
    if (!current) return;
    focusDocument('input', encoded ? current.start : lineIndex(input).starts[current.first - 1]);
  }
  const settings = (
    <>
      {environment && (
        <SegmentedControl
          label="配置操作"
          disabled={busy}
          value={comparing ? 'compare' : 'convert'}
          onChange={(v) => compare(v === 'compare')}
          options={[
            { value: 'convert', label: '转换' },
            { value: 'compare', label: '按键比较' },
          ]}
        />
      )}
      <div className="rp-line setting-direction">
        <strong>{comparing ? '左侧 .env' : source}</strong>
        <button
          className="icon-button"
          aria-label={comparing ? '交换两份配置' : '交换转换方向'}
          disabled={busy}
          onClick={exchange}
        >
          <ArrowLeftRight size={15} />
        </button>
        <strong>{comparing ? '右侧 .env' : target}</strong>
      </div>
      {current && (
        <>
          <select value={current.key} aria-label="定位配置键" onChange={(e) => select(e.target.value)}>
            {data.map((row) => (
              <option key={row.key} value={row.key}>
                {row.key || '空键名'}
              </option>
            ))}
          </select>
          <button className="text-button" onClick={locate}>
            定位原文
          </button>
        </>
      )}
      {comparing && ready && (
        <button className="text-button" onClick={() => setReveal(!reveal)}>
          {reveal ? '收起配置' : '编辑两份配置'}
        </button>
      )}
    </>
  );
  const showInputs = !comparing || !ready || reveal;
  const footer = current && (
    <>
      <code className="doc-element-path">{current.key}</code>
      <span>字符串</span>
    </>
  );
  return (
    <DocumentFrame
      settings={settings}
      allowLayout={showInputs}
      inputLabel={comparing ? '左侧配置' : source + ' 原文'}
      outputLabel={comparing ? '比较结果' : target + ' 结果'}
      second={comparing ? '右侧配置' : undefined}
      secondAccept=".env,.txt,.local,.example"
      accept={encoded ? '.json,.txt' : environment ? '.env,.txt,.local,.example' : '.properties,.txt'}
      onShow={(side) => {
        if (ready && comparing && side !== 'output') setReveal(true);
      }}
      help={
        environment ? (
          <p>值始终保留为字符串。比较报告只包含键名，查看单个值后移出焦点即重新遮蔽。</p>
        ) : (
          <p>点号属于完整键名。奇数个行末反斜杠表示续行，双反斜杠还原为单个反斜杠，Unicode 由四位十六进制数字表示。</p>
        )
      }
    >
      {showInputs && (
        <DocumentPair single={!ready && !comparing}>
          <DocumentCode
            side="input"
            title={comparing ? '左侧配置' : source}
            language={encoded ? 'json' : 'properties'}
            footer={footer || undefined}
            highlight={fromLine}
            highlightEnd={encoded ? undefined : current?.last}
            placeholder={encoded ? '粘贴字符串键值对象' : '粘贴或拖入 ' + name + ' 配置'}
            onCursor={(_a, _b, line) => pick(line, encoded)}
          />
          {comparing ? (
            <DocumentCode side="target" title="右侧配置" language="properties" placeholder="粘贴另一份 .env 配置" />
          ) : (
            ready && (
              <DocumentCode
                side="output"
                title={target}
                language={encoded ? 'properties' : 'json'}
                highlight={toLine}
                highlightEnd={encoded ? current?.last : undefined}
                footer={footer || undefined}
                onCursor={(_a, _b, line) => pick(line, !encoded)}
                actions={
                  tree && (
                    <SegmentedControl
                      label="JSON 结果展示"
                      options={[
                        { value: 'text', label: '文本' },
                        { value: 'tree', label: '结构' },
                      ]}
                      value={view}
                      onChange={show}
                    />
                  )
                }
                body={
                  view === 'tree' && tree ? (
                    <JsonViewer
                      node={tree}
                      text={output}
                      externalCopy
                      treeOnly
                      onCopy={copy}
                      initialPointer={current ? '/' + current.key.replaceAll('~', '~0').replaceAll('/', '~1') : undefined}
                      onInspect={(row) => {
                        if (row?.index) select(row.key);
                      }}
                    />
                  ) : null
                }
              />
            )
          )}
        </DocumentPair>
      )}
      {comparing && ready && (
        <section className="report-card output-card" tabIndex={-1}>
          <header className="rp-line">
            <h2>按键比较</h2>
            <span className="rp-scope">仅复制与导出发生差异的键名</span>
            <button className="text-button rp-end" onClick={() => copy(output)}>
              <Copy size={14} />
              复制比较报告
            </button>
          </header>
          {!reveal && <EnvChanges text={output} source={input} target={options.target || ''} />}
          {reveal && <p className="rp-scope">收起配置后逐个查看差异。</p>}
        </section>
      )}
      {current && !comparing && (!environment || hasBreak || literal) && (
        <section className="report-card setting-values">
          <div className="rp-line">
            <strong>{current.key}</strong>
            {environment ? (
              <span>{hasBreak ? `${current.value.split(/\r\n|\r|\n/).length - 1} 个换行符` : '字面量 \\n'}</span>
            ) : (
              <span>{turns.length ? turns.length + ' 个转义序列' : '原样字符串'}</span>
            )}
            {!environment && (
              <button className="text-button" type="button" aria-expanded={opened} onClick={() => open(!opened)}>
                {opened ? '收起原文对照' : '原文对照'}
              </button>
            )}
            {!environment && (
              <button className="text-button" onClick={() => copy(current.raw)}>复制原串</button>
            )}
            <button className="text-button rp-end" onClick={() => copy(current.value)}>
              复制解析值
            </button>
          </div>
          {environment ? (
            <pre>{current.value}</pre>
          ) : (
            <>
              {!!turns.length && (
                <div className="rp-line setting-escapes">
                  {turns.slice(0, 100).map(({ token, value }, i) => (
                    <code key={i}>
                      <mark>{token}</mark> → {value}
                    </code>
                  ))}
                  {turns.length > 100 && <small>仅列前 100 处</small>}
                </div>
              )}
              {opened && (
                <div className="setting-pair">
                  <pre>{current.raw}</pre>
                  <pre>{current.value}</pre>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </DocumentFrame>
  );
}
