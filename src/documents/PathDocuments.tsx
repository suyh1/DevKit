import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Copy, LocateFixed } from 'lucide-react';
import { TextInput } from '../TextControl';
import ActionPopover from '../ActionPopover';
import { inspectJsonPath } from '../developer';
import { usePages } from '../analysis/ReportControls';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { useDocuments } from './document-context';
import { lineIndex, shortPath } from './source-range';
import { describeLines } from './sheet-preview';

const examples = ['$.users[*].name', '$.user.name', '$.users[0]', '$["user.name"]', '$[*]', '$'];
function displayValue(raw: string) {
  if (raw.startsWith('"')) return JSON.parse(raw) || '""';
  return raw;
}

export default function PathDocuments() {
  const { task, option, ready, busy, copy, onRun, focusDocument } = useDocuments();
  const { input, options } = task;
  const path = options.path ?? '';
  const [index, select] = useState(0);
  const [all, showAll] = useState(false);
  const pattern = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { hits, miss } = useMemo(() => {
    if (!ready) return { hits: [], miss: undefined };
    try {
      const { line } = lineIndex(input);
      const { matches, miss } = inspectJsonPath(input, path || '$');
      const hits = matches.map(({ node, path }, n) => ({
        node,
        path: shortPath(path),
        first: line(node.start),
        last: line(node.end - 1),
        n,
      }));
      return { hits, miss };
    } catch {
      return { hits: [], miss: undefined };
    }
  }, [input, path, ready]);
  const pages = usePages(hits, 40, path, '匹配项');
  const selected = hits[index];
  useEffect(() => {
    select(0);
    showAll(false);
    pages.change(0);
  }, [input, path]);
  const focusHit = (number: number) => {
    const n = Math.min(hits.length - 1, Math.max(0, number));
    if (n < 0) return;
    showAll(false);
    select(n);
    pages.change(Math.floor(n / 40));
    requestAnimationFrame(() => list.current?.querySelector<HTMLButtonElement>('[data-index="' + n + '"]')?.focus());
  };
  const error = /路径第 (\d+) 个字符/.exec(task.error || '');
  const problem = error ? Number(error[1]) - 1 : path.length > 2000 ? 2000 : !path.startsWith('$') ? 0 : undefined;
  function editPath(position?: number) {
    const field = pattern.current;
    field?.focus();
    if (position != null) field?.setSelectionRange(position, position + 1);
  }
  const controls = (
    <div className="rp-line doc-path-entry">
      <label>
        路径
        <TextInput
          value={path}
          ref={pattern}
          spellCheck={false}
          placeholder="$.users[*].name"
          disabled={busy}
          aria-invalid={!!task.error && problem !== undefined}
          onChange={(e) => option({ path: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
              e.preventDefault();
              onRun();
            }
            if (e.key === 'ArrowDown' && hits.length) {
              e.preventDefault();
              focusHit(0);
            }
          }}
        />
      </label>
      <ActionPopover
        className="doc-path-samples"
        triggerClassName="text-button"
        label="路径示例"
        trigger={
          <>
            示例
            <ChevronDown size={14} />
          </>
        }
      >
        {examples.map((example) => (
          <button
            type="button"
            key={example}
            disabled={busy}
            onClick={() => {
              option({ path: example });
              requestAnimationFrame(() => editPath());
            }}
          >
            <code>{example}</code>
          </button>
        ))}
      </ActionPopover>
    </div>
  );
  const results = (
    <div className="doc-matches" ref={list}>
      {!hits.length && (
        <div className="rp-line">
          <span>没有匹配项</span>
          {miss && <span className="rp-scope" style={{ overflowWrap: 'anywhere' }}>
            最后匹配到 <code>{shortPath(miss.parent)}</code>。
            {miss.choices.length ? '可尝试 ' + miss.choices.join('、') : '没有可列出的子键。'}
          </span>}
          <button className="text-button" onClick={() => editPath(miss?.offset)}>
            修改路径
          </button>
        </div>
      )}
      {pages.visible.map(({ node, path, first, last, n }) => (
        <article
          key={n}
          data-selected={n === index}
          onKeyDown={(e) => {
            const next =
              e.key === 'ArrowDown'
                ? n + 1
                : e.key === 'ArrowUp'
                  ? n - 1
                  : e.key === 'Home'
                    ? 0
                    : e.key === 'End'
                      ? hits.length - 1
                      : null;
            if (next != null) {
              e.preventDefault();
              focusHit(next);
            }
          }}
        >
          <button
            type="button"
            data-index={n}
            aria-label={'匹配 ' + (n + 1) + ' · ' + path}
            aria-pressed={n === index}
            onFocus={() => select(n)}
            onClick={() => {
              select(n);
              focusDocument('input', node.start);
            }}
          >
            {hits.length > 1 && <span>匹配 {n + 1}</span>}
            <strong>{displayValue(node.raw)}</strong>
            <code>{path}</code>
          </button>
          <div className="rp-line">
            <button
              type="button"
              className="text-button"
              onClick={() => {
                select(n);
                focusDocument('input', node.start);
              }}
            >
              <LocateFixed size={14} />
              {describeLines({ first, last })}
            </button>
            <button type="button" className="text-button rp-end" onClick={() => void copy(node.raw)}>
              <Copy size={14} />
              复制原值
            </button>
            <button type="button" className="text-button" onClick={() => void copy(path)}>
              复制路径
            </button>
          </div>
        </article>
      ))}
    </div>
  );
  return (
    <DocumentFrame
      settings={controls}
      outputLabel="匹配结果"
      allowLayout
      accept=".json,.txt"
      problem={
        problem !== undefined && (
          <button type="button" onClick={() => editPath(problem)}>
            定位路径第 {problem + 1} 个字符
          </button>
        )
      }
      help={<p>按 Enter 提取，方向键 ↓ 进入首个结果，上下键切换。复制原值时保留 JSON 字符串引号和原始数值。</p>}
    >
      <DocumentPair single={!ready} initialRatio={60}>
        <DocumentCode
          side="input"
          title="JSON 文档"
          language="json"
          highlight={selected?.first}
          highlightEnd={selected?.last}
          placeholder="粘贴或拖入 JSON 文档"
          onCursor={(offset) => {
            const item = hits.find((hit) => hit.node.start <= offset && hit.node.end >= offset);
            if (item) {
              select(item.n);
              pages.change(Math.floor(item.n / 40));
            }
          }}
          footer={
            selected ? (
              <>
                <span>{describeLines(selected)}</span>
                <code className="doc-element-path">{selected.path}</code>
              </>
            ) : undefined
          }
        />
        {ready && (
          <DocumentCode
            side="output"
            title={'命中 ' + hits.length + ' 项'}
            language="json"
            actions={
              <button type="button" className="text-button" onClick={() => showAll(!all)}>
                {all ? '逐项查看' : '完整结果'}
              </button>
            }
            hideTools={!all}
            body={all ? undefined : results}
            footer={
              all ? undefined : (
                <>
                  {pages.pager}
                  <span className="rp-scope">完整结果为 JSON 数组</span>
                  <button type="button" className="text-button rp-end" onClick={() => void copy(task.output)}>
                    复制全部结果
                  </button>
                </>
              )
            }
          />
        )}
      </DocumentPair>
    </DocumentFrame>
  );
}
