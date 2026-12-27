import { ChevronLeft, PanelLeft, Undo2 } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import ToolRecipes from '../ToolRecipes';
import { useDocuments } from './document-context';
import './document-rail.css';

// The button that initiated the change is unmounted. Only an explicit
// toggle should move focus. Changing width or loading a result must not.
export function useDocumentRail(
  title: string,
  available: boolean,
  openLabel = title,
  summary?: RefObject<HTMLElement | null>,
) {
  const [collapsed, setCollapsed] = useState(false);
  const opening = useRef<HTMLButtonElement>(null);
  const closing = useRef<HTMLButtonElement>(null);
  const toggled = useRef(false);
  function toggle(value: boolean) {
    toggled.current = true;
    setCollapsed(value);
  }
  useLayoutEffect(() => {
    if (!toggled.current) return;
    toggled.current = false;
    (collapsed ? opening.current : summary?.current ?? closing.current)?.focus();
  }, [collapsed, summary]);

  return {
    title,
    expanded: available && !collapsed,
    closing,
    collapse: () => toggle(true),
    opener: available && collapsed && (
      <button ref={opening} type="button" className="text-button" aria-expanded={false} onClick={() => toggle(false)}>
        <PanelLeft size={14} />
        {openLabel}
      </button>
    ),
  };
}

export default function DocumentRail({
  rail: { title, closing, collapse },
  children,
  results,
  allowWrap = true,
  recipes = true,
}: {
  rail: ReturnType<typeof useDocumentRail>;
  children?: ReactNode;
  results?: ReactNode;
  allowWrap?: boolean;
  recipes?: boolean;
}) {
  const { task, busy, ready, inputActions, headingActions, resultActions, onSample, undo, wrap, toggleWrap, hint } =
    useDocuments();
  return (
    <aside className="report-card doc-rail" aria-label={title}>
      <header className="rp-line">
        <PanelLeft size={16} />
        <h2>{title}</h2>
        <button
          ref={closing}
          type="button"
          className="icon-button rp-end"
          aria-expanded
          aria-label={'收起' + title}
          onClick={collapse}
        >
          <ChevronLeft size={16} />
        </button>
      </header>
      {children}
      <section>
        <h3>输入</h3>
        <div className="rp-line doc-edit-tools">
          {inputActions}
          <button className="text-button" disabled={busy} onClick={onSample}>
            填入示例
          </button>
          {undo && (
            <button type="button" className="text-button" disabled={busy} onClick={undo}>
              <Undo2 size={14} />
              撤销
            </button>
          )}
          {allowWrap && (
            <button className="text-button" aria-pressed={wrap} onClick={toggleWrap}>
              自动换行
            </button>
          )}
        </div>
      </section>
      {ready && (
        <section>
          <h3>结果</h3>
          <div className="rp-line doc-results">
            {results}
            {resultActions}
          </div>
        </section>
      )}
      <section className="rp-line doc-other">
        {recipes && <ToolRecipes input={task.input} />}
        {headingActions}
        <details>
          <summary>帮助</summary>
          <p>{hint} 文件最多 8 MB，正文最多 200 万字符。</p>
        </details>
      </section>
    </aside>
  );
}
