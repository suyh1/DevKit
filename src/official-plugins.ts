import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import type { Extension } from './AppearanceExtensions';
import { syncThemes } from './themes';
import { setToolClients } from './tool-clients';
import { setSearchProvider } from './task-discovery';
import { portalEntries, type DesktopEntry } from './desktop-entries';
import { remoteAccess, setSharedRequestError } from './workspace-remote';
import { sessionServices } from '../shared/sharing.mjs';
import { createPluginRegistry, type PluginRegistry } from '../shared/workspace-plugins.mjs';
import { useSyncExternalStore } from 'react';

export type PluginStatus = 'available' | 'enabled' | 'disabled' | 'incompatible';
export type OfficialPlugin = {
  themePreviews?: {id:string;light:import('./AppearanceExtensions').Palette;dark:import('./AppearanceExtensions').Palette}[];
  nameEn?: string; descriptionEn?: string; categoryEn?: string; tags?: string[];
  configGuide?: import('../shared/config-directory.mjs').ConfigGuideEntry[];
  installedGuide?: import('../shared/config-directory.mjs').ConfigGuideEntry[];
  dependencyError?: string;
  rollbackVersion?:string;publisher?:string;logicalId?:string;contributes?:Record<string,unknown[]>;translations?:Record<string,Record<string,string[]>>;
  service?: { consent?: { enable: string; disable: string } }; online?: boolean; localOnly?: boolean; sha256?: string; id: string; category?: string; categoryName?: string; icon?: string; capability?: string; tools?: string[]; platforms?: string[]; name: string; description: string; version: string; size: number; filename: string; status: PluginStatus; preference?: 'enabled' | 'disabled'; recordedSha256?: string; recordedVersion?: string; installedVersion?: string; installedSha256?: string; updateAvailable?: boolean };
export type PluginView = 'catalog' | 'offline' | 'lan' | 'local';
export type PluginIntent = { address?: string; share?: boolean };
export type OfflinePackage = { filename: string; plugin?: OfficialPlugin & {sha256: string}; problem?: string };
export type OfflineScan = { folder: string; packages: OfflinePackage[]; warning?: string };
export type LanScan = { address: string; packages: OfflinePackage[]; warning?: string };
export type PluginShareStatus = {
  running: boolean; port: number; host: string; addresses: string[]; folder: string; count: number;
  hosts: { address: string; name: string }[];
};
export type PluginDownloadProgress = { total: number; completed: number; name: string };
type DownloadIssue = { name: string; message: string };
export type PluginDownloadResult = {
  folder: string;
  total: number;
  downloaded: number;
  skipped: number;
  errors: DownloadIssue[];
  removed: number;
  cleanupErrors: DownloadIssue[];
};
export type DesktopCommandStatus = { installed: boolean; message: string; path?: string };
type PluginSelection = OfficialPlugin & { confirmSchedule?: boolean };
type Action = 'update' | 'install' | 'import' | 'enable' | 'disable' | 'uninstall' | 'rollback';
declare global {
  interface Window {
    devkitPlugins?: {
      request(action: 'snapshot'): Promise<{ desktop?: DesktopEntry[]; plugins: OfficialPlugin[]; registry: PluginRegistry; styles: string[]; revisions: Record<string,string> }>;
      request(action: 'list' | 'check'): Promise<OfficialPlugin[]>;
      request(action:'share-theme', input:{id:string;entry:string;revision:string;surfaces:string[]}): Promise<void>;
      request(action: 'offline-folder' | 'offline-clear'): Promise<string>;
      request(action: 'offline-choose'): Promise<string | null>;
      request(action: 'offline-scan'): Promise<OfflineScan>;
      request(action: 'offline-install', item: PluginSelection): Promise<string>;
      request(action: 'share-status' | 'share-stop' | 'share-refresh'): Promise<PluginShareStatus>;
      request(action: 'share-start', options: { host: string; port: number; folder: string }): Promise<PluginShareStatus>;
      request(action: 'lan-scan', options: { address: string }): Promise<LanScan>;
      request(action: 'lan-disconnect'): Promise<void>;
      request(action: 'lan-install', item: PluginSelection & { address: string }): Promise<string>;
      request(action: 'download-all'): Promise<PluginDownloadResult | null>;
      request(action: 'download-use'): Promise<string>;
      onDownloadProgress?(listener: (data: PluginDownloadProgress) => void): () => void;
      request(action: 'preview-import'): Promise<OfficialPlugin | null>;
      request(action: Action, item: PluginSelection): Promise<string | null>;
      onChange(listener: () => void): () => void;
      commandStatus?(retry?: boolean): Promise<DesktopCommandStatus>;
    };
  }
}
const subscribers = new Set<() => void>();
const emptySnapshot = () => ({
  registry: createPluginRegistry([]), searchId: '', revisions: {} as Record<string, string>, styles: [] as string[],
  themeAccess: [] as Extension[], extensions: [] as Extension[], resources: [] as string[], collaboration: [] as string[], desktop: [] as DesktopEntry[], ready: false, plugins: [] as OfficialPlugin[], error: '',
});
let snapshot = emptySnapshot();
let cleanup: (() => void) | undefined;
let generation = 0;
let pending: Promise<void> | undefined;
let controller: AbortController | undefined;
let timer: number | undefined;
let locked = false;

