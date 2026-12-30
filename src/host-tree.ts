import type { LanHost } from './lan-api';

export type ConnectionState = 'connecting' | 'connected' | 'disconnected' | 'failed' | 'open';
export type SessionEntry = { id: number; host: LanHost; provider: string; state: ConnectionState; alias?: string };
export type HostMove = { id: string; anchor?: string; after?: boolean; pinned?: boolean; layoutRevision: string };

export const connectionLabels: Record<ConnectionState, string> = {
  connecting: '连接中', connected: '已连接', disconnected: '未连接', failed: '连接失败', open: '已打开',
};

export function summaryState(sessions: SessionEntry[]): ConnectionState {
  return (['connected', 'connecting', 'failed', 'open'] as const).find(state => sessions.some(s => s.state === state)) ?? 'disconnected';
}

export function sessionToResume(sessions: SessionEntry[], recent?: number) {
  const current = sessions.find(s => s.id === recent);
  const live = (s: SessionEntry) => ['connected', 'connecting', 'open'].includes(s.state);
  return current && live(current) ? current : sessions.find(live) ?? current ?? sessions.at(-1);
}

export function afterSessionClose(remaining: SessionEntry[], hostId: string) {
  return remaining.filter(entry => entry.host.id === hostId).at(-1) ?? remaining.at(-1);
}

export function sessionName(s: SessionEntry, protocol: string) {
  return s.alias || protocol + ' #' + s.id;
}

export function validSessionAlias(value: string) {
  return value.trim().length > 0 && [...value.trim()].length <= 40 && !/[\x00-\x1f\x7f-\x9f]/.test(value);
}

export function directorySection(host: LanHost) {
  return host.pinned ? 'pinned' : 'group:' + (host.group || '');
}

export function inverseHostMove(current: LanHost[], move: HostMove, layoutRevision: string): HostMove | undefined {
  const origin = current.find(h => h.id === move.id);
  if (!origin) return;
  const section = current.filter(h => directorySection(origin) === directorySection(h));
  const idx = section.indexOf(origin);
  const anchor = section[idx + 1] ?? section[idx - 1];
  return {
    id: origin.id, layoutRevision,
    ...(move.pinned === undefined ? {} : { pinned: !!origin.pinned }),
    ...(anchor ? { anchor: anchor.id, after: !section[idx + 1] } : {}),
  };
}

export function directoryWidth(value: number) {
  return Number.isFinite(value) ? Math.max(266, Math.min(420, Math.round(value))) : 318;
}
