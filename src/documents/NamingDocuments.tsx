import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Copy, Pencil } from 'lucide-react';
import { useDocuments } from './document-context';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { usePages, ReportCard } from '../analysis/ReportControls';
import DocumentRail, { useDocumentRail } from './DocumentRail';
import SegmentedControl from '../SegmentedControl';
import { families, family, type Group, namingInfo, spellingPreview, lineChanges } from './names';
import { lineIndex } from './source-range';
import './names.css';

function NameRail({
  choose,
  fullText,
  rail,
}: {
  choose: (mode: string) => void;
  fullText: () => void;
  rail: ReturnType<typeof useDocumentRail>;
}) {
  const { busy } = useDocuments();
  return (
    <DocumentRail
      rail={rail}
      results={
        <button className="text-button" onClick={fullText}>
          查看完整结果
        </button>
      }
    >
      <section>
        <h3>常用操作</h3>
        {families.lines.map(([mode, title]) => (
          <button key={mode} className="text-button" disabled={busy} onClick={() => choose(mode)}>
            {title}
            <ChevronRight size={14} />
          </button>
        ))}
      </section>
    </DocumentRail>
  );
}

export default function NamingDocuments() {
  const { task, busy, ready, width, option, copy, focusDocument, maximized } = useDocuments();
  const { input, options, output } = task;
  const mode = options.mode ?? 'camel';
  const group = family(mode);
  const [line, select] = useState(1);
  const [view, show] = useState<'table' | 'editing' | 'result'>('table');
  const saved = useRef<Record<Group, string>>({ naming: 'camel', capitalization: 'upper', lines: 'dedupe' });
  const table = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  const sheet = useRef<HTMLDivElement>(null);
  const rail = useDocumentRail('命名与整理', width >= 1050, '展开命名与整理');
  const preview = useMemo(() => spellingPreview(input, mode), [input, mode]);
  const info = useMemo(() => (ready ? namingInfo(input, output, mode) : undefined), [ready, input, output, mode]);
  const changes = useMemo(() => ready ? lineChanges(input, output, mode) : undefined, [input, output, ready, mode]);
  const pairs = info?.rows ?? changes?.rows;
  const presenting = !!pairs && view === 'table';
  const source = !ready || view === 'editing' || (!pairs && view !== 'result');
  const pages = usePages(pairs ?? [], 80, input, '逐行对照');
  const selected = Math.min(pairs?.length ?? line, line);
  useEffect(() => {
    if (ready) show('table');
  }, [ready]);
  useEffect(() => {
    select(1);
    scroll.current = 0;
  }, [input]);
  useEffect(() => {
    saved.current[group] = mode;
  }, [group, mode]);
  function switchMode(next: string) {
    if (next === mode && ready) {
      show('table');
      return;
    }
    option({ mode: next }, !!input);
  }
  function edit(n?: number) {
    show('editing');
    if (n) select(n);
    focusDocument('input', n ? lineIndex(input.replace(/\r\n?/g, '\n')).starts[n - 1] : undefined);
  }
  function back() {
    show('table');
    requestAnimationFrame(() => {
      if (!pairs) {
        focusDocument('output');
        return;
      }
      if (sheet.current) sheet.current.scrollTop = scroll.current;
      const row = table.current?.querySelector<HTMLElement>('[aria-pressed=true]');
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: 'nearest' });
    });
  }
  function fullText() {
    show('result');
    focusDocument('output');
  }
  const name = families[group].find(([value]) => value === mode)?.[1].split(' ')[0];
  const counts = info && (
    <div className="rp-line name-counts">
      {info.changed == null ? (
        <span>
          输入 {info.source} 行 · 输出 {info.result} 行
        </span>
      ) : (
        <span>
          更改 {info.changed} 行 · 共 {info.source} 行
        </span>
      )}
      {changes && (
        <>
          <span>{mode === 'sort' ? '移动 ' + changes.moved + ' 行' : '删除 ' + changes.removed + ' 行'}
            {mode === 'trim' && ' · 修剪 ' + changes.trimmed + ' 行'}</span>
          {Array.from(new Set([changes.first, changes.last])).filter(Boolean).map((n, i) => (
            <button type="button" className="text-button" key={n} onClick={() => {
              if (pairs) pages.change(Math.floor((n - 1) / 80));
              edit(n);
            }}>{i ? '末处' : '首处'}变化 · 第 {n} 行</button>
          ))}
        </>
      )}
      <details>
        <summary>字数详情</summary>
        <p>
          输入 {input.length.toLocaleString()} · 输出 {output.length.toLocaleString()} 个 UTF-16 码元
        </p>
      </details>
    </div>
  );
  return (
    <DocumentFrame
      sidePanel={
        rail.expanded ? <NameRail rail={rail} choose={switchMode} fullText={fullText} /> : undefined
      }
      commands={
        <>
          {rail.opener}
          {presenting && (
            <button className="text-button" onClick={fullText}>
              查看完整结果
            </button>
          )}
        </>
      }
      settings={
        <>
          <SegmentedControl
            label="转换方式"
            value={group}
            disabled={busy}
            options={[
              { value: 'naming', label: '命名格式' },
              { value: 'capitalization', label: '大小写' },
              { value: 'lines', label: '整理行' },
            ]}
            onChange={(value) => switchMode(saved.current[value])}
          />
          {group === 'naming' ? (
            <select aria-label="命名样式" value={mode} disabled={busy} onChange={(e) => switchMode(e.target.value)}>
              {families.naming.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          ) : (
            <SegmentedControl
              label={group === 'lines' ? '行处理' : '大小写样式'}
              disabled={busy}
              value={mode}
              options={families[group].map(([value, label]) => ({ value, label }))}
              onChange={switchMode}
            />
          )}
          {view === 'editing' && changes && !pairs && (
            <button type="button" className="text-button" onClick={fullText}>查看完整结果</button>
          )}
          {view !== 'table' && pairs && (
            <button type="button" className="text-button" onClick={back}>
              返回对照
            </button>
          )}
        </>
      }
      outputLabel={ready ? '整理结果' : '开始转换'}
      onShow={(side) => {
        if (side === 'input') edit();
        else if (pairs) back();
        else fullText();
        return true;
      }}
    >
      {!!preview.length && !maximized && (
        <div className="rp-line name-sample">
          <strong>首行预览</strong>
          <code>{input.split(/\r\n?|\n/, 1)[0]}</code>
          <span>→</span>
          {preview.map((v) => (
            <button
              key={v.mode}
              type="button"
              className="text-button"
              aria-pressed={v.mode === mode}
              disabled={busy}
              onClick={() => switchMode(v.mode)}
            >
              {v.name}
              <code>{v.text}</code>
            </button>
          ))}
        </div>
      )}
      <div hidden={presenting}>
        <DocumentPair single={!ready || view !== 'table'}>
          <DocumentCode
            side="input"
            title="待整理文本"
            hidden={!source}
            language="text"
            highlight={ready && pairs ? selected : undefined}
            preserveLineEndings
          />
          {ready && !presenting && view !== 'editing' && (
            <DocumentCode
              side="output"
              title="整理结果"
              language="text"
              footer={counts}
              actions={
                view === 'result' ? (
                  <button type="button" className="text-button" onClick={() => edit()}>
                    编辑原文
                  </button>
                ) : undefined
              }
            />
          )}
        </DocumentPair>
      </div>
      {presenting && (
        <div className="name-table output-card" tabIndex={-1} ref={table}>
          <ReportCard
            title="逐行对照"
            actions={
              <>
                <button className="text-button" onClick={() => edit(selected)}>
                  <Pencil size={14} />
                  编辑原文
                </button>
                {pages.pager}
              </>
            }
            footer={
              <>
                {counts}
                <button className="text-button rp-end" onClick={() => void copy(output)}>
                  <Copy size={14} />
                  复制全部结果
                </button>
              </>
            }
          >
            <div
              className="name-sheet"
              ref={sheet}
              onScroll={(event) => {
                scroll.current = event.currentTarget.scrollTop;
              }}
            >
              <div className="name-row name-label">
                <span>行号</span>
                <span>原文</span>
                <span>{name}</span>
              </div>
              {pages.visible.map((r) => (
                <button
                  type="button"
                  className="name-row"
                  tabIndex={
                    r.line === selected ||
                    (!pages.visible.some((item) => item.line === selected) && pages.visible[0] === r)
                      ? 0
                      : -1
                  }
                  aria-pressed={r.line === selected}
                  key={r.line}
                  onClick={() => select(r.line)}
                  onDoubleClick={() => edit(r.line)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      edit(r.line);
                    }
                    if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
                      e.preventDefault();
                      const next = Math.max(1, Math.min(pairs.length, r.line + (e.key === 'ArrowDown' ? 1 : -1)));
                      select(next);
                      pages.change(Math.floor((next - 1) / 80));
                      requestAnimationFrame(() =>
                        table.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus(),
                      );
                    }
                  }}
                >
                  <span>{r.line}</span>
                  <code>{r.name}</code>
                  <code>{r.result}</code>
                </button>
              ))}
              {!pairs.length && <p>原文为空。</p>}
            </div>
          </ReportCard>
        </div>
      )}
    </DocumentFrame>
  );
}
