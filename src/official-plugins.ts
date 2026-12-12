import { useSyncExternalStore } from 'react';

export type PluginStatus = 'available' | 'enabled' | 'disabled' | 'incompatible';
export type OfficialPlugin = { online?: boolean; sha256?: string; id: string; category?: string; categoryName?: string; icon?: string; capability?: string; tools?: string[]; platforms?: string[]; name: string; description: string; version: string; size: number; filename: string; status: PluginStatus; installedVersion?: string; installedSha256?: string; updateAvailable?: boolean };
export type PluginView = 'catalog' | 'offline' | 'lan';
export type PluginIntent = { address?: string; share?: boolean };
export type OfflinePackage = { filename: string; plugin?: OfficialPlugin & {sha256: string}; problem?: string };
export type OfflineScan = { folder: string; packages: OfflinePackage[]; warning?: string };
export type LanScan = { address: string; packages: OfflinePackage[]; warning?: string };
export type PluginShareStatus = {
  running: boolean; port: number; host: string; addresses: string[]; folder: string; count: number;
  hosts: { address: string; name: string }[];
};
export type PluginDownloadProgress = { total: number; completed: number; name: string };
export type PluginDownloadResult = {
  folder: string;
  total: number;
  downloaded: number;
  skipped: number;
  errors: { name: string; message: string }[];
};
export type DesktopCommandStatus = { installed: boolean; message: string; path?: string };
type Action = 'update' | 'install' | 'import' | 'enable' | 'disable' | 'uninstall';
declare global {
  interface Window {
    devkitPlugins?: {
      request(action: 'list' | 'check'): Promise<OfficialPlugin[]>;
      request(action: 'offline-folder' | 'offline-clear'): Promise<string>;
      request(action: 'offline-choose'): Promise<string | null>;
      request(action: 'offline-scan'): Promise<OfflineScan>;
      request(action: 'offline-install', item: {id:string; sha256:string; filename:string}): Promise<string>;
      request(action: 'share-status' | 'share-stop' | 'share-refresh'): Promise<PluginShareStatus>;
      request(action: 'share-start', options: { host: string; port: number; folder: string }): Promise<PluginShareStatus>;
      request(action: 'lan-scan', options: { address: string }): Promise<LanScan>;
      request(action: 'lan-disconnect'): Promise<void>;
      request(action: 'lan-install', item: { address: string; id: string; sha256: string }): Promise<string>;
      request(action: 'download-all'): Promise<PluginDownloadResult | null>;
      request(action: 'download-use'): Promise<string>;
      onDownloadProgress?(listener: (data: PluginDownloadProgress) => void): () => void;
      request(action: Action, id?: string): Promise<string | null>;
      onChange(listener: () => void): () => void;
      commandStatus?(retry?: boolean): Promise<DesktopCommandStatus>;
    };
  }
}
const subscribers = new Set<() => void>();
let snapshot = { searchId: '', revisions: {} as Record<string,string>, installed: new Set<string>() as ReadonlySet<string>, ready: false, plugins: [] as OfficialPlugin[], error: '' };
let cleanup: (() => void) | undefined;
let sequence = 0;
export async function refreshOfficialPlugins() {
  const revision = ++sequence;
  let searchId = '';
  let revisions: Record<string,string> = {};
  let plugins: OfficialPlugin[] = [], enabled: string[] = [], error = '';
  try {
    if (window.devkitPlugins) {
      plugins = await window.devkitPlugins.request('list');
      for (const plugin of plugins) if (plugin.installedSha256) revisions[plugin.id] = plugin.installedSha256;
      searchId = plugins.find(p => p.status === 'enabled' && p.capability === 'task-search-v1')?.id || '';
      enabled = plugins.filter(item => item.status === 'enabled').map(item => item.id);
    } else {
      const response = await fetch('/api/official-plugins', { cache: 'no-store' });
      if (response.ok) { const data = await response.json(); searchId = data.searchId || ''; enabled = data.installed; revisions = data.revisions || {}; }
      else if (response.status !== 401) throw new Error('无法读取主机插件状态。');
    }
  } catch (failure) { error = (failure as Error).message; }
  if (revision !== sequence) return;
  const next = { searchId, revisions, ready: true, plugins, installed: new Set(enabled), error };
  if (snapshot.ready && snapshot.searchId === searchId && JSON.stringify(snapshot.revisions) === JSON.stringify(revisions) && error === snapshot.error && JSON.stringify(plugins) === JSON.stringify(snapshot.plugins)
      && enabled.length === snapshot.installed.size && enabled.every(id => snapshot.installed.has(id))) return;
  snapshot = next;
  subscribers.forEach(notify => notify());
}
function subscribe(notify: () => void) {
  subscribers.add(notify);
  if (subscribers.size === 1) {
    void refreshOfficialPlugins();
    if (window.devkitPlugins) cleanup = window.devkitPlugins.onChange(refreshOfficialPlugins);
    else {
      const timer = window.setInterval(() => { if (!document.hidden) void refreshOfficialPlugins(); }, 3000);
      cleanup = () => window.clearInterval(timer);
    }
  }
  return () => { subscribers.delete(notify); if (!subscribers.size) cleanup?.(); };
}
export function useOfficialPlugins() { return useSyncExternalStore(subscribe, () => snapshot, () => snapshot); }
export const pluginAssetUrl = (id: string, file: string) => new URL('/official-plugins/assets/' + encodeURIComponent(id) + '/' + encodeURIComponent(file) + '?v=' + encodeURIComponent(snapshot.revisions[id] || ''), document.baseURI).href;
export function rememberPluginView(view: PluginView) {
  try { localStorage.setItem('devkit:plugin-view', view); } catch { /* The folder is saved separately by the host. */ }
}
export function openPluginManager(id?: string, view?: PluginView, intent?: PluginIntent) {
  if (!view) {
    try {
      const previous = localStorage.getItem('devkit:plugin-view');
      view = previous === 'offline' || previous === 'lan' ? previous : 'catalog';
    }
    catch { view = 'catalog'; }
  }
  window.dispatchEvent(new CustomEvent('devkit:open-plugins', { detail: { id, view, intent } }));
}