let clientRevision = '[]';
const clientStyles = new Map<string, HTMLLinkElement>();
function applyStyles(ids: string[], revisions: Record<string, string>) {
  for (const [id, link] of clientStyles) {
    if (ids.includes(id) && link.dataset.revision === revisions[id]) continue;
    link.remove();
    clientStyles.delete(id);
  }
  for (const id of ids) {
    if (clientStyles.has(id)) continue;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.dataset.revision = revisions[id];
    link.href = new URL('/official-plugins/assets/' + encodeURIComponent(id) + '/ui.css?v=' + encodeURIComponent(revisions[id]), document.baseURI).href;
    clientStyles.set(id, link);
    document.head.append(link);
  }
}
let syncDesktop: ((entries: DesktopEntry[], registry: PluginRegistry, packages: OfficialPlugin[]) => void) | undefined;
export function registerDesktopCatalog(sync: NonNullable<typeof syncDesktop>) {
  syncDesktop = sync;
  sync(snapshot.desktop, snapshot.registry, snapshot.plugins);
}

function publish(next: typeof snapshot) {
  if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
  syncThemes(next.extensions);
  syncDesktop?.(next.desktop, next.registry, next.plugins);
  snapshot = next;
  subscribers.forEach(notify => notify());
}

function stopPolling() {
  generation++;
  controller?.abort();
  controller = undefined;
  pending = undefined;
  window.clearTimeout(timer);
}

// Keep the last good registry while the same visitor reauthenticates. Never
// reuse either that registry or a pending response in a different session.
export function changePluginSession(keepDrafts: boolean) {
  stopPolling();
  locked = false;
  setSharedRequestError('');
  if (!keepDrafts) {
    setToolClients([], {});
    setSearchProvider();
    applyStyles([], {});
    clientRevision = '[]';
    publish(emptySnapshot());
  }
}

export function lockPluginSession() {
  stopPolling();
  locked = true;
  setSharedRequestError('共享会话已失效，请重新登录。', true);
}

