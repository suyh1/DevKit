import { createContext, useContext, useLayoutEffect } from 'react';
import { useBeforeUnload } from './Confirmation';

export const SessionTransfers = createContext<{ id: number; summaries: Map<number, string> } | null>(null);

export function transferSummary(running: number, waiting: number, held: number, failed: number) {
  return [
    running && `${running} 项传输中`,
    waiting && `${waiting} 项等待`,
    held && `${held} 项暂存`,
    failed && `${failed} 项失败待重试`,
  ].filter(Boolean).join('、');
}

export function useSessionTransfers(summary: string) {
  const session = useContext(SessionTransfers);
  useBeforeUnload(!!summary);
  useLayoutEffect(() => {
    if (!session || !summary) return;
    session.summaries.set(session.id, summary);
    return () => { session.summaries.delete(session.id); };
  }, [session, summary]);
}
