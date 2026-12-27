import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import ActionPopover from '../ActionPopover';
import { TextInput } from '../TextControl';
import SegmentedControl from '../SegmentedControl';
import { formatJson } from '../json-format';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import { type FieldPoint, generatedCode, jsonFields, markPoint } from './type-links';
import './type-documents.css';

function Options() {
  const { task, option, ready, busy } = useDocuments();
  const o = task.options;
  const java = o.language === 'java';
  const edited = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!ready || busy) return;
    // Controls are disabled during regeneration, so the browser may
    // drop focus. Do not take it back if the user moved elsewhere.
    if (document.activeElement === document.body && edited.current?.getClientRects().length) {
      edited.current.focus({ preventScroll: true });
    }
    edited.current = null;
  }, [ready, busy]);
  function set(key: string, value: string) {
    if (o[key] === value) return;
    edited.current = ready && document.activeElement instanceof HTMLElement ? document.activeElement : null;
    option({ [key]: value }, ready);
  }
  return (
    <>
      <select value={o.language} aria-label="目标语言" disabled={busy} onChange={(e) => set('language', e.target.value)}>
        <option value="ts">TypeScript</option>
        <option value="java">Java</option>
      </select>
      <label>
        根类型
        <TextInput
          className="type-name"
          value={o.rootName}
          disabled={busy}
          placeholder="Root"
          aria-label="根类型名"
          onChange={(e) => option({ rootName: e.target.value })}
        />
      </label>
      {java ? (
        <>
          <SegmentedControl
            label="生成风格"
            value={o.javaStyle}
            options={[
              { value: 'pojo', label: 'POJO' },
              { value: 'record', label: 'Record' },
            ]}
            disabled={busy}
            onChange={(v) => set('javaStyle', v)}
          />
          <label>
            <input
              type="checkbox"
              checked={o.annotations === 'jackson'}
              disabled={busy}
              onChange={(e) => set('annotations', e.target.checked ? 'jackson' : 'none')}
            />
            Jackson 注解
          </label>
          {o.javaStyle === 'record' && <span>Java 16+</span>}
        </>
      ) : (
        <>
          <SegmentedControl
            label="类型风格"
            value={o.tsStyle}
            options={[
              { value: 'interface', label: 'interface' },
              { value: 'type', label: 'type' },
            ]}
            disabled={busy}
            onChange={(v) => set('tsStyle', v)}
          />
          <label>
            <input
              type="checkbox"
              checked={o.value === 'include'}
              disabled={busy}
              onChange={(e) => set('value', e.target.checked ? 'include' : 'none')}
            />
            包含 TS 对象
          </label>
        </>
      )}
    </>
  );
}
function TypeSettings() {
  const { task, narrow, maximized } = useDocuments();
  if (!narrow && !maximized) return <Options />;
  const o = task.options;
  const java = o.language === 'java';
  const title = [
    java ? 'Java' : 'TypeScript',
    java ? (o.javaStyle === 'record' ? 'Record' : 'POJO') : o.tsStyle,
    o.rootName.trim() || 'Root',
    java ? (o.annotations === 'jackson' ? 'Jackson' : '无注解') : (o.value === 'include' ? '含对象' : '仅定义'),
  ].join(' · ');
  return (
    <ActionPopover className="type-settings" triggerClassName="secondary-button" align="start" keepOpen followAnchor
      returnFocus={(button) => button}
      label={`生成选项 · ${title}`} trigger={<><span title={title}>{title}</span><ChevronDown size={14} /></>}>
      <Options />
    </ActionPopover>
  );
}

