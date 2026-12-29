import { useEffect, useLayoutEffect, useState } from 'react';
import SegmentedControl from '../SegmentedControl';
import { DocumentFrame } from './DocumentFrame';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import { FormatSettings } from './FormatSettings';
import type { ElementRange } from './xml-elements';

const lines = (value: string) => (value ? value.split('\n').length : 0);

export default function XmlDocuments() {
  const { task, ready, busy, option, errorOffset, focusDocument, maximize, maximized } = useDocuments();
  const { input, output, options } = task;
  const [view, show] = useState(ready);
  const showing = ready && view;
  const [selected, choose] = useState<number>();
  const [positions, setPositions] = useState<{
    input: ElementRange[];
    output: ElementRange[];
    model: typeof import('./xml-elements');
  }>();
  useLayoutEffect(() => {
    show(ready);
  }, [ready]);
  useEffect(() => {
    let current = true;
    if (!ready) choose(undefined);
    if (!input) {
      setPositions(undefined);
      return;
    }
    const timer = setTimeout(
      () => {
        void import('./xml-elements')
          .then((model) => {
            if (current) setPositions({ input: model.xmlElements(input), output: ready ? model.xmlElements(output) : [], model });
          })
          .catch(() => {
            if (current) setPositions(undefined);
          });
      },
      ready ? 0 : 140,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [input, output, ready]);
  const errorLine = task.error && errorOffset != null ? lines(input.replace(/\r\n?/g, '\n').slice(0, errorOffset)) + Number(!errorOffset) : undefined;
  const target = showing ? 'output' : 'input';
  const elements = positions?.[target] ?? [];
  const index =
    selected ??
    Math.max(
      0,
      elements.findIndex((row) => row.name === 'name' || row.name.endsWith(':name')),
    );
  const row = elements[index];
  const path = positions?.model.elementPath(row);
  const line = errorLine ?? row?.line;
  const pick = (offset: number, _to: number, cursorLine: number) => {
    if (!positions || !elements.length) return;
    let next = positions.model.elementAt(elements, offset);
    if (elements[next]?.line !== cursorLine) {
      const same = elements.findIndex((item) => item.line === cursorLine);
      if (same >= 0) next = same;
    }
    choose(next);
  };
  const switchTo = (right: boolean) => {
    show(right);
    const side = right ? 'output' : 'input';
    const offset = positions?.[side][index]?.from;
    if (maximized && maximized !== side) maximize(side, offset);
    else focusDocument(side, offset);
    return true;
  };
  const switcher = ready && (
    <SegmentedControl
      label="XML 文档"
      value={target}
      options={[
        { label: '原文', value: 'input' },
        { label: options.mode === 'compact' ? '压缩文本' : '格式化文本', value: 'output' },
      ]}
      onChange={(side) => switchTo(side === 'output')}
    />
  );
  const location = (
    <>
      {line && <span>第 {line} 行</span>}
      {path && <code className="doc-element-path">{path}</code>}
      <span className="rp-end">{lines(showing ? output : input).toLocaleString()} 行</span>
    </>
  );
  const settings = (
    <>
      <SegmentedControl
        value={options.mode}
        label="处理方式"
        disabled={busy}
        options={[
          { label: '格式化', value: 'format' },
          { label: '压缩', value: 'compact' },
        ]}
        onChange={(mode) => option({ mode })}
      />
      <FormatSettings />
      <span className="preview-note" role={input.length > 200_000 ? 'alert' : undefined}>XML 最多处理 20 万字符{input.length > 200_000 && '，请缩小输入'}</span>
      {errorLine != null && <span>首个问题在第 {errorLine} 行</span>}
    </>
  );
  return (
    <DocumentFrame
      settings={settings}
      accept=".xml,.svg,.xsl,.xsd,.txt"
      outputLabel={ready ? '结果' : options.mode === 'compact' ? '压缩 XML' : '整理 XML'}
      onShow={(side) => switchTo(side === 'output')}
      help={<p>XML 最多 200,000 字符。单击标签查看元素路径，在原文和结果中追踪同一个元素。</p>}
    >
      <DocumentCode
        title="XML"
        side="input"
        hidden={showing}
        language="xml"
        actions={switcher}
        placeholder="粘贴或拖入 XML 文档"
        footer={location}
        onCursor={pick}
        highlight={!showing ? line : undefined}
      />
      {ready && (
        <DocumentCode
          title={task.fileName || 'XML 文档'}
          side="output"
          language="xml"
          hidden={!showing}
          actions={switcher}
          footer={location}
          subtitle={
            <span className="rp-scope">
              {lines(input)} 行 → {lines(output)} 行
            </span>
          }
          highlight={showing ? line : undefined}
          onCursor={pick}
        />
      )}
    </DocumentFrame>
  );
}
