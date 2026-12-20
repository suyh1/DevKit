import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { remoteRequest } from './workspace-remote';

export type CollabModule = string;
export type PageProps = { active: boolean; edit: boolean };
declare global {
  interface Window {
    devkitCollab?: {
      request(module: CollabModule, action: string, input?: unknown): Promise<{ data?: unknown; error?: string }>;
    };
  }
}
export async function collab<T>(module: CollabModule, action: string, input?: unknown): Promise<T> {
  if (!window.devkitCollab) return remoteRequest<T>(module, action, input);
  const result = await window.devkitCollab.request(module, action, input);
  if (result.error) throw new Error(result.error);
  return result.data as T;
}

// A slow poll must never replace a newer response or apply after leaving the page.
export function useLive<T>(active: boolean, load: () => Promise<T>, interval = 2200) {
  const [value, setValue] = useState<T>(),
    [error, setError] = useState('');
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++sequence.current;
    try {
      const data = await load();
      if (seq === sequence.current) {
        setValue(data);
        setError('');
      }
    } catch (e) {
      if (seq === sequence.current) setError((e as Error).message);
    }
  }, [load]);
  useEffect(() => {
    if (!active) return;
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (!document.hidden) await refresh();
      if (live) timer = setTimeout(poll, interval);
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
      sequence.current++;
    };
  }, [active, refresh, interval]);
  return useMemo(() => ({ value, refresh, error }), [value, refresh, error]);
}
export function useCollabList<T>(module: CollabModule, active: boolean) {
  const cache = useRef<{ version?: string; items: T[] }>({ items: [] });
  const sequence = useRef(0);
  return useLive(
    active,
    useCallback(async () => {
      const ticket = ++sequence.current;
      const base = cache.current;
      const result = await collab<{ version: string; items?: T[] }>(module, 'list', {
        sync: true,
        version: base.version,
        ...(module === 'transfer' && { incremental: true }),
      });
      if (ticket !== sequence.current || !result.items) return cache.current.items;
      let items = result.items;
      if (module === 'transfer') {
        const restored = restoreTransferText(base.items as TextItem[], items as TextItem[]);
        if (restored) items = restored as T[];
        else {
          // Discard an inconsistent delta and ask for a full list once.
          const full = await collab<{version:string; items:T[]}>(module, 'list', {sync:true});
          if (ticket !== sequence.current) return cache.current.items;
          items = full.items;
          result.version = full.version;
        }
      }
      cache.current = { version: result.version, items };
      return items;
    }, [module]),
  );
}
type TextItem = { id: string; locked?: boolean; text?: string; reuseText?: boolean };
export function restoreTransferText(previous: TextItem[], items: TextItem[]) {
  if (!items.some(row => row.reuseText)) return items;
  const known = new Map(previous.filter(row => !row.locked).map(row => [row.id, row.text]));
  for (const row of items) {
    if (!row.reuseText) continue;
    const text = known.get(row.id);
    if (row.locked || text === undefined) return;
    row.text = text;
    delete row.reuseText;
  }
  return items;
}
export function useOperation() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const run = useCallback(async (job: () => Promise<void | string>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    try {
      setMessage((await job()) || '');
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, []);
  return useMemo(() => ({ busy, message, run, clear: () => setMessage('') }), [busy, message, run]);
}
