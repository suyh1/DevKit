import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import type { Extension } from './AppearanceExtensions';
import { syncThemes } from './themes';
import { setToolClients } from './tool-clients';
import { loadClient } from './plugin-client';
import { setSearchProvider } from './task-discovery';
import { portalEntries, type DesktopEntry } from './desktop-entries';
import { remoteAccess, setSharedRequestError } from './workspace-remote';
import { sameSharingGrants, sessionServices } from '../shared/sharing.mjs';
import { createPluginRegistry, type PluginRegistry } from '../shared/workspace-plugins.mjs';
import { useSyncExternalStore } from 'react';

export type PluginStatus = 'available' | 'enabled' | 'disabled' | 'incompatible';
type PluginListing = 'listed' | 'unknown' | 'withdrawn';
type OperationRisk = 'read' | 'write' | 'destructive';
type PluginPermission = { id: string; label: string; risk: OperationRisk; detail?: string };
export type LinkedPluginChange = {
  listing?: PluginListing;
  id: string; name: string; version: string; sha256: string;
  installedVersion: string; recordedSha256: string; preference: 'enabled' | 'disabled';
  permissions?: PluginPermission[]; skipVersion?: string;
};
export type OfficialPlugin = {
  listing?: PluginListing;
  installedConsent?: NonNullable<OfficialPlugin['service']>['consent'];
  permissions?: PluginPermission[]; rollbackPermissions?: PluginPermission[];
  linkedUpdates?: LinkedPluginChange[]; linkedRollbacks?: LinkedPluginChange[];
  rollbackProblem?: string; skipVersion?: string; recordOnly?: boolean;
  verificationPending?: boolean;
  themePreviews?: {id:string;light:import('./AppearanceExtensions').Palette;dark:import('./AppearanceExtensions').Palette}[];
  nameEn?: string; descriptionEn?: string; categoryEn?: string; tags?: string[];
  configGuide?: import('../shared/config-directory.mjs').ConfigGuideEntry[];
  installedGuide?: import('../shared/config-directory.mjs').ConfigGuideEntry[];
  dependencyError?: string;
  provides?: { id: string; version: number }[];
  requires?: { id: string; min: number; max: number; optional: boolean }[];
  rollbackVersion?:string;publisher?:string;logicalId?:string;contributes?:Record<string,unknown[]>;translations?:Record<string,Record<string,string[]>>;
  service?: { consent?: { enable: string; disable: string } }; online?: boolean; localOnly?: boolean; sha256?: string; id: string; category?: string; categoryName?: string; icon?: string; capability?: string; tools?: string[]; platforms?: string[]; name: string; description: string; version: string; size: number; filename: string; status: PluginStatus; preference?: 'enabled' | 'disabled'; recordedSha256?: string; recordedVersion?: string; installedVersion?: string; installedSha256?: string; updateAvailable?: boolean };
