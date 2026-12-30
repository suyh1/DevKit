import { builtInWorkspaces, isEntryKey } from '../shared/workspace-plugins.mjs';
import type { SharingServices } from '../shared/sharing.mjs';
export type RemoteAccess = {
  services?: SharingServices;
  role: "viewer" | "editor" | "owner";
  nginxControl?: boolean;
  visitor?: string;
  remoteAdmin?: boolean;
  draftIdentity?: string;
  projectScopeId?: string;
};
let access: RemoteAccess | null = null;
export const setRemoteAccess = (value: RemoteAccess | null) => {
  access = value;
};
export const remoteAccess = () => access;

type WorkspaceSection = SharingServices[string];
export function workspaceGrantEnabled<T extends WorkspaceSection>(section: T | undefined, key: keyof T) {
  return section?.enabled === true && Object.hasOwn(section, key) && section[key] === true;
}
export const canEditSection = (section: WorkspaceSection | undefined) => workspaceGrantEnabled(section, 'edit');

// Desktop requests run as the owner. Only sessions without a service map use
// the old role flags. A missing or disabled section never inherits that role.
type ManagedWorkspace = 'nginx' | 'http' | 'jar' | 'monitor';
function canUse<M extends ManagedWorkspace | 'logs'>(
  module: M, key: keyof SharingServices[M], legacy?: (session: RemoteAccess) => boolean,
) {
  if (!access) return true;
  if (!access.services) return legacy?.(access) ?? false;
  return workspaceGrantEnabled(access.services[module], key);
}
const legacyWriter = (session: RemoteAccess) => session.role !== 'viewer';
export const canWriteWorkspace = (module: ManagedWorkspace) => canUse(module, 'edit', legacyWriter);
export const canOperateMonitor = () => canUse('monitor', 'control');
export const canOperateJar = () => canUse('jar', 'control');
export const canReadWorkspaceLogs = (module: 'jar' | 'nginx') => canUse('logs', module);
export const canOperateNginx = () => canUse('nginx', 'control', session => legacyWriter(session) && session.nginxControl === true);
export const canSendHttp = () => canUse('http', 'send', legacyWriter);
let requestError = '', sessionLocked = false;
export function setSharedRequestError(error: string, locked = false) {
  requestError = error;
  sessionLocked = locked;
}
export async function fetchSharedHost(path: string, options: RequestInit) {
  if (sessionLocked && !path.startsWith('/api/sharing/')) throw new Error(requestError);
  if (access && /^\/api\/(?:projects|monitor)\//.test(path)) {
    const headers = new Headers(options.headers);
    headers.set('X-DevKit-Project-Scope', access.projectScopeId ?? 'full');
    options = { ...options, headers };
  }
  try {
    return await fetch(path, { ...options, credentials: 'same-origin' });
  } catch (failure) {
    if (options.signal?.aborted || !(failure instanceof TypeError)) throw failure;
    throw new Error('与共享主机的连接已中断。请检查连接后重试。', { cause: failure });
  }
}

export async function remoteResponse(path: string, options: RequestInit) {
  const requestAccess = access;
  const response = await fetchSharedHost(path, options);
  if (response.status === 401 && requestAccess === access) window.dispatchEvent(new Event('devkit:session-required'));
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw Object.assign(new Error(result.error || `请求失败（${response.status}）`), { status: response.status });
  }
  return response;
}
export async function remoteRequest<T>(
  module: string,
  action: string,
  payload?: unknown,
  signal?: AbortSignal,
  options?: { keepalive?: boolean },
): Promise<T> {
  if ((!/^[a-z][a-z0-9-]*$/.test(module) && !isEntryKey(module,'workspaces')) || !/^[a-zA-Z0-9_-]+$/.test(action)) throw Error('无效的工作区请求。');
  if (requestError && !builtInWorkspaces.has(module)) throw new Error(requestError);
  const route = module === 'transfer' ? `api/transfer/${action}` : `/api/${encodeURIComponent(module)}/${action}`;
  const response = await remoteResponse(route, {
    method: "POST",
    signal,
    keepalive: options?.keepalive === true || module === 'transfer' && action === 'remove' || module === 'jar' && action === 'console-release' || module === 'lan-hosts' && ['terminal-close', 'scan-cancel'].includes(action),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload ?? {}),
  });
  return await response.json() as T;
}
