import { useEffect, useMemo, useState } from 'react';
import { History } from 'lucide-react';
import { useDocuments } from './document-context';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode, { EditorBody } from './DocumentCode';
import { lineIndex } from './source-range';
import {copyText} from '../motion-primitives';
import { Modal } from '../project-components';
import { saveText } from '../files';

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
  const { task, ready, busy, option, onEdit, focusDocument, wrap, copy, onNotice } = useDocuments();
  const { input, output, options } = task;
  const short = options.source !== 'subject';
  const data = useMemo(() => indexCommits(short ? input : '', output), [short, input, output]);
  const [current, select] = useState<string>();
  const [feedback,notify]=useState('');
  const [original, show] = useState(false);
  const active = current && data.from.has(current) ? current : data.byLine.values().next().value;
  const first = active ? data.from.get(active) : undefined;
  const item = active ? data.to.get(active) : undefined;
  const draft = task.generatedOutput !== undefined || !!task.restoredDraft;
  const [lastDraft, store] = useState<string>();
  const [last, compare] = useState(false);
  const count = useMemo(() => input.split(/\r?\n/).filter((l) => l.trim()).length, [input]);
  const actions = (
    <>
      {!ready && <>
        <button className="text-button" type="button" onClick={() => void copy(output)}>复制编辑稿</button>
        <button className="text-button" type="button"
          title={window.devkitDesktop ? '另存时选择位置' : '浏览器下载'}
          onClick={() => void saveText(output, '更新说明-编辑稿.md', onNotice)
            .catch(error => onNotice('保存失败：' + String(error), 'error'))}>
          另存编辑稿 .md
        </button>
      </>}
      {!task.restoredDraft && <button
        type="button"
        className="text-button"
        onClick={() => {
          compare(false);
          show(true);
        }}
      >
        <History size={14} />
        {ready && draft ? '对比生成原稿' : '生成原稿'}
      </button>}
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
      hidePrevious={draft}
      description={draft && <div className="rp-line stale-banner" role="status">
        {ready ? '已保留编辑稿。对比生成原稿后，可选择替换。'
          : task.restoredDraft ? '已恢复上次保存的文稿。重新生成后可对比并选择替换。'
          : '已保留上次编辑稿。重新生成不会覆盖当前文字。'}
      </div>}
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
      <DocumentPair single={!ready && !draft}>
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
        {(ready || draft) && (
          <DocumentCode
            side="output"
            title={ready ? '编辑更新说明' : task.restoredDraft ? '上次保存的文稿' : '上次编辑稿'}
            language="markdown"
            label="更新说明 Markdown"
            actions={actions}
            hideTools={!ready}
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
                  Markdown · {!ready ? '只读' : draft ? '已编辑' : '可直接编辑'} ·{' '}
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
                    store(output);
                    onEdit({ output: value });
                    show(false);
                    focusDocument('output');
                  }}
                >
                  用{last ? '上一稿' : '生成原稿'}替换编辑稿
                </button>
              )}
              <button className="secondary-button rp-end" onClick={() => show(false)}>
                返回编辑
              </button>
            </footer>
          }
        >
          <div className="patch-documents">
            {value !== output && <section className="report-card">
              <header>当前编辑稿</header>
              <EditorBody className="patch-editor" value={output} language="markdown" label="只读编辑稿" wrap={wrap} readOnly />
            </section>}
            <section className="report-card">
              <header>{last ? '上一份编辑稿' : '生成原稿'}</header>
              <EditorBody className="patch-editor" value={value} language="markdown" label="只读历史稿" wrap={wrap} readOnly />
            </section>
          </div>
        </Modal>
      )}
    </DocumentFrame>
  );
}
