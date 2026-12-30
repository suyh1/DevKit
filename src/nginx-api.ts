import { remoteRequest } from './workspace-remote';
import type { HostGroup } from './lan-api';
export type NginxInstance = { id: string; hostId?: string; name: string; main: string; files: string[]; executable: string; prefix: string; platform: 'win32' | 'linux' | 'darwin' | 'any' };
export type NginxState = { schemaVersion: number; revision: number; instances: NginxInstance[]; platform: string; directory: string; groups?: HostGroup[] };
export type NginxDocument = { path: string; content: string; hash: string };
export type NginxStatus = { id: string; state: 'running' | 'stopped' | 'unknown' | 'platform'; pid?: number; pidPath?: string; detail: string };
export type NginxDetection = { found: boolean; executable: string; prefix: string; version: string; output: string; platform: string };
export type NginxCommand = 'test' | 'start' | 'stop' | 'reload';
export type NginxBackup = { id: string; createdAt: string; restoredFrom?: string; files: { path: string; savedHash?: string }[] };
export type NginxFiles = { files: NginxDocument[]; warnings: string[]; backup?: string };
export type NginxReloadState = 'confirmed' | 'unconfirmed';
export type NginxApply = Partial<NginxFiles> & { ok: boolean; phase: string; output: string; affected: { id: string; name: string; state?: string; pid?: number }[]; backupId?: string; recoveryId?: string; reloaded?: string[]; reloadState?: NginxReloadState };
export type NginxCreation = { name: string; platform: NginxInstance['platform']; executable: string; directory: string; mainName: string; commonName: string; port: number };
export type NginxReference = { from: string; to: string; line: number; context: string };
export type NginxInspection = { logs: { path: string; kinds: string[]; sources: { file: string; line: number; context: string }[] }[]; references: NginxReference[]; warnings: string[] };
export type NginxReview = { files: NginxDocument[]; impacts: { id: string; name: string; files: string[]; references: NginxReference[] }[]; warnings: string[] };
export type NginxLog = { path: string; text: string; size: number; modifiedAt: string; identity: string; truncated: boolean; scannedBytes: number };
export type DeployAction = 'targets'|'grant'|'revoke'|'plan'|'list'|'chunk'|'cancel'|'commit'|'status'|'rollback'|'history'|'protect'|'delete'|'recover';
export type NginxAction = `dist-${DeployAction}` | 'inspect' | 'log-tail' | 'review' | 'get' | 'detect' | 'discover' | 'statuses' | 'documents' | 'save-files' | 'apply-draft' | 'restore-disk' | 'reload-restored' | 'upsert' | 'create' | 'remove' | 'command' | 'pick' | 'browse' | 'backups' | 'backup-files';
declare global { interface Window { devkitNginx?: { request: (action: NginxAction, payload?: unknown) => Promise<unknown> } } }
export async function nginxRequest<T>(action: NginxAction, payload?: unknown, signal?: AbortSignal): Promise<T> {
  if (!window.devkitNginx) return remoteRequest<T>('nginx', action, payload, signal);
  const result = await window.devkitNginx.request(action, payload) as { data?: T; error?: string };
  if (result.error) throw new Error(result.error);
  return result.data as T;
}