type Selection = { point: FieldPoint; heading?: boolean };
export default function TypeDocuments() {
  const { task, ready, busy, edit, focusDocument, onNotice, download, outputLanguage, narrow, status, run } = useDocuments();
  const { options: o, input, details, output } = task;
  const java = o.language === 'java';
  const [mode, view] = useState('types');
  const [selection, pick] = useState<Selection>();
  useEffect(() => {
    pick(undefined);
    view('types');
  }, [input]);
  const code = useMemo(
    () => generatedCode(ready ? output : '', details?.definitions ?? [], java),
    [output, java, details, ready],
  );
  const json = useMemo(() => jsonFields(ready ? input : ''), [input, ready]);
  const sample = useMemo(() => jsonFields(code.instance, true), [code.instance]);
  const instance = mode === 'sample' && !!code.instance;
  const current = selection?.point;
  const path = current?.path ?? [];
  const left = current && json.index.byPath(path, current.start);
  const field = current && code.index.byPath(path);
  const heading = code.headings.find(
    (item) => item.target === (current?.target ?? (selection?.heading ? field?.target : undefined)),
  );
  const selected = heading?.target ?? field?.owner ?? code.headings[0]?.target;
  const right = instance ? current && sample.index.byPath(path) : selection?.heading && heading ? heading : field;
  function fromSample(offset: number, _to: number, line: number) {
    const point = json.index.at(offset, line);
    if (point) pick({ point, heading: !!code.index.byPath(point.path)?.target });
  }
  function fromCode(offset: number, _to: number, line: number) {
    const point = (instance ? sample.index : code.index).at(offset, line);
    if (point) pick({ point, heading: !instance && !point.owner });
  }
  function locate(name: string) {
    const point = code.headings.find((h) => h.target === name);
    if (!point) return;
    pick({ point, heading: true });
    view('types');
    focusDocument('output', point.start);
  }
  function pretty() {
    try {
      const formatted = formatJson(input, { indent: '2' });
      if (formatted.length > 2_000_000) throw Error('美化后超过 2,000,000 字符。');
      if (formatted !== input) edit({ input: formatted }, ready);
    } catch (e) {
      onNotice((e as Error).message, 'error');
    }
  }
  return (
    <DocumentFrame
      settings={<TypeSettings />}
      keepSettingsInFocus
      inlineRun={narrow}
      footer={narrow && <>
        <button type="button" onClick={() => focusDocument('input', left?.start)}>样本</button>
        <button type="button" disabled={!ready} onClick={() => focusDocument('output', right?.start)}>{instance ? '实例' : '定义'}</button>
        {status}
        {run}
      </>}
      allowLayout
      accept=".json,.txt"
      inputLabel="样本"
      outputLabel={instance ? '实例' : '定义'}
      onShow={(side) => {
        if (!ready || !right || side === 'target') return;
        focusDocument(side, side === 'input' ? left?.start : right.start);
        return true;
      }}
    >
      <DocumentPair minWidth={730}>
        <DocumentCode
          side="input"
          title="JSON 样本"
          language="json"
          highlight={left?.line}
          marks={markPoint(left)}
          onCursor={fromSample}
          actions={
            <button className="text-button" disabled={!input || busy} onClick={pretty}>
              美化
            </button>
          }
          footer={
            <>
              <span>{input ? input.split('\n').length : 0} 行</span>
              {left && <code>{path.join(' › ')}</code>}
              {field?.optional && <span>部分样本缺少此字段</span>}
              {narrow && right && (
                <button className="text-button rp-end" onClick={() => focusDocument('output', right.start)}>
                  定位{instance ? '实例' : '定义'}
                </button>
              )}
            </>
          }
        />
        <DocumentCode
          side="output"
          title={java ? 'Java' : 'TypeScript'}
          language={outputLanguage}
          value={instance ? code.instance : code.body}
          onCursor={fromCode}
          highlight={right?.line}
          marks={instance ? markPoint(right) : undefined}
          copyLabel={instance ? '复制实例' : '复制定义'}
          placeholder="生成后可从样本字段定位到定义"
          actions={
            <>
              {code.headings.length > 1 && (
                <select
                  className="type-directory"
                  aria-label="类型目录"
                  value={selected ?? ''}
                  onChange={(e) => locate(e.target.value)}
                >
                  {code.headings.map((item) => (
                    <option key={item.target} value={item.target}>
                      {item.target}
                    </option>
                  ))}
                </select>
              )}
              {code.instance && (
                <SegmentedControl
                  label="查看类型或实例"
                  value={instance ? 'sample' : 'types'}
                  options={[
                    { value: 'types', label: '定义' },
                    { value: 'sample', label: '实例' },
                  ]}
                  onChange={view}
                />
              )}
            </>
          }
          footer={
            ready ? (
              <>
                <span>
                  {selected} · {java ? (o.javaStyle === 'record' ? 'Record' : 'POJO') : o.tsStyle}
                </span>
                {java && o.annotations === 'jackson' && <span>需要 jackson-annotations</span>}
                <button className="text-button rp-end" onClick={() => void download()}>
                  下载完整文件 · {java ? '.java' : '.ts'}
                </button>
              </>
            ) : (
              <span>等待生成</span>
            )
          }
        />
      </DocumentPair>
    </DocumentFrame>
  );
}
