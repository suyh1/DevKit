import { measureDirectoryRoom } from './directory-room';
import { useCallback, useRef, useState } from 'react';

// Keep both panes mounted so returning to a long directory preserves its filter and scroll.
export function useDirectoryDetail(label: string) {
  const [showDetail, setShowDetail] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const rowIndex = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const measureSplit = useCallback((node: HTMLDivElement | null) => {
    root.current = node;
    return measureDirectoryRoom(node);
  }, []);
  const back = useRef<HTMLButtonElement>(null);
  const reset = useCallback(() => setShowDetail(false), []);

  function open(source: HTMLElement) {
    opener.current = source;
    rowIndex.current = [...(root.current?.querySelectorAll('aside button') ?? [])].indexOf(source);
    setShowDetail(true);
    if (window.matchMedia('(max-width: 860px)').matches) {
      requestAnimationFrame(() => back.current?.focus());
    }
  }

  function returnToList() {
    reset();
    requestAnimationFrame(() => {
      const rows = root.current?.querySelectorAll<HTMLButtonElement>('aside button:not(:disabled)') ?? [];
      const target = opener.current?.isConnected ? opener.current :
        rows[Math.min(rowIndex.current, rows.length - 1)] ?? root.current?.querySelector<HTMLElement>('aside input');

      target?.focus();
    });
  }

  return {
    split: { ref: measureSplit, 'data-detail-open': showDetail },
    open,
    reset,
    returnToList,
    back: <button ref={back} type="button" className="secondary-button ops-directory-back"
      onClick={returnToList}>返回{label}</button>,
  };
}
