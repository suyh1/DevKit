import { createPluginRegistry, type PluginRegistry } from '../shared/workspace-plugins.mjs';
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
      request(action: 'snapshot'): Promise<{ plugins: OfficialPlugin[]; registry: PluginRegistry; styles: string[]; revisions: Record<string,string> }>;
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
let snapshot = { registry: createPluginRegistry([]), searchId: '', revisions: {} as Record<string,string>, styles: [] as string[], ready: false, plugins: [] as OfficialPlugin[], error: '' };
let cleanup: (() => void) | undefined;
let sequence = 0;
export async function refreshOfficialPlugins() {
  const revision = ++sequence;
  let registry = createPluginRegistry([]);
  let revisions: Record<string,string> = {};
  let plugins: OfficialPlugin[] = [], styles: string[] = [], error = '';
  try {
    if (window.devkitPlugins) {
      ({ plugins, revisions, registry, styles } = await window.devkitPlugins.request('snapshot'));
    } else {
      const response = await fetch('/api/official-plugins', { cache: 'no-store' });
      if (response.ok) {
        const data = await response.json();
        if (!data.registry || !data.revisions) throw new Error('共享主机未返回插件注册表。');
        registry = data.registry; styles = data.styles; revisions = data.revisions;
      }
      else if (response.status !== 401) throw new Error('无法读取主机插件状态。');
    }
  } catch (failure) { error = (failure as Error).message; }
  if (revision !== sequence) return;
  const searchId = registry.features['task-search-v1'] || '';
  const next = { registry, searchId, revisions, ready: true, plugins, styles, error };
  if (snapshot.ready && JSON.stringify(registry) === JSON.stringify(snapshot.registry) && JSON.stringify(snapshot.revisions) === JSON.stringify(revisions) && error === snapshot.error && JSON.stringify(plugins) === JSON.stringify(snapshot.plugins)
      && JSON.stringify(styles) === JSON.stringify(snapshot.styles)) return;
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
