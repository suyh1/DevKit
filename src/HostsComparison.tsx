import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import SegmentedControl from './SegmentedControl';
import ResultPager from './ResultPager';
import { usePageSlice } from './usePageSlice';
import { alignHosts, type Pair } from './hosts-comparison';
import { ChevronDown, ChevronUp } from 'lucide-react';

function HostLine({ value, changed }: { value: Pair['before']; changed?: 'add' | 'remove' }) {
  if (!value) return <div className="network-alignment" aria-hidden="true" />;
  const parts = /^(\s*[\da-fA-F:.]+)(\s+.+)$/.exec(value.text);
  return (
    <div className="network-code" data-change={changed}>
      <span>{value.line}</span>
      <code>
        {parts ? (
          <>
            <b>{parts[1]}</b>
            {parts[2]}
          </>
        ) : (
          value.text
        )}
      </code>
    </div>
  );
}

type Props = {
  before: string;
  after: string;
  confirm?: boolean;
  scope: string;
  draft?: boolean;
  enabled?: boolean;
  editor?: ReactNode;
  editing?: boolean;
  onMode?: (edit: boolean) => void;
};
export default function HostsComparison({
  before,
  after,
  confirm = false,
  scope,
  draft = false,
  editor,
  editing = false,
  onMode,
  enabled,
}: Props) {
  const [raw, setRaw] = useState(confirm);
  const result = useMemo(() => alignHosts(before, after, raw), [before, after, raw]);
  const { rows, added, removed, aligned } = result;
  const pages = usePageSlice(rows, scope + String(raw), 400);
  const viewport = useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = useState(false);
  const [last, setLast] = useState(false);
  const stick = useRef(false);
  const measure = useCallback(() => {
    const box = viewport.current;
    if (!box || !box.clientHeight) return;
    const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 1;
    setScrollable(box.scrollHeight > box.clientHeight + 1);
    setLast(atEnd);
    stick.current = atEnd && box.scrollHeight > box.clientHeight;
  }, []);
  const scroll = useCallback(
    (end: boolean) => {
      const box = viewport.current;
      if (!box) return;
      box.scrollTop = end ? box.scrollHeight : 0;
      measure();
    },
    [measure],
  );
  const jump = useRef<boolean | undefined>(undefined);
  function locate(end: boolean) {
    const target = end ? Math.max(pages.pages - 1, 0) : 0;
    if (target === pages.page) scroll(end);
    else {
      jump.current = end;
      pages.onPage(target);
    }
    viewport.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    const box = viewport.current;
    if (!box) return;
    if (jump.current !== undefined) {
      scroll(jump.current);
      jump.current = undefined;
    } else if (!editing && box.clientHeight && stick.current) scroll(true);
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (stick.current) scroll(true);
        else measure();
      });
    });
    observer.observe(box);
    measure();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [editing, pages.page, rows, measure, scroll]);
  const summary = !aligned
    ? '文件较大，按原始行号并排查看'
    : [added ? '新增 ' + added + ' 行' : '', removed ? '移除 ' + removed + ' 行' : ''].filter(Boolean).join(' · ') ||
      (before === after ? '内容一致' : raw ? '换行或文件末尾有变化' : '映射无变化');
  const atEnd = last && pages.page === Math.max(0, pages.pages - 1);
  return (
    <section className="hosts-comparison" data-confirm={confirm}>
      <header>
        <h2>hosts</h2>
        <span data-modified={before !== after} className="network-diff-count">
          {summary}
        </span>
        {onMode && (
          <SegmentedControl
            label="Hosts 视图"
            value={editing ? 'edit' : 'compare'}
            options={[
              { value: 'edit', label: '编辑' },
              { value: 'compare', label: '差异预览' },
            ]}
            onChange={(value) => onMode(value === 'edit')}
          />
        )}
      </header>
      {editor && (
        <div className="network-edit" hidden={!editing}>
          {editor}
        </div>
      )}
      <div hidden={editing}>
        <div className="network-cols">
          <strong>系统原文</strong>
          <strong>{confirm ? '合并内容' : draft ? '应用预览 · 草稿' : '应用预览'}</strong>
        </div>
        <div
          className="network-lines"
          style={{ '--host-line-width': Math.max(3, String(rows.length).length) + 'ch' } as React.CSSProperties}
          aria-label="Hosts 双栏比对"
          tabIndex={0}
          ref={viewport}
          onScroll={measure}
          onKeyDown={(e) => {
            if (e.key === 'End' || e.key === 'Home') {
              e.preventDefault();
              locate(e.key === 'End');
            }
          }}
        >
          {pages.items.length ? (
            pages.items.map(({ before, after, added, removed }, i) => (
              <div className="network-pair" key={i}>
                <HostLine value={before} changed={removed ? 'remove' : undefined} />
                <HostLine value={after} changed={added ? 'add' : undefined} />
              </div>
            ))
          ) : (
            <p className="network-empty">没有可比较的记录</p>
          )}
        </div>
        <footer className="network-compare-footer">
          {!confirm && (
            <span>
              {draft ? '草稿未保存 · ' : ''}
              {enabled === false ? '当前方案未启用 · ' : ''}
              {added || removed ? `已合并 ${added + removed} 处变化` : '当前比对'} · 仅核对后写入系统
            </span>
          )}
          {!confirm && (
            <button
              className="text-button"
              onClick={() => {
                setRaw(!raw);
                stick.current = false;
                jump.current = false;
              }}
            >
              {raw ? '只看映射' : '显示完整文件'}
            </button>
          )}
          <ResultPager
            label="Hosts 对比分页"
            jumpLabel="跳至文件页"
            {...pages}
            onPage={(page) => {
              jump.current = false;
              pages.onPage(page);
            }}
          />
          {(scrollable || pages.pages > 1) && (
            <button type="button" className="text-button network-jump" onClick={() => locate(!atEnd)}>
              {atEnd ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              {atEnd ? '查看文件开头' : '查看文件末尾'}
            </button>
          )}
        </footer>
      </div>
    </section>
  );
}
