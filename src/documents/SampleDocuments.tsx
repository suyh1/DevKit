import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import ActionPopover from '../ActionPopover';
import { TextInput } from '../TextControl';
import { JsonViewer } from '../JsonViewer';
import type { JsonSelection } from '../json-view-model';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import { jsonFields, markPoint, sourceFields, type FieldPoint } from './type-links';
import './type-documents.css';

function useCandidates(input: string, language: string) {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    setNames([]);
    if (!input.trim() || input.length > 200_000) return;
    let worker: Worker | undefined;
    let stop: number | undefined;
    const load = window.setTimeout(() => {
      worker = new Worker(new URL('./type-candidates.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<string[]>) => {
        setNames(event.data);
        window.clearTimeout(stop);
        worker?.terminate();
      };
      stop = window.setTimeout(() => worker?.terminate(), 10000);
      worker.postMessage({ input, language });
    }, 280);
    return () => {
      window.clearTimeout(load);
      window.clearTimeout(stop);
      worker?.terminate();
    };
  }, [input, language]);
  return names;
}

function RootName({ names }: { names: string[] }) {
  const { option, task, busy, ready } = useDocuments();
  const [query, search] = useState('');
  const matches = names.filter((name) => name.toLowerCase().includes(query.trim().toLowerCase()));
  const root = task.options.rootName;
  return (
    <div className="rp-line sample-root">
      <label>
        根类型
        <TextInput
          className="type-name"
          aria-label="根类型名"
          value={root}
          onChange={(e) => option({ rootName: e.target.value })}
          placeholder={names[0] || '首个声明'}
          disabled={busy}
        />
      </label>
      {!!names.length && (
        <ActionPopover
          label="选择根类型"
          className="sample-candidates"
          triggerClassName="text-button"
          trigger={
            <>
              {names.length} 个声明
              <ChevronDown size={13} />
            </>
          }
        >
          <TextInput
            aria-label="查找根类型"
            type="search"
            placeholder="查找类型"
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              const first = e.currentTarget.parentElement?.querySelector<HTMLButtonElement>('button');
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                first?.focus();
              }
              if (e.key === 'Enter' && matches.length === 1) {
                e.preventDefault();
                first?.click();
              }
            }}
          />
          {matches.map((name) => (
            <button
              type="button"
              key={name}
              disabled={busy}
              aria-current={(root || names[0]) === name}
              onClick={() => {
                search('');
                option({ rootName: name }, ready);
              }}
            >
              {name}
            </button>
          ))}
          {!matches.length && <p>未找到匹配的类型。</p>}
        </ActionPopover>
      )}
      <span className="rp-scope">{!root && (names[0] ? '默认 ' + names[0] : '留空使用首个声明')}</span>
    </div>
  );
}

