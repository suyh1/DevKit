import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Download, FileUp } from 'lucide-react';
import ActionPopover from '../ActionPopover';
import SegmentedControl from '../SegmentedControl';
import { saveText } from '../files';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import { DocumentFrame, DocumentPair } from './DocumentFrame';

function DictionaryActions() {
  const { task, ready, busy, onNotice } = useDocuments();
  const [pending, setPending] = useState(false);
  const job = useRef<Worker | null>(null);
  useEffect(
    () => () => {
      job.current?.terminate();
      job.current = null;
      setPending(false);
    },
    [task.revision],
  );
  // The reverse mapping is generated only when requested. It must never become
  // task.output, even temporarily: clipboard, send-to and history use that field.
  async function save(part: 'dict' | 'both') {
    if (!ready || busy || job.current) return;
    const worker = new Worker(new URL('../tool.worker.ts', import.meta.url), { type: 'module' });
    job.current = worker;
    setPending(true);
    let timer = 0;
    try {
      const result = await new Promise<string>((resolve, reject) => {
        timer = window.setTimeout(() => reject(Error('生成字典超时，请缩小输入。')), 10_000);
        worker.onmessage = (e) => (e.data.error ? reject(Error(e.data.error)) : resolve(e.data.output));
        worker.onerror = () => reject(Error('生成原值字典失败。'));
        worker.postMessage({
          id: task.toolId,
          input: task.input,
          options: { ...task.options, target: '', outputPart: part },
        });
      });
      if (job.current !== worker) return;
      await saveText(
        result,
        part === 'dict' ? 'DevKit-原值字典-请勿外发.json' : 'DevKit-脱敏正文与原值字典-请勿外发.txt',
        onNotice,
      );
    } catch (e) {
      if (job.current === worker) onNotice((e as Error).message, 'error');
    } finally {
      clearTimeout(timer);
      worker.terminate();
      if (job.current === worker) {
        job.current = null;
        setPending(false);
      }
    }
  }
  return (
    <div className="rp-line doc-dictionary">
      <span>原值字典仅用于本机还原，含敏感原文，请勿外发。</span>
      <button
        type="button"
        className="text-button rp-end"
        disabled={!ready || busy || pending}
        onClick={() => save('dict')}
      >
        <Download size={14} />
        {pending ? '正在生成…' : '单独保存原值字典'}
      </button>
      <ActionPopover className="doc-local-archive" label="本机备份" triggerClassName="text-button" trigger="本机备份">
        <p>包含脱敏正文和原值字典。仅保存到受信任的本机目录。</p>
        <button type="button" disabled={!ready || busy || pending} onClick={() => save('both')}>
          另存含原值的本机备份
        </button>
      </ActionPopover>
    </div>
  );
}

export default function ReproDocuments() {
  const { task, option, edit, ready, busy, targetFile, maximized } = useDocuments();
  const { input, options, output } = task;
  const restore = options.mode === 'restore';
  const [line, setLine] = useState<number>();
  const language = /^\s*[[{]/.test(input)
    ? 'json'
    : /\b(?:select|insert|update|delete|from|join)\b/i.test(input)
      ? 'sql'
      : 'text';
  const firstChange = useMemo(() => {
    if (!ready) return;
    const before = input.split('\n');
    const index = output.split('\n').findIndex((s, i) => s !== before[i]);
    return index === -1 ? undefined : index + 1;
  }, [input, output, ready]);
  const highlight = ready ? (line ?? firstChange) : undefined;
  // An earlier workspace can have requested a dictionary as its main output.
  // Re-run that task in body-only mode before allowing any result action.
  const legacy = !!options.outputPart && options.outputPart !== 'text';
  useEffect(() => {
    if (legacy && !busy) option({ outputPart: 'text' });
  }, [legacy, busy]);
  const active = ready && !legacy;
  const title = restore ? '还原正文' : '脱敏正文';
  const change = (_a: number, _b: number, line: number) => setLine(line);
  const swap = (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        edit({
          input: options.target ?? '',
          fileName: options.targetFileName || undefined,
          encoding: options.targetEncoding || undefined,
          options: {
            ...options,
            target: input,
            targetFileName: task.fileName ?? '',
            targetEncoding: task.encoding ?? '',
          },
        });
      }}
    >
      <ArrowLeftRight size={14} />
      交换正文与字典
    </button>
  );

  return (
    <DocumentFrame
      inputLabel={restore ? '脱敏文本' : '原文'}
      outputLabel={active ? title : '生成' + title}
      second={restore ? '原值字典' : undefined}
      inputExtra={restore ? swap : undefined}
      accept=".sql,.json,.log,.txt"
      showRouting={active}
      allowLayout
      commands={
        !restore ? (
          <ActionPopover
            className="doc-rules"
            label="自定义规则"
            triggerClassName="text-button"
            trigger="自定义规则"
            keepOpen
          >
            <label>
              命名空间种子
              <input
                aria-label="命名空间种子"
                disabled={busy}
                value={options.namespace ?? ''}
                onChange={(e) => option({ namespace: e.target.value })}
              />
            </label>
            <label>
              额外替换词
              <textarea
                aria-label="额外替换词"
                rows={3}
                disabled={busy}
                value={options.terms ?? ''}
                placeholder="用逗号或换行分隔"
                onChange={(e) => option({ terms: e.target.value })}
              />
            </label>
          </ActionPopover>
        ) : (
          <button type="button" className="text-button" onClick={() => targetFile.current?.click()}>
            <FileUp size={14} />
            导入原值字典
          </button>
        )
      }
      settings={
        <>
          <SegmentedControl
            label="脱敏方式"
            value={restore ? 'restore' : 'anonymize'}
            options={[
              { value: 'anonymize', label: '保形脱敏' },
              { value: 'restore', label: '凭字典还原' },
            ]}
            onChange={(mode) => {
              setLine(undefined);
              option({ mode, outputPart: 'text' });
            }}
            disabled={busy}
          />
          {!restore && <span className="rp-scope">仅脱敏正文 · {options.namespace || 'devkit-repro'}</span>}
        </>
      }
    >
      <DocumentPair single={(!restore && !active) || !!maximized}>
        <DocumentCode
          side="input"
          title={restore ? '脱敏文本' : language === 'text' ? '原始日志' : '原始 ' + language.toUpperCase()}
          language={language}
          highlight={highlight}
          onCursor={change}
          placeholder="粘贴 SQL、JSON 或日志"
        />
        {restore && (
          <DocumentCode
            side="target"
            title="原值字典 JSON"
            language="json"
            label="反向映射字典 JSON"
            actions={
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => edit({ options: { ...options, target: '', targetFileName: '', targetEncoding: '' } })}
              >
                清空字典
              </button>
            }
            placeholder="粘贴配套字典，或导入本地 JSON 文件"
          />
        )}
        {active && !restore && (
          <DocumentCode
            side="output"
            title={title}
            language={language}
            highlight={highlight}
            onCursor={change}
            footer="只含正文 · 不含原值字典"
          />
        )}
      </DocumentPair>
      {active && restore && (
        <DocumentCode
          side="output"
          title={title}
          language={language}
          highlight={highlight}
          onCursor={change}
          footer="包含还原后的原值，请谨慎保管"
        />
      )}
      {active && !restore && !maximized && <DictionaryActions />}
    </DocumentFrame>
  );
}
