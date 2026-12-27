import { useEffect, useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { hostAccessLabel, hostRole } from './lan-api';
import type { HostGroup } from './lan-api';
import { canOperateJar, canOperateNginx, canWriteWorkspace, remoteAccess } from './workspace-remote';

type Inventory = { groups?: HostGroup[]; platform: string; revision: number; instances: { id: string; hostId?: string }[] };
type Request = <T>(action: 'get' | 'statuses', payload: { scope: string; hostId?: string }) => Promise<T>;
const phaseLabel = { connecting: '正在连接', deploying: '正在部署远程管理程序', reading: '正在读取实例', ready: '已连接', failed: '读取失败' };

// Share the request budget across both workspaces. Keep slots available for
// local inventory, the active session and user initiated operations.
const waiting: { preferred: () => boolean; start: () => void }[] = [];
let running = 0;
function schedule<T>(preferred: () => boolean, read: () => Promise<T>) {
  return new Promise<T>((resolve, reject) => {
    const drain = () => {
      if (running >= 4 || !waiting.length) return;
      const index = waiting.findIndex(job => job.preferred());
      waiting.splice(Math.max(0, index), 1)[0].start();
    };
    waiting.push({ preferred, start: () => {
      running++;
      read().then(resolve, reject).finally(() => { running--; drain(); });
    } });
    drain();
  });
}

export function useHostInventory<S extends Inventory, T extends { id: string }>(
  module: 'jar' | 'nginx', request: Request, state: S | null, setState: Dispatch<SetStateAction<S | null>>, setStatuses: Dispatch<SetStateAction<T[]>>, active: boolean, priority?: string | null,
) {
  const enabled = useRef(active);
  enabled.current = active;
  const currentHost = useRef(priority);
  currentHost.current = priority;
  const generation = useRef(0);
  function remote<T>(action: 'get' | 'statuses', id: string, revision: number) {
    return schedule(() => currentHost.current === id, async () => {
      if (!enabled.current || revision !== generation.current) return;
      return request<T>(action, { scope: 'inventory-host', hostId: id });
    });
  }
  const pending = useRef(new Map<string, number>());
  // Progress is reported by the connection, which can be ready before its
  // instance list arrives. Keep track of actual inventory reads separately.
  const unfinished = useRef(new Set<string>());
  const statusPending = useRef(new Set<string>());
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => () => { generation.current++; pending.current.clear(); }, [active]);
  useEffect(() => {
    if (!active) return;
    let checking = false;
    const timer = setInterval(() => {
      if (checking || !pending.current.size || document.hidden) return;
      checking = true;
      const revision = generation.current;
      void request<HostGroup[]>('get', { scope: 'inventory-progress' }).then(groups => {
        if (!Array.isArray(groups) || generation.current !== revision) return;
        const phases = new Map(groups.map(group => [group.id, group.phase]));
        setState(current => {
          if (!current?.groups) return current;
          let changed = false;
          const groups = current.groups.map(group => {
            const phase = phases.get(group.id);
            if (pending.current.get(group.id) !== revision || !phase || group.phase === phase) return group;
            changed = true;
            return { ...group, phase };
          });
          return changed ? { ...current, groups } : current;
        });
      }).catch(() => {}).finally(() => { checking = false; });
    }, 900);
    return () => clearInterval(timer);
  }, [request, setState, active]);

  async function statuses(id = '', revision = generation.current) {
    const key = `${revision}:${id}`;
    if (statusPending.current.has(key)) return;
    statusPending.current.add(key);
    try {
      const values = id ? await remote<T[]>('statuses', id, revision)
        : await request<T[]>('statuses', { scope: 'inventory-local' });
      if (!values) return;
      if (generation.current === revision) setStatuses(current => [...current.filter(item => (item.id.includes(':') ? item.id.split(':')[0] : '') !== id), ...values]);
    } catch (failure) {
      if (id && generation.current === revision) {
        setStatuses(current => current.filter(item => !item.id.startsWith(id + ':')));
        setState(prev => prev && { ...prev, groups: prev.groups?.map(group => group.id === id ? { ...group, phase: 'failed', edit: false, control: false, error: (failure as Error).message } : group) });
      }
      throw failure;
    } finally { statusPending.current.delete(key); }
  }

  async function retry(id: string, revision = generation.current) {
    if (!enabled.current || pending.current.get(id) === revision) return;
    unfinished.current.add(id);
    pending.current.set(id, revision);
    // Inventory already marks every remote as connecting. Update the group
    // here only for an explicit retry, avoiding a full map per newly listed host.
    if (latest.current?.groups?.some(group => group.id === id && group.phase === 'failed'))
      setState(prev => prev && { ...prev, groups: prev.groups?.map(group => group.id === id ? { ...group, phase: 'connecting', error: undefined, control: false, edit: false } : group) });
    try {
      const next = await remote<S>('get', id, revision);
      if (!next || generation.current !== revision) return;
      unfinished.current.delete(id);
      setState(prev => prev && { ...prev, instances: [...prev.instances.filter(item => item.hostId !== id), ...next.instances], groups: prev.groups?.map(group => group.id === id ? next.groups?.[0] || group : group) });
      if (next.groups?.[0]?.error) setStatuses(current => current.filter(item => !item.id.startsWith(id + ':')));
      else await statuses(id, revision);
    } catch (failure) {
      if (generation.current === revision) {
        unfinished.current.delete(id);
        setState(prev => prev && { ...prev, groups: prev.groups?.map(group => group.id === id ? { ...group, phase: 'failed', control: false, edit: false, error: (failure as Error).message } : group) });
      }
    } finally { if (pending.current.get(id) === revision) pending.current.delete(id); }
  }

  async function inventory() {
    if (!enabled.current) return;
    const revision = ++generation.current;
    pending.current.clear();
    unfinished.current.clear();
    const base = await request<S>('get', { scope: 'inventory-local' });
    if (generation.current !== revision || !enabled.current) return;
    const old = latest.current;
    const groups = base.groups?.length ? base.groups : [{
      id: '', name: remoteAccess() ? '共享主机' : '本机', platform: base.platform, revision: base.revision,
      edit: canWriteWorkspace(module), control: module === 'jar' ? canOperateJar() : canOperateNginx(),
    }];
    const instances = [...base.instances, ...(old?.instances || []).filter(item => item.hostId && base.groups?.some(group => group.id === item.hostId))];
    const next = { ...base, instances, groups };
    setState(next);
    setStatuses(current => current.filter(item => !item.id.includes(':') || base.groups?.some(group => item.id.startsWith(group.id + ':'))));
    for (const group of groups) if (group.id) unfinished.current.add(group.id);
    resume();
    return next;
  }

  function resume() {
    const preferred = currentHost.current;
    if (preferred && unfinished.current.has(preferred)) void retry(preferred);
    for (const id of unfinished.current) if (id !== preferred) void retry(id);
  }

  async function poll() {
    if (!enabled.current) return;
    const revision = generation.current;
    const groups = latest.current?.groups?.filter(group => group.id && group.phase === 'ready') ?? [];
    groups.sort((a, b) => Number(b.id === currentHost.current) - Number(a.id === currentHost.current));
    for (const group of groups) void statuses(group.id, revision).catch(() => {});
    await statuses('', revision);
  }
  return { inventory, retry, resume, poll, statuses };
}