export default function SampleDocuments() {
  const { task, inputLanguage, option, ready, busy, focusDocument, copy } = useDocuments();
  const { input, options: o, output, details } = task;
  const names = useCandidates(input, o.language);
  const java = o.language === 'java';
  const [current, select] = useState<FieldPoint>();
  const [tree, show] = useState(false);
  const result = useMemo(() => jsonFields(ready ? output : ''), [ready, output]);
  const code = useMemo(() => sourceFields(input, ready ? (details?.fields ?? []) : []), [input, ready, details]);
  useEffect(() => {
    select(undefined);
    show(false);
  }, [input, o.rootName, o.language]);
  const treeView = !!result.root && tree;
  const left = current && code.byPath(current.path, current.start);
  const right = current && result.index.byPath(current.path, current.start);
  function fromCode(offset: number, _to: number, line: number) {
    const field = code.at(offset, line);
    if (field) select(field);
  }
  function fromSample(offset: number, _to: number, line: number) {
    const field = result.index.at(offset, line);
    if (field) select(field);
  }
  const inspect = useCallback(
    (node?: JsonSelection) => {
      const point = node && result.fields.find((p) => p.node === node.node.start);
      if (point) select(point);
    },
    [result],
  );
  const settings = (
    <>
      <select
        value={o.language}
        aria-label="输入语言"
        disabled={busy}
        onChange={(e) => option({ language: e.target.value, rootName: '' })}
      >
        <option value="ts">TypeScript</option>
        <option value="java">Java</option>
      </select>
      <RootName names={names} />
    </>
  );
  const count = result.root?.children.length ?? 0;
  const options = (
    <div className="rp-line type-options-line">
      {!java && (
        <label>
          <input
            type="checkbox"
            checked={o.optional !== 'exclude'}
            disabled={busy}
            onChange={(e) => option({ optional: e.target.checked ? 'include' : 'exclude' }, ready)}
          />
          包含可选字段
        </label>
      )}
      <label>
        数组示例数
        <select
          aria-label="数组示例数"
          value={o.arrayLength}
          disabled={busy}
          onChange={(e) => option({ arrayLength: e.target.value }, ready)}
        >
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      {java && (
        <details className="sample-java">
          <summary>Java 字段映射</summary>
          <p>使用声明的实例字段和 Record 组件。忽略 static、transient 和 JsonIgnore，支持 JsonProperty 指定的名称。</p>
        </details>
      )}
    </div>
  );
  return (
    <DocumentFrame
      inputLabel="类型"
      outputLabel="示例"
      settings={settings}
      allowLayout
      accept=".ts,.tsx,.java,.txt"
      help={
        <p>仅生成 JSON 示例值。类型定义最多 200,000 字符、500 个声明，生成结果最多 10,000 个节点、60 层。循环引用使用 null。</p>
      }
      onShow={(side) => {
        if (side === 'target' || !ready) return;
        focusDocument(side, side === 'input' ? left?.start : right?.start);
        return true;
      }}
    >
      <DocumentPair minWidth={720}>
        <DocumentCode
          side="input"
          title="类型定义"
          language={inputLanguage}
          highlight={left?.line}
          marks={markPoint(left)}
          onCursor={fromCode}
          footer={
            <>
              <span>
                {o.rootName || names[0] || '根类型'} · {java ? 'Java' : 'TypeScript'}
              </span>
              {left?.optional && <span>{left.skipped ? '本次忽略可选字段' : '可选字段'}</span>}
              {right && (
                <button className="text-button rp-end" onClick={() => focusDocument('output', right.start)}>
                  定位示例
                </button>
              )}
            </>
          }
        >
          {options}
        </DocumentCode>
        <DocumentCode
          side="output"
          title="JSON 示例"
          language="json"
          value={ready ? output : ''}
          highlight={right?.line}
          marks={markPoint(right)}
          onCursor={fromSample}
          copyLabel="复制 JSON"
          placeholder="选择类型后生成示例值"
          body={
            treeView && result.root ? (
              <div className="doc-inspector sample-tree">
                <JsonViewer
                  key={output}
                  node={result.root}
                  text={output}
                  treeOnly
                  selectedStart={right?.node}
                  onInspect={inspect}
                  onCopy={copy}
                  externalCopy
                />
              </div>
            ) : undefined
          }
          actions={
            result.root && (
              <button className="text-button" aria-pressed={treeView} onClick={() => show(!treeView)}>
                {treeView ? 'JSON 原文' : '字段树'}
              </button>
            )
          }
          footer={
            <>
              {ready && (
                <span>
                  仅为示例
                  {result.root && result.root.kind !== 'value'
                    ? ' · ' + count + (result.root.kind === 'array' ? ' 项' : ' 个根字段')
                    : ''}
                </span>
              )}
              {right?.size != null && (
                <span>
                  {right.path.at(-1)} · 数组 {right.size} 项
                </span>
              )}
              {left && (
                <button className="text-button rp-end" onClick={() => focusDocument('input', left.start)}>
                  返回类型定义
                </button>
              )}
            </>
          }
        />
      </DocumentPair>
    </DocumentFrame>
  );
}