async function readSnapshot(epoch: number) {
  const desktop = window.devkitPlugins;
  let timeout: number | undefined;
  try {
    let result: { extensions?:Extension[]; resources?: string[]; collaboration?: string[]; clients?: string[] } & Pick<typeof snapshot, 'registry' | 'revisions' | 'styles'> & { plugins?: OfficialPlugin[]; desktop?: DesktopEntry[] };
    if (desktop) result = await desktop.request('snapshot');
    else {
      const access = remoteAccess();
      if (!access) return;
      const request = new AbortController();
      controller = request;
      timeout = window.setTimeout(() => request.abort(), 15_000);
      const response = await fetch('/api/official-plugins', { cache: 'no-store', signal: request.signal });
      if (epoch !== generation) return;
      if (response.status === 401) {
        window.dispatchEvent(new Event('devkit:session-required'));
        return;
      }
      if (!response.ok) throw new Error('无法读取主机插件状态。');
      const data = await response.json();
      if (epoch !== generation) return;
      // Cookies are shared with other tabs. Do not adopt a new identity or
      // changed permissions in this tab without resetting the workspace.
      if (data.access && ((data.access.visitor || '') !== (access.visitor || '') ||
          data.access.projectScopeId !== access.projectScopeId ||
          JSON.stringify(sessionServices(data.access)) !== JSON.stringify(access.services))) {
        window.dispatchEvent(new Event('devkit:session-required'));
        return;
      }
      result = data;
    }
    if (epoch !== generation) return;
    const { registry, revisions, styles = [], plugins = [] } = result;
    if (![registry?.workspaces, registry?.features, registry?.tools, registry?.protocols, revisions].every(
      map => map && typeof map === 'object' && !Array.isArray(map) && Object.values(map).every(value => typeof value === 'string')
    ) || !Array.isArray(styles) || !Array.isArray(plugins)) throw new Error('未收到完整的插件状态。');
    if (!desktop) setSharedRequestError('');
    const searchId = registry.features[adapterTypes.search];
    const ids = (result.clients ?? []).filter(id => desktop || id === searchId);
    const revision = JSON.stringify([ids.map(id => [id, revisions[id]]),registry.tools]);
    let clientError = '';
    if (revision !== clientRevision) {
      const results = await Promise.allSettled(ids.map(async id => {
        const url = new URL('/official-plugins/assets/' + encodeURIComponent(id) + '/client.js?v=' + encodeURIComponent(revisions[id]), document.baseURI);
        const client = await import(/* @vite-ignore */ url.href);
        const bindings = id === searchId ? (await import('./search-bindings')).searchBindings : (await import('./tool-bindings')).toolBindings;
        const extension = client.register(bindings);
        if (id === searchId ? typeof extension?.setDesktopActions !== 'function' : !extension?.tools)
          throw new Error('插件前端入口无效。');
        return [id, extension] as [string, ReturnType<typeof client.register>];
      }));
      if (epoch !== generation) return;
      const modules = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
      const failed = ids.filter((_, index) => results[index].status === 'rejected');
      if (failed.length) clientError = '部分插件加载失败，请检查安装或更新插件（' + failed.join('、') + '）。';
      setToolClients(modules.filter(([id]) => id !== searchId), registry.tools);
      setSearchProvider(modules.find(([id]) => id === searchId)?.[1]);
      applyStyles(modules.map(([id]) => id).filter(id => styles.includes(id)), revisions);
      clientRevision = clientError ? '' : revision;
    }
    // A web-only palette is administered here, but never enters the desktop token set.
    const themeAccess=desktop ? (result.extensions ?? []).filter(e=>'tokensVersion' in e && e.surfaces.some(s=>s!=='desktop')) : [];
    publish({ registry, revisions, styles, plugins, themeAccess, extensions:(result.extensions ?? []).filter(e=>e.surfaces.includes(desktop?'desktop':'portal')), resources: result.resources ?? [], collaboration: result.collaboration ?? [], desktop: desktop ? result.desktop ?? [] : portalEntries(registry), searchId: searchId || '', ready: true, error: clientError });
  } catch (failure) {
    if (epoch !== generation) return;
    const error = desktop ? (failure as Error).message : controller?.signal.aborted
      ? '读取共享栏目超时，请检查连接后重试。' : '暂时无法读取共享栏目，将自动重试。';
    if (!desktop) setSharedRequestError('暂时无法核对共享权限，请在连接恢复后重试。');
    publish({ ...snapshot, ready: !!desktop || snapshot.ready, error });
  } finally {
    window.clearTimeout(timeout);
  }
}

function schedulePoll() {
  window.clearTimeout(timer);
  if (!subscribers.size || !remoteAccess() || locked || window.devkitPlugins) return;
  timer = window.setTimeout(() => {
    if (document.hidden) schedulePoll();
    else void refreshOfficialPlugins();
  }, 3000);
}

export function refreshOfficialPlugins(): Promise<void> {
  if (locked) return Promise.resolve();
  // Desktop changes are notifications of new writes, not periodic polls.
  if (window.devkitPlugins) return readSnapshot(++generation);
  if (pending) return pending;
  const epoch = generation;
  window.clearTimeout(timer);
  pending = readSnapshot(epoch).finally(() => {
    if (epoch !== generation) return;
    pending = undefined;
    controller = undefined;
    schedulePoll();
  });
  return pending;
}

function subscribe(notify: () => void) {
  subscribers.add(notify);
  if (subscribers.size === 1) {
    if (window.devkitPlugins) {
      void refreshOfficialPlugins();
      cleanup = window.devkitPlugins.onChange(refreshOfficialPlugins);
    } else if (remoteAccess()) void refreshOfficialPlugins();
  }
  return () => {
    subscribers.delete(notify);
    if (!subscribers.size) {
      cleanup?.();
      stopPolling();
    }
  };
}
export const officialPluginStore = { subscribe, getSnapshot: () => snapshot };
export function useOfficialPlugins() { return useSyncExternalStore(subscribe, officialPluginStore.getSnapshot, officialPluginStore.getSnapshot); }
export const pluginAssetUrl = (id: string, file: string) => new URL('/official-plugins/assets/' + encodeURIComponent(id) + '/' + encodeURIComponent(file) + '?v=' + encodeURIComponent(snapshot.revisions[id] || ''), document.baseURI).href;
export function rememberPluginView(view: PluginView) {
  try { localStorage.setItem('devkit:plugin-view', view); } catch { /* The folder is saved separately by the host. */ }
}
export function openPluginManager(id?: string, view?: PluginView, intent?: PluginIntent) {
  if (!view) {
    try {
      const previous = localStorage.getItem('devkit:plugin-view');
      view = previous === 'offline' || previous === 'lan' || (previous === 'local' && !id) ? previous : 'catalog';
    }
    catch { view = 'catalog'; }
  }
  window.dispatchEvent(new CustomEvent('devkit:open-plugins', { detail: { id, view, intent } }));
}
