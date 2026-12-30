import type { ProjectState } from "../shared/projects.mjs";
import type { PluginBackupRecord } from "../shared/plugin-recovery.mjs";
import type { SharingServices } from '../shared/sharing.mjs';
import { fetchSharedHost, remoteAccess } from './workspace-remote';

export type ProjectAction =
  | "session"
  | "get"
  | "save"
  | "snapshots"
  | "snapshot"
  | "storage"
  | "open-configs"
  | "download-configs"
  | "preview-config-restore"
  | "finish-config-restore"
  | "retry-config-restore"
  | "cancel-restore-configs"
  | "backup"
  | "restore"
  | "probe"
  | "cancel-probe"
  | "login"
  | "logout"
  | "sharing"
  | "sharing-audit"
  | "save-sharing-stopped"
  | "start"
  | "stop"
  | "open";
export type Snapshot = {
  id: string;
  name: string;
  createdAt: string;
  projects: number;
  profiles: number;
};
export type Sharing = {
  services: SharingServices;
  legacyAccess?: boolean;
  shareProjects?: boolean;
  shareNginx?: boolean;
  shareHttp?: boolean;
  nginxControl?: boolean;
  running: boolean;
  startupError?: string;
  port: number;
  host: string;
  canEdit: boolean;
  autoStart: boolean;
  hasPassword: boolean;
  allowDefault?: boolean;
  passwordRemoteAdmin?: boolean;
  tls?: { cert: string; key: string; hostname: string } | null;
  visitors?: SharingVisitor[];
  addresses: string[];
  directory: string;
};
export type ProjectScope = { version: 1; mode: 'inherit' | 'closed' } | { version: 1; mode: 'selected'; allow: string[] };
export const hasRemoteAdmin = () => remoteAccess()?.remoteAdmin === true;
export type SharingVisitor = { remoteAdmin?: boolean; name: string; services: SharingServices; password?: string; hasPassword?: boolean; projectScope?: ProjectScope };
export type SharingAudit = { at: string; visitor: string; action: string; outcome: string; sourceAddress?: string };
export type ConfigPluginSnapshot = {
  pluginInventory?: PluginBackupRecord[];
  pluginWarning?: string;
  offlineLibraries?: string[];
  offlineConflicts?: string[];
};
export type ProjectStorage = ConfigPluginSnapshot & {
  directory: string;
  portable: boolean;
  migratedFrom: string;
  pending?: ConfigPluginSnapshot & { filename: string; files: number; backup: string };
  restoredConfig?: ConfigPluginSnapshot & { filename: string; backup: string };
  error?: string;
};
export type ConfigRestorePreview = ConfigPluginSnapshot & { id: string; filename: string; files: number; destination: string; backup: string };
export type Session = {
  pluginSnapshot?: import('./official-plugins').PluginSnapshot;
  services?: SharingServices;
  shareProjects?: boolean;
  shareNginx?: boolean;
  shareHttp?: boolean;
  nginxControl?: boolean;
  authenticated: boolean;
  visitor?: string;
  remoteAdmin?: boolean;
  draftIdentity?: string;
  projectScopeId?: string;
  role: "owner" | "editor" | "viewer";
};
export type Health = {
  id: string;
  state: string;
  status?: number;
  elapsed: number;
  error?: string;
  checkedAt: string;
};
declare global {
  interface Window {
    devkitProjects?: {
      request: (action: ProjectAction, payload?: unknown) => Promise<unknown>;
    };
  }
}
export const isProjectDesktop = () => !!window.devkitProjects;
export const newProjectId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
export async function projectRequest<T>(
  action: ProjectAction,
  payload?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const desktop = window.devkitProjects;
  if (desktop) {
    signal?.throwIfAborted();
    const requestId = action === 'probe' && signal ? newProjectId() : undefined;
    const cancel = () => { void desktop.request('cancel-probe', { requestId }).catch(() => {}); };
    if (requestId) signal?.addEventListener('abort', cancel, { once: true });
    try {
      const value = requestId ? { ...payload as object, requestId } : payload;
      const response = await desktop.request(action, value) as { data?: T; error?: string };
      signal?.throwIfAborted();
      if (response.error) throw new Error(response.error);
      return response.data as T;
    } finally {
      if (requestId) signal?.removeEventListener('abort', cancel);
    }
  }
  const routes: Partial<Record<ProjectAction, [string, string]>> = {
    session: ["session", "GET"],
    get: ["state", "GET"],
    save: ["state", "PUT"],
    snapshots: ["snapshots", "GET"],
    snapshot: ["snapshot", "POST"],
    backup: ["backup", "POST"],
    restore: ["restore", "POST"],
    probe: ["probe", "POST"],
    login: ["login", "POST"],
    logout: ["logout", "POST"],
  };
  const route = routes[action];
  if (!route) throw new Error("此操作仅可在主机桌面端进行。");
  const summary = action === 'get' && (payload as {summary?:boolean} | undefined)?.summary === true;
  const requestAccess = remoteAccess();
  const response = await fetchSharedHost(`/api/${['session', 'login', 'logout'].includes(action) ? 'sharing' : 'projects'}/${route[0]}${summary ? '?summary=1' : ''}`, {
    method: route[1],
    signal,
    credentials: "same-origin",
    headers: {
      ...(payload !== undefined && { "Content-Type": "application/json" }),
      ...((action === 'session' || action === 'login') && { "X-DevKit-Plugin-Snapshot": "1" }),
    },
    body: route[1] === 'GET' || payload === undefined ? undefined : JSON.stringify(payload),
  });
  const result = await response.json();
  if (requestAccess !== remoteAccess() && !['login', 'logout'].includes(action)) throw new Error('共享身份已变更，请刷新后重试。');
  if (response.status === 401 && requestAccess === remoteAccess() && !['session', 'login', 'logout'].includes(action)) window.dispatchEvent(new Event('devkit:session-required'));
  if (!response.ok)
    throw new Error(result.error || `请求失败（${response.status}）`);
  return result as T;
}
export const saveProjects = (data: ProjectState, revision: number) =>
  projectRequest<ProjectState>("save", { data, revision, resourceVersion: 2 });
export async function openProjectUrl(url: string) {
  if (window.devkitProjects) await projectRequest("open", { url });
  else window.open(url, "_blank", "noopener,noreferrer");
}