export function HostProgress({ groups, retry, label }: { label: string; groups?: HostGroup[]; retry: (id: string) => void }) {
  const remotes = groups?.filter(group => group.id) || [];
  if (!remotes.length) return null;
  const failed = remotes.filter(group => group.phase === 'failed').length;
  const ready = remotes.filter(group => !group.phase || group.phase === 'ready').length;
  const pending = remotes.length - ready - failed;
  return <details className="host-progress">
    <summary>{label} · 目标主机 {remotes.length} 台<span className="host-progress-ready">已连接 {ready}</span>
      {pending > 0 && <span className="host-progress-pending">连接中 {pending}</span>}
      {failed > 0 && <span className="host-progress-failed">失败 {failed}</span>}
    </summary>
    <ul aria-label="目标主机连接状态">{remotes.map(group => <li key={group.id} tabIndex={-1} data-phase={group.phase || 'ready'}>
      <strong>{hostRole(group)}</strong><span role="status">{phaseLabel[group.phase || 'ready']}{group.phase === 'ready' && ` · ${hostAccessLabel(group)}`}{group.error && ` · ${group.error}`}{group.checkedAt && ` · 上次成功 ${new Date(group.checkedAt).toLocaleTimeString()}`}</span>
      {group.phase === 'failed' && <button className="text-button" onClick={event => {
        event.currentTarget.closest('li')?.focus({preventScroll:true});
        retry(group.id);
      }}>重试</button>}
    </li>)}</ul>
  </details>;
}