export type CatalogSummary = {needsSync?: boolean; count: number; bytes: number; checkedAt?: number};
export type PluginView = 'catalog' | 'offline' | 'lan' | 'local';
export type PluginIntent = { singlePackage?: boolean; address?: string; share?: boolean };
export type OfflinePackage = { filename: string; plugin?: OfficialPlugin & {sha256: string}; problem?: string };
export type OfflineScan = { folder: string; packages: OfflinePackage[]; warning?: string };
export type LanScan = { address: string; packages: OfflinePackage[]; warning?: string };
export type PluginShareStatus = {
  running: boolean; port: number; host: string; addresses: string[]; folder: string; count: number;
  needsRefresh?: boolean; refreshedAt?: number;
  hosts: { address: string; name: string }[];
};
export type PluginDownloadProgress = { total: number; completed: number; name: string };
type DownloadIssue = { name: string; message: string; group?: string };
export type PluginDownloadResult = {
  folder: string;
  total: number;
  downloaded: number;
  skipped: number;
  groups: { updated: number; retained: number; failed: number };
  retained?: number;
  deferred?: number;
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
      request(action: 'snapshot', mode?:'startup'): Promise<{ desktop?: DesktopEntry[]; plugins: OfficialPlugin[]; registry: PluginRegistry; styles: string[]; revisions: Record<string,string> }>;
      request(action: 'list' | 'check'): Promise<OfficialPlugin[]>;
      request(action:'share-theme', input:{id:string;entry:string;revision:string;surfaces:string[]}): Promise<void>;
      request(action: 'offline-folder' | 'offline-clear'): Promise<string>;
      request(action: 'offline-reveal' | 'plugins-reveal'): Promise<void>;
      request(action: 'offline-choose'): Promise<string | null>;
      request(action: 'offline-scan'): Promise<OfflineScan>;
      request(action: 'offline-install', item: PluginSelection): Promise<string>;
      request(action: 'share-status' | 'share-stop' | 'share-refresh'): Promise<PluginShareStatus>;
      request(action: 'share-start', options: { host: string; port: number; folder: string }): Promise<PluginShareStatus>;
      request(action: 'lan-scan', options: { address: string }): Promise<LanScan>;
      request(action: 'lan-disconnect'): Promise<void>;
      request(action: 'lan-install', item: PluginSelection & { address: string }): Promise<string>;
      request(action: 'download-all' | 'download-retry'): Promise<PluginDownloadResult | null>;
      request(action: 'download-reveal'): Promise<void>;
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
  catalogSummary: undefined as CatalogSummary | undefined,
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

// Electron preserves a shared group array across rows. Serialize it once
// during the snapshot comparison, or a full group would take quadratic space.
export function snapshotKey(value: PluginSnapshot) {
  const groups = new Map<LinkedPluginChange[], number>();
  return JSON.stringify(value, (key, items) => {
    if ((key === 'linkedUpdates' || key === 'linkedRollbacks') && Array.isArray(items)) {
      if (groups.has(items)) return groups.get(items);
      groups.set(items, groups.size);
    }
    return items;
  });
}

function publish(next: typeof snapshot) {
  if (snapshotKey(next) === snapshotKey(snapshot)) return;
  syncThemes(next.extensions);
  syncDesktop?.(next.desktop, next.registry, next.plugins);
  snapshot = next;
  subscribers.forEach(notify => notify());
}

export type PluginSnapshot = {
  catalogSummary?: CatalogSummary;
  version?: string;
  access?: {visitor?:string; remoteAdmin?:boolean; projectScopeId?:string; draftIdentity?:string; services?: import('../shared/sharing.mjs').SharingServices};
  extensions?: Extension[];
  resources?: string[];
  collaboration?: string[];
  clients?: string[];
  plugins?: OfficialPlugin[];
  desktop?: DesktopEntry[];
} & Pick<typeof snapshot, 'registry' | 'revisions' | 'styles'>;

type ToolExtension = Parameters<typeof setToolClients>[0][number][1];
const tools = new Map<string, {revision:string; extension:ToolExtension}>();
let version = '';
let trailing = false;
type SearchJob = { id:string; revision:string; timer?:number; attempt:number; ready:boolean };
let search: SearchJob | undefined;
let searchRequested = false;

function clearSearch() {
  window.clearTimeout(search?.timer);
  search = undefined;
  setSearchProvider();
}

function stopPolling() {
  generation++;
  controller?.abort();
  controller = undefined;
  pending = undefined;
  trailing = false;
  version = '';
  searchRequested = false;
  if (!search?.ready) clearSearch();
  window.clearTimeout(timer);
}

// Keep the last good registry while the same visitor reauthenticates. Never
// reuse either that registry or a pending response in a different session.
export function changePluginSession(keepDrafts: boolean, initial?: PluginSnapshot) {
  stopPolling();
  locked = false;
  setSharedRequestError('');
  if (!keepDrafts) {
    tools.clear();
    setToolClients([], {});
    clearSearch();
    applyStyles([], {});
    publish(emptySnapshot());
  }
  if (initial?.access && remoteAccess() && !window.devkitPlugins && matchesAccess(initial)) {
    try {
      validate(initial);
      installSnapshot(initial, false);
      schedulePoll();
      return true;
    } catch { /* Incomplete bootstrap. Retry via the standalone endpoint. */ }
  }
  return false;
}

export function lockPluginSession() {
  stopPolling();
  locked = true;
  setSharedRequestError('共享会话已失效，请重新登录。', true);
}

function matchesAccess(data: PluginSnapshot) {
  const access = remoteAccess();
  return access && (!data.access || ((data.access.visitor || '') === (access.visitor || '') &&
    (data.access.remoteAdmin === true) === (access.remoteAdmin === true) &&
    data.access.projectScopeId === access.projectScopeId && data.access.draftIdentity === access.draftIdentity &&
    sameSharingGrants(sessionServices(data.access), access.services)));
}

function validate({ registry, revisions, styles = [], plugins = [], clients = [] }:PluginSnapshot) {
  if (![registry?.workspaces, registry?.features, registry?.tools, registry?.protocols, revisions].every(
    map => map && typeof map === 'object' && !Array.isArray(map) && Object.values(map).every(value => typeof value === 'string')
  ) || !Array.isArray(styles) || !Array.isArray(plugins) || !Array.isArray(clients))
    throw new Error('未收到完整的插件状态。');
}

function syncStyles({styles, revisions, searchId}:typeof snapshot) {
  applyStyles(styles.filter(id => tools.has(id) || id === searchId), revisions);
}

function scheduleSearch() {
  const job = search;
  if (!job || job.ready || job.timer !== undefined || locked) return;
  job.timer = window.setTimeout(() => loadSearch(job), 0);
}

// The desktop also uses search for file detection outside the palette.
// Portal visitors request its client only while the search dialog is open.
export function ensureSearch() {
  if (locked || window.devkitPlugins) return;
  searchRequested = true;
  scheduleSearch();
  return () => {
    searchRequested = false;
    if (!search || search.ready) return;
    window.clearTimeout(search.timer);
    search.timer = undefined;
    search.attempt++; // Ignore a late import, including after a quick reopen.
  };
}

// Dynamic import cannot be aborted. Each attempt can publish only while it
// owns the current generation, revision and timeout. A slow optional provider
// never holds up navigation or the next permission check.
function loadSearch(job:SearchJob) {
  const attempt = ++job.attempt;
  const active = () => search === job && job.attempt === attempt;
  const retry = () => {
    if (!active()) return;
    window.clearTimeout(job.timer);
    job.attempt++;
    job.timer = window.setTimeout(() => loadSearch(job), Math.min(60_000, 3000 * attempt));
  };
  job.timer = window.setTimeout(retry, 15_000);
  void Promise.all([loadClient(job.id, job.revision, attempt === 1 ? 0 : attempt), import('./search-bindings')])
    .then(([client, { searchBindings }]) => {
      if (!active()) return;
      const provider = client.register(searchBindings);
      if (typeof provider?.setDesktopActions !== 'function') throw Error('插件搜索入口无效。');
      setSearchProvider(provider);
      window.clearTimeout(job.timer);
      job.ready = true;
      const next = { ...snapshot, searchId:job.id };
      syncStyles(next);
      publish(next);
    }).catch(retry);
}

async function installTools(data:PluginSnapshot, epoch:number) {
  const { registry, revisions, clients = [] } = data;
  const ids = clients.filter(id => id !== registry.features[adapterTypes.search]);
  const changes = ids.filter(id => tools.get(id)?.revision !== revisions[id]);
  const [modules, bindings] = await Promise.all([
    Promise.allSettled(changes.map(id => loadClient(id,revisions[id]))),
    changes.length ? import('./tool-bindings') : undefined,
  ]);
  if (epoch !== generation || trailing) return;
  for (const id of tools.keys()) if (!ids.includes(id) || changes.includes(id)) tools.delete(id);
  modules.forEach((result,index) => {
    if (result.status !== 'fulfilled') return;
    const id = changes[index];
    try {
      const extension:ToolExtension = result.value.register(bindings!.toolBindings);
      if (extension?.tools) tools.set(id, {revision:revisions[id], extension});
    } catch { /* Isolate a broken entry and report all failures below. */ }
  });
  setToolClients(Array.from(tools, ([id,{extension}]) => [id,extension]), registry.tools);
  const failed = ids.filter(id => !tools.has(id));
  return failed.length ? '部分插件加载失败，请检查安装或更新插件（' + failed.join('、') + '）。' : '';
}

function installSnapshot(result:PluginSnapshot, desktop:boolean, error='') {
  const { registry, revisions, styles = [], plugins = [] } = result;
  const id = registry.features[adapterTypes.search];
  if (search && (id !== search.id || !result.clients?.includes(id) || revisions[id] !== search.revision)) clearSearch();
  if (id && revisions[id] && result.clients?.includes(id) && !search) {
    search = { id, revision:revisions[id], ready:false, attempt:0 };
    if (desktop || searchRequested) scheduleSearch();
  }
  const themeAccess = desktop ? (result.extensions ?? []).filter(e=>'tokensVersion' in e && e.surfaces.some(s=>s!=='desktop')) : [];
  const next = {
    registry, revisions, styles, plugins, themeAccess, catalogSummary:result.catalogSummary,
    extensions:(result.extensions ?? []).filter(e=>e.surfaces.includes(desktop?'desktop':'portal')),
    resources: result.resources ?? [], collaboration: result.collaboration ?? [],
    desktop: desktop ? result.desktop ?? [] : portalEntries(registry), searchId:search?.ready ? search.id : '', ready:true, error,
  };
  syncStyles(next);
  publish(next);
  if (!desktop) {
    version = result.version ?? '';
    setSharedRequestError('');
  }
}

async function readSnapshot(epoch: number, startup: boolean) {
  const desktop = window.devkitPlugins;
  let timeout: number | undefined;
  try {
    if (desktop) {
      const result = await desktop.request('snapshot', startup ? 'startup' : undefined);
      if (epoch !== generation || trailing) return;
      validate(result);
      const error = await installTools(result, epoch);
      if (epoch === generation && !trailing) installSnapshot(result, true, error);
      return;
    }
    if (!remoteAccess()) return;
    const request = new AbortController();
    controller = request;
    timeout = window.setTimeout(() => request.abort(), 15_000);
    const response = await fetch('/api/official-plugins', {
      cache:'no-store', signal:request.signal, headers:version ? { 'X-DevKit-Plugin-Version':version } : undefined,
    });
    if (epoch !== generation) return;
    if (response.status === 401) {
      window.dispatchEvent(new Event('devkit:session-required'));
      return;
    }
    if (!response.ok) throw new Error('无法读取主机插件状态。');
    if (version && response.status === 204) {
      setSharedRequestError('');
      if (snapshot.error) publish({...snapshot,error:''});
      return;
    }
    const data:PluginSnapshot = await response.json();
    if (epoch !== generation) return;
    // Cookies are shared with other tabs. Never adopt another identity in this workspace.
    if (!matchesAccess(data)) {
      window.dispatchEvent(new Event('devkit:session-required'));
      return;
    }
    validate(data);
    installSnapshot(data,false);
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
  if (pending) {
    // Coalesce desktop writes, preserving a final read after the last change.
    if (window.devkitPlugins) trailing = true;
    return pending;
  }
  const epoch = generation;
  window.clearTimeout(timer);
  pending = (async () => {
    let startup = !snapshot.ready;
    do {
      trailing = false;
      await readSnapshot(epoch, startup);
      // A manager opened during the first read needs the complete inventory
      // even when its request superseded the unpublished startup snapshot.
      startup = false;
    } while (epoch === generation && trailing);
  })().finally(() => {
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
    } else {
      const resume = () => { if (!document.hidden && remoteAccess()) void refreshOfficialPlugins(); };
      document.addEventListener?.('visibilitychange', resume);
      cleanup = () => document.removeEventListener?.('visibilitychange', resume);
      resume();
    }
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
