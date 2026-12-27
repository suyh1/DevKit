import { useEffect, useMemo, useState, useRef } from 'react';
import { History } from 'lucide-react';
import { useDocuments } from './document-context';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode, { EditorBody } from './DocumentCode';
import { lineIndex } from './source-range';
import {copyText} from '../motion-primitives';
import { Modal } from '../project-components';

function indexCommits(input: string, output: string) {
  const from = new Map<string, number>(),
    to = new Map<string, number>();
  const byLine = new Map<number, string>(),
    byItem = new Map<number, string>();
  input.split('\n').forEach((source, i) => {
    const hash = source.trim().match(/^([a-f\d]{5,64})\s+/i)?.[1];
    if (hash) {
      from.set(hash, i + 1);
      byLine.set(i + 1, hash);
    }
  });
  output.split('\n').forEach((line, i) => {
    const hash = line.trim().match(/\(([a-f\d]{5,64})\)$/i)?.[1];
    if (hash && from.has(hash)) {
      to.set(hash, i + 1);
      byItem.set(i + 1, hash);
    }
  });
  return { from, to, byLine, byItem };
}

export default function ChangelogDocuments() {
  const { task, ready, busy, option, onEdit, focusDocument, wrap } = useDocuments();
  const { input, output, options } = task;
  const short = options.source !== 'subject';
  const data = useMemo(() => indexCommits(short ? input : '', output), [short, input, output]);
  const [current, select] = useState<string>();
  const [feedback,notify]=useState('');
  const [original, show] = useState(false);
  const active = current && data.from.has(current) ? current : data.byLine.values().next().value;
  const first = active ? data.from.get(active) : undefined;
  const item = active ? data.to.get(active) : undefined;
  const previous = useRef<string | undefined>(undefined);
  const [lastDraft, store] = useState<string>();
  const [last, compare] = useState(false);
  useEffect(() => {
    if (task.status === 'running' && task.generatedOutput !== undefined) previous.current = output;
    if (ready && previous.current !== undefined) {
      store(previous.current);
      previous.current = undefined;
    }
  }, [task.status]);
  const count = useMemo(() => input.split(/\r?\n/).filter((l) => l.trim()).length, [input]);
  const actions = (
    <>
      <button
        type="button"
        className="text-button"
        onClick={() => {
          compare(false);
          show(true);
        }}
      >
        <History size={14} />
        生成原稿
      </button>
      {lastDraft !== undefined && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            compare(true);
            show(true);
          }}
        >
          上一份编辑稿
        </button>
      )}
    </>
  );
  useEffect(()=>notify(''),[original]);
  const value = last && lastDraft !== undefined ? lastDraft : (task.generatedOutput ?? output);
  const link = (inputSide: boolean) => {
    const line = inputSide ? item : first;
    return line && ready ? (
      <button
        className="text-button rp-end"
        onClick={() => {
          const text = inputSide ? output : input;
          focusDocument(inputSide ? 'output' : 'input', lineIndex(text.replace(/\r\n?/g, '\n')).starts[line - 1]);
        }}
      >
        {inputSide ? '定位说明' : '定位提交'} · 第 {line} 行
      </button>
    ) : null;
  };
  return (
    <DocumentFrame
      allowLayout
      accept=".txt,.log,.md"
      inputLabel="提交记录"
      outputLabel="编辑说明"
      settings={
        <>
          <label>
            提交格式
            <select
              aria-label="提交格式"
              value={options.source}
              disabled={busy}
              onChange={(e) => option({ source: e.target.value })}
            >
              <option value="oneline">短哈希与标题</option>
              <option value="subject">仅提交标题</option>
            </select>
          </label>
          <code className="rp-scope">{short ? 'ab210fe feat(ui): 支持离线导出' : 'feat(ui): 支持离线导出'}</code>
        </>
      }
    >
      <DocumentPair single={!ready && task.generatedOutput===undefined}>
        <DocumentCode
          side="input"
          title="提交记录"
          placeholder={short ? '粘贴 git log --oneline 的输出' : '每行一个提交标题'}
          language="text"
          highlight={ready ? first : undefined}
          onCursor={(_a, _b, line) => {
            const hash = data.byLine.get(line);
            if (hash) select(hash);
          }}
          footer={
            <>
              <span>{count} 条提交</span>
              {link(true)}
            </>
          }
        />
        {(ready || task.generatedOutput !== undefined) && (
          <DocumentCode
            side="output"
            title={ready ? '编辑更新说明' : '上次编辑稿'}
            language="markdown"
            label="更新说明 Markdown"
            actions={actions}
            readOnly={busy || !ready}
            onChange={(draft) => onEdit({ output: draft })}
            highlight={ready ? item : undefined}
            onCursor={(_a, _b, line) => {
              const hash = data.byItem.get(line);
              if (hash) select(hash);
            }}
            copyLabel="复制编辑稿"
            footer={
              <>
                <span>
                  Markdown · {task.generatedOutput !== undefined ? '已编辑' : '可直接编辑'} ·{' '}
                  {output.length.toLocaleString()} 字符
                </span>
                {link(false)}
              </>
            }
          />
        )}
      </DocumentPair>
      {original && (
        <Modal
          title={last ? '上一份编辑稿' : '生成原稿'}
          className="doc-patch report-detail"
          feedback={feedback}
          close={() => show(false)}
          closeLabel="关闭原稿"
          footer={
            <footer className="rp-line">
              <button className="text-button" onClick={() => void copyText(value).then(()=>notify('已复制到剪贴板'),()=>notify('未能复制，请选中原稿后手动复制。'))}>
                {last ? '复制上一稿' : '复制原稿'}
              </button>
              {ready && value !== output && (
                <button
                  className="secondary-button"
                  onClick={() => {
                    onEdit({ output: value });
                    show(false);
                    focusDocument('output');
                  }}
                >
                  恢复到编辑区
                </button>
              )}
              <button className="secondary-button rp-end" onClick={() => show(false)}>
                返回编辑
              </button>
            </footer>
          }
        >
          <EditorBody
            className="patch-editor"
            value={value}
            language="markdown"
            label="只读历史稿"
            wrap={wrap}
            readOnly
          />
        </Modal>
      )}
    </DocumentFrame>
  );
}
