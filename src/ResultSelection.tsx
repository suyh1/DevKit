import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export default function ResultSelection({
  children,
  className = "editor-body output-body",
  onCopy,
}: {
  children: ReactNode;
  className?: string;
  onCopy: (value: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [selection, setSelection] = useState<{ text: string; x: number; top: number; bottom: number }>();
  useLayoutEffect(() => {
    const control = button.current;
    if (!selection || !control) return;
    function place() {
      if (!control || !selection) return;
      const { width, height } = control.getBoundingClientRect();
      const above = selection.top - height - 6;
      const below = selection.bottom + 6;
      control.style.left = Math.max(6, Math.min(innerWidth - width - 6, selection.x)) + 'px';
      control.style.top = Math.max(5, Math.min(innerHeight - height - 6, above >= 5 ? above : below)) + 'px';
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(control);
    return () => observer.disconnect();
  }, [selection]);
  useEffect(() => {
    function update() {
      const selected = window.getSelection();
      const container = ref.current;
      if (
        !selected?.rangeCount ||
        selected.isCollapsed ||
        !container?.contains(selected.anchorNode) ||
        !container.contains(selected.focusNode) ||
        selected.anchorNode?.parentElement?.closest('input,textarea,[contenteditable=true]')
      ) {
        setSelection(undefined);
        return;
      }
      const range = selected.getRangeAt(0);
      const common = range.commonAncestorContainer;
      let left = 0, top = 0, right = innerWidth, bottom = innerHeight;
      // A multiline selection may straddle the edge of an inner scrolling panel.
      for (let el = common instanceof Element ? common : common.parentElement; el; el = el.parentElement) {
        const style = getComputedStyle(el);
        if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
        const box = el.getBoundingClientRect();
        if (style.overflowX !== 'visible') {
          left = Math.max(left, box.left + el.clientLeft);
          right = Math.min(right, box.left + el.clientLeft + el.clientWidth);
        }
        if (style.overflowY !== 'visible') {
          top = Math.max(top, box.top + el.clientTop);
          bottom = Math.min(bottom, box.top + el.clientTop + el.clientHeight);
        }
      }
      const visible = Array.from(range.getClientRects()).filter(box =>
        Math.min(box.right, right) > Math.max(box.left, left) &&
        Math.min(box.bottom, bottom) > Math.max(box.top, top));
      if (!visible.length || container.closest('[inert], [hidden]')) {
        setSelection(undefined);
        return;
      }
      setSelection({
        text: selected.toString(),
        x: Math.max(left, visible[0].left),
        top: Math.max(top, visible[0].top),
        bottom: Math.min(bottom, visible[visible.length - 1].bottom),
      });
    }
    const observer = new ResizeObserver(update);
    if (ref.current) observer.observe(ref.current);
    window.addEventListener('resize', update);
    document.addEventListener('selectionchange', update);
    window.addEventListener('scroll', update, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      document.removeEventListener('selectionchange', update);
      window.removeEventListener('scroll', update, true);
    };
  }, []);
  return (
    <div className={className} ref={ref}>
      {children}
      {selection?.text &&
        createPortal(
          <button
            className="selection-copy"
            ref={button}
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onCopy(selection.text)}
          >
            复制选区 · {selection.text.split(/\r\n?|\n/).length} 行
          </button>,
          document.body,
        )}
    </div>
  );
}
