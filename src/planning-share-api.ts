import { remoteAccess, remoteRequest } from './workspace-remote';
import { hasRemoteAdmin } from './project-api';

type DesktopBridge = { request(action: string, value?: unknown): Promise<unknown> };
declare global {
  interface Window {
    devkitFileShares?: DesktopBridge;
  }
}

export type PublishedShare = { id: string; name: string; roots: { label: string; directory: boolean }[]; href: string };
export type FileShare = {
  id: string; name: string; roots: { path: string; label: string; directory: boolean }[];
  port: number; lan: boolean; enabled: boolean; published: boolean; running: boolean; error?: string; links: string[];
};
export type FileShareState = { revision: number; shares: FileShare[] };
export async function desktopRequest<T>(bridge: DesktopBridge | undefined, action: string, value?: unknown) {
  if (!bridge) throw new Error('请在 DevKit 桌面端打开此栏目。');
  const result = await bridge.request(action, value) as { data: T; error?: string; status?: number };
  if (result.error) throw Object.assign(new Error(result.error), { status: result.status });
  return result.data;
}
export const managesHostShares = () => hasRemoteAdmin() && remoteAccess()?.services?.['file-shares']?.enabled === true;
export function fileShareRequest<T>(action: string, value?: unknown) {
  if (managesHostShares()) {
    const edit = ['toggle', 'remove', 'save'].includes(action);
    return remoteRequest<T>('file-shares', 'manage-' + action, edit ? { ...value as object, confirmed: true } : value);
  }
  return desktopRequest<T>(window.devkitFileShares, action, value);
}
export const publishedShares = (signal?: AbortSignal) => remoteRequest<{ shares: PublishedShare[] }>('file-shares', 'get', undefined, signal);
