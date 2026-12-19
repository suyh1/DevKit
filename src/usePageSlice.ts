import { useMemo, useState } from 'react';

export function pageWindow<T>(rows: readonly T[], number: number, size: number) {
  const pages = Math.ceil(rows.length / size);
  const page = Math.max(0, Math.min(pages - 1, number));
  const start = page * size;
  return { page, pages, start, items: rows.slice(start, start + size) };
}

// Page coordinates belong to the current filter, not the lifetime of a mounted panel.
export function usePageSlice<T>(rows: readonly T[], scope: string, size = 20) {
  const [cursor, setCursor] = useState({ scope, number: 0 });
  if (cursor.scope !== scope) setCursor({ scope, number: 0 });
  const window = useMemo(() => pageWindow(rows, cursor.number, size), [rows, cursor.number, size]);
  if (cursor.scope === scope && cursor.number !== window.page) setCursor({ scope, number: window.page });
  return { ...window, onPage: (number: number) => setCursor({ scope, number }) };
}
