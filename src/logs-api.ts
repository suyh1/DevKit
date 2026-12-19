import { remoteRequest, remoteAccess } from './workspace-remote';
export type LogSource = { id: string; kind: 'jar' | 'nginx'; instanceId: string; name: string; path: string; mode: 'file' | 'console'; hostId?: string; hostName?: string };
export type LogCursor = { kind: string; identity: string; offset: number; anchor?: string };
export type LogRead = { id: string; text?: string; cursor?: LogCursor | null; reset?: boolean; truncated?: boolean; checkedAt?: string; error?: string; available?: boolean; more?: boolean };
export type LogCatalog = { sources: LogSource[]; warnings: string[]; hosts?: { id: string; name: string }[] };
declare global { interface Window { devkitLogs?: { request(action: string, payload?: unknown): Promise<unknown> } } }
export const canExportLogs = () => !!window.devkitLogs || !!remoteAccess()?.services?.logs.export;
export const canReadRawLogs = () => !!window.devkitLogs || !!remoteAccess()?.services?.logs.raw;
export async function logsRequest<T>(action: 'sources' | 'read' | 'export', payload?: unknown, signal?: AbortSignal): Promise<T> {
  if (!window.devkitLogs) return remoteRequest<T>('logs', action, payload, signal);
  const response = await window.devkitLogs.request(action, payload) as { data: T; error?: string };
  if (response.error) throw new Error(response.error);
  return response.data;
}
export async function eachRemoteLogCatalog(
  hosts: LogCatalog['hosts'], live: () => boolean,
  receive: (host: NonNullable<LogCatalog['hosts']>[number], catalog: LogCatalog) => void,
  failed: (host: NonNullable<LogCatalog['hosts']>[number], error: Error) => void,
  signal?: AbortSignal,
) {
  const pending = [...(hosts || [])];
  await Promise.all([0, 1].map(async () => {
    while (pending.length && live()) {
      const host = pending.shift()!;
      try {
        const result = await logsRequest<LogCatalog>('sources', { hostId: host.id }, signal);
        if (live()) receive(host, result);
      } catch (error) { if (live()) failed(host, error as Error); }
    }
  }));
}

type PendingLogRead = {
  id: string; cursor: LogCursor | null; raw: boolean; signal: AbortSignal;
  resolve: (value: LogRead) => void; reject: (error: unknown) => void;
};
let pendingReads: PendingLogRead[] = [];

export function readLiveLog(id: string, cursor: LogCursor | null, raw: boolean, signal: AbortSignal) {
  return new Promise<LogRead>((resolve, reject) => {
    pendingReads.push({ id, cursor, raw, signal, resolve, reject });
    if (pendingReads.length === 1) window.setTimeout(flushLiveReads, 30);
  });
}

function flushLiveReads() {
  const reads = pendingReads;
  pendingReads = [];
  const batches = new Map<string, PendingLogRead[]>();
  for (const item of reads) {
    if (item.signal.aborted) { item.reject(item.signal.reason); continue; }
    const key = String(item.raw) + (item.id.includes(':') ? 'remote' : 'local');
    const group = batches.get(key) ?? [];
    group.push(item); batches.set(key, group);
  }
  for (const group of batches.values()) for (let start = 0; start < group.length; start += 4) {
    const part = group.slice(start, start + 4);
    void logsRequest<{ results: LogRead[] }>('read', { raw: part[0].raw, sources: part.map(({ id, cursor }) => ({ id, cursor })) })
      .then(({ results }) => {
        for (const item of part) item.resolve(results.find(result => result.id === item.id) || { id: item.id, error: '主机未返回日志来源。' });
      }, error => { for (const item of part) item.reject(error); });
  }
}
