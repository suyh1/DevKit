import { useLayoutEffect, useMemo, useState } from 'react';
import { Send, Copy } from 'lucide-react';
import ResultSelection from '../ResultSelection';
import { JsonViewer } from '../JsonViewer';
import { findValueRow, indexJson, readJsonPreview, type JsonSelection } from '../json-view-model';
import SegmentedControl from '../SegmentedControl';
import ActionPopover from '../ActionPopover';
import { defaultOptions, tools, type ToolId } from '../tools';
import { experienceFor } from '../tool-experience';
import { resultInputOptions } from '../tool-routing';
import DocumentCode from './DocumentCode';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import { useDocuments } from './document-context';
import { FormatSettings } from './FormatSettings';
import PatchPanel from './PatchPanel';
import './json-documents.css';

function FieldActions({ selected, patch }: { selected: JsonSelection; patch: () => void }) {
  const { copy, onSend } = useDocuments();
  const [choice, setChoice] = useState<ToolId>('base64');
  const destinations = tools.filter((t) =>
    [
      'json',
      'json-csv',
      'json-path',
      'json-code',
      'json-schema',
      'base64',
      'text',
      'yaml',
      'diff',
      'hash',
      'url',
    ].includes(t.id),
  );
  const data = selected.node.raw;
  const options = resultInputOptions('json', {}, choice, 'json');
  const name = selected.path === '$' ? '根节点' : selected.key;
  return (
    <footer className="rp-line doc-field-tools">
      <code title={selected.path}>{name}</code>
      <button className="text-button" type="button" onClick={() => copy(data)}>
        <Copy size={14} />
        复制原值
      </button>
      <button className="text-button" type="button" onClick={patch}>
        沿路径补丁
      </button>
      <ActionPopover
        label="发送选中值"
        className="result-routing-popover"
        triggerClassName="secondary-button"
        trigger={
          <>
            <Send size={14} />
            发送节点
          </>
        }
      >
        <div className="result-routing">
          <span title={selected.path}>当前字段 · {name}</span>
          <select aria-label="节点发送目标" value={choice} onChange={(e) => setChoice(e.target.value as ToolId)}>
            {destinations.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <p>
            {experienceFor(choice, { ...defaultOptions[choice], ...options }).action} · 使用选中字段的完整 JSON 原值
          </p>
          <button
            type="button"
            className="secondary-button"
            disabled={data.length > 2_000_000}
            onClick={() => onSend(choice, data, options)}
          >
            在新任务中打开
          </button>
        </div>
      </ActionPopover>
    </footer>
  );
}

export default function JsonDocuments() {
  const { task, ready, option, busy, maximize, maximized, width, copy, onRun, onCancel } = useDocuments();
  const { input, output, options } = task;
  const [result, showResult] = useState(ready);
  const [tree, showTree] = useState(true);
  const [openTree, onlyTree] = useState(false);
  const [selected, select] = useState<JsonSelection>();
  const [cursor, setCursor] = useState<number>();
  const [patch, setPatch] = useState<{ path: string; pointer: string } | null>(null);
  const [generation, next] = useState(0);
  const showing = ready && result;
  const small = width < 760;
  const sideBySide = !small && tree;
  const [mode, changeMode] = useState('tree');
  useLayoutEffect(() => {
    if (ready) {
      showResult(true);
      next((n) => n + 1);
      changeMode('tree');
    }
    if (task.status === 'error') showResult(false);
    onlyTree(false);
    setCursor(undefined);
  }, [task.status]);
  const text = showing ? output : input;
  const inspect = ready && ['format', 'compact'].includes(options.mode) ? output : text;
  const node = useMemo(() => readJsonPreview(inspect), [inspect]);
  const rows = useMemo(() => (node ? indexJson(node) : []), [node]);
  const shadow = useMemo(() => {
    if (text === inspect) return rows;
    const other = readJsonPreview(text);
    return other ? indexJson(other) : [];
  }, [text, inspect, rows]);
  const source = selected && shadow[selected.index];
  const highlight = source ? text.slice(0, source.node.start).split('\n').length : undefined;
  const position = selected && node ? selected.path : '$';
  const hasTree = !!node && tree && !maximized;
  const viewing = small && openTree && hasTree;
  function choose(output: boolean) {
    const side = output ? 'output' : 'input';
    if (maximized && maximized !== side) maximize(side);
    showResult(output);
    onlyTree(false);
  }
  function pick(from: number) {
    const selected = findValueRow(shadow, from);
    if (selected) setCursor(rows[shadow.indexOf(selected)]?.node.start);
  }
  const switcher = ready && (
    <div className="document-tabs">
      <SegmentedControl
        label="文档视图"
        value={showing ? 'output' : 'input'}
        options={[
          { value: 'input', label: '原文' },
          {
            value: 'output',
            label: options.mode === 'compact' ? '压缩结果' : options.mode === 'format' ? '格式化文本' : '结果',
          },
        ]}
        onChange={(v) => choose(v === 'output')}
      />
    </div>
  );
  const controls = (
    <>
      <select
        aria-label="处理方式"
        value={options.mode}
        disabled={busy}
        onChange={(e) => option({ mode: e.target.value })}
      >
        <option value="format">格式化</option>
        <option value="compact">压缩</option>
        <option value="parse">字符串 → JSON</option>
        <option value="stringify">JSON → 字符串</option>
      </select>
      <FormatSettings />
    </>
  );
  const location = (
    <>
      <span>{highlight ? `第 ${highlight} 行` : `${text.split('\n').length} 行`}</span>
      <code>{position}</code>
    </>
  );
  const revealTree = () => {
    showTree(true);
    onlyTree(true);
  };
  const show = () => {
    if (small) onlyTree(!viewing);
    else showTree(!tree);
  };
  const tools = (
    <>
      <button type="button" className="secondary-button" disabled={!node} onClick={show}>
        {small ? (viewing ? '查看正文' : '结构树') : tree ? '隐藏树' : '显示树'}
      </button>
      <button type="button" className="secondary-button" onClick={() => setPatch({ path: '$', pointer: '' })}>
        JSON Patch
      </button>
    </>
  );
  return (
    <DocumentFrame
      settings={controls}
      extra={tools}
      runFirst
      outputLabel="整理 JSON"
      accept=".json,.jsonl,.txt"
      onShow={() => choose(false)}
      footer={
        <>
          <button type="button" aria-pressed={!viewing && !showing} onClick={() => choose(false)}>
            原文
          </button>
          {small && node && (
            <button type="button" aria-pressed={viewing} onClick={revealTree}>
              结构树
            </button>
          )}
          {task.status === 'running' ? (
            <button type="button" onClick={onCancel}>
              取消处理
            </button>
          ) : (
            <button
              type="button"
              aria-pressed={!viewing && showing}
              disabled={busy}
              onClick={() => (ready ? choose(true) : onRun())}
            >
              {ready ? '结果' : '整理 JSON'}
            </button>
          )}
        </>
      }
    >
      <DocumentPair className="doc-json" initialRatio={64} single={!node || !sideBySide}>
        <div className="doc-code-stack" hidden={viewing}>
          <DocumentCode
            side="input"
            hidden={showing}
            title="JSON"
            language="json"
            actions={switcher}
            onCursor={pick}
            placeholder="粘贴或拖入 JSON 文件"
            highlight={!showing ? highlight : undefined}
            footer={location}
          />
          {ready && (
            <DocumentCode
              side="output"
              title={task.fileName || 'JSON 文档'}
              hidden={!showing}
              language="json"
              actions={switcher}
              highlight={showing ? highlight : undefined}
              onCursor={pick}
              footer={location}
            />
          )}
        </div>
        {node && (
          <section
            hidden={!hasTree || (small && !viewing)}
            className="doc-inspector report-card"
            aria-label="JSON 结构"
          >
            <ResultSelection className="doc-json-selection" onCopy={copy}>
              <JsonViewer
                node={node}
                text={inspect}
                key={generation}
                onCopy={copy}
                onInspect={select}
                selectedStart={cursor}
                onModeChange={changeMode}
              />
            </ResultSelection>
            {selected && mode !== 'raw' && (
              <FieldActions
                selected={selected}
                patch={() => setPatch({ path: selected.path, pointer: selected.pointer })}
              />
            )}
          </section>
        )}
      </DocumentPair>
      {!node && ready && <p className="rp-scope">内容超过结构预览范围。仍可查找、复制和另存整份结果。</p>}
      {patch && <PatchPanel current={text} path={patch.path} pointer={patch.pointer} close={() => setPatch(null)} />}
    </DocumentFrame>
  );
}
