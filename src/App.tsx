import { oneTimeSeed, type InputSeed } from './useInputSeed';
import PluginWorkspaces from './PluginWorkspaces';
import { useActiveCatalog } from './active-catalog';
import Skeleton from './Skeleton';
import { toolWorkerUrl } from './tool-plugins';
import { localEntry } from '../shared/workspace-plugins.mjs';
import { entryRoute, taskRoute, toolAddress, workspaceAddress } from './entry-routes';
import { activePreferences, savedPreferences } from './workbench';
import type { HttpDraft } from './http-model';
import { PluginShareNavigation, usePluginShare } from './PluginSharing';
import WorkspacePane, {
  HttpWorkbench, ProjectCenter, NginxCenter, JarCenter, LanHosts, MonitorCenter, LogCenter, NetDiagWorkspace, CollaborationPage, FileShares
} from './WorkspacePane';
import WorkspaceTabs, { sharedTab, useSharedTabs, type WorkspaceTab } from './WorkspaceTabs';
import ActionPopover from './ActionPopover';
import { ToastStack, type Notice, type NoticeKind } from './ToastStack';
import { SharingProvider, SharingButton, useSharingStartupError } from './Sharing';
import { MotionPresence, MotionButton } from './Motion';
import { Suspense, lazy, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Search, Star, Package, ShieldCheck, PanelLeftClose, PanelLeftOpen, Code2, LayoutGrid, Settings2, Plus, X, Save, FolderOpen, CopyPlus, LoaderCircle, BookOpen } from 'lucide-react';
import { tools } from './tools';
import type { Options, ToolId } from './tools';
import { isColorTool } from './colors';
import { savedColors } from './color-favorites';
import FileWorkbench, { type FileAnalysisDraft } from './analysis/FileWorkbench';
import {byAnalysis} from './analysis/catalog';
import { syncDesktopEntries } from './desktop-entries';
import { pluginAssetUrl, openPluginManager, registerDesktopCatalog, useOfficialPlugins, type PluginIntent, type PluginView } from './official-plugins';
import MotionShadowWorkbench from './MotionShadowWorkbench';
import ToolWorkspace from './ToolWorkspace';
import { toolClient } from './tool-clients';
import Overview, { isOverviewMode, overviewPages, type OverviewMode, type OverviewScreen } from './Overview';
import type { OpenDetection } from './SmartOpen';
import { useLayout, useThemeTrial } from './AppearanceExtensions';
import {normalizeThemeStyle, selectTheme, themePair, themeStyle, useThemeMode} from './themes';
import type { GuideLaunchOptions } from './Settings';
import ConfigStorage from './ConfigStorage';
import { migrateLanHosts } from './lan-api';
import SharedWorkspaceNavigation from './SharedWorkspaceNavigation';
import SharedWorkspaceOrder from './SharedWorkspaceOrder';
import { normalizeSharedModuleOrder, workspaceModules } from './catalog';
import type { ServiceDraft } from './detection';
import type { WorkspaceModuleId } from './catalog';
import CommandPalette from './CommandPalette';
import { openWorkspaceLink, parseWorkspaceLink } from './workspace-links';
import CategoryNavigation from './CategoryNavigation';
import { toolIcons, categoryMeta } from './ui';
import { ProjectReturn } from './related-workspaces';
import TaskTrail from './TaskTrail';
import { transferOrigin, sameTaskProvider, createTask, defaultPreferences, editTask, hasUnsavedTask, importWorkspace, normalizeFavorites, validatePreferences, sensitiveTaskSummary, snapshotTasks, workspaceFileByteLimit, workspaceSnapshot } from './workbench';
import { resumeAppearance, suspendAppearance, useAppearanceFailure, watchAppearance } from './appearance-guard';
import { disableLayout, LayoutRecovery } from './AppearanceExtensions';
import type { Preferences, Task } from './workbench';
import { saveText } from './files';
import { version as appVersion } from '../package.json';
import { ConfirmationProvider, useBeforeUnload } from './Confirmation';
import { DisplayModeProvider } from './DisplayMode';
import { modShortcut } from './platform-keys';

registerDesktopCatalog(syncDesktopEntries);
const UserGuideModal = lazy(() => import('./UserGuideModal'));
const OfficialPluginManager = lazy(() => import('./OfficialPluginManager'));
const CaptureWorkbench = lazy(() => import('./CaptureWorkbench'));
const VisualWorkbench = lazy(() => import('./VisualWorkbench'));
const ColorWorkbench = lazy(() => import('./ColorWorkbench'));
const Settings = lazy(() => import('./Settings'));

type Page = OverviewMode | 'settings' | 'plugins' | 'task' | WorkspaceModuleId;
type Job = { client?:ReturnType<typeof toolClient>; abort?:AbortController; worker?: Worker; pluginUrl?: string; timeout: ReturnType<typeof setTimeout> };
function readPreference(key: string): unknown { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } }
function initialPreferences(): Preferences {
  const saved = readPreference('devkit:preferences');
  return saved ? validatePreferences(saved) : { ...defaultPreferences, theme: readPreference('devkit:dark') === true ? 'dark' : 'system' };
}

export default function App() {
  const { ready } = useOfficialPlugins();
  useEffect(() => { void migrateLanHosts(); }, []);
  if (!ready && window.devkitPlugins) return <Skeleton kind="list" label="正在打开工作台…" />;
  return <ReadyApp />;
}
function ReadyApp() {
  const {registry}=useOfficialPlugins();
  const [keys, setKeys] = useState(() => savedPreferences(initialPreferences()));
  const preferences = useMemo(() => activePreferences(keys), [keys, registry]);
  const setPreferences = useCallback<React.Dispatch<React.SetStateAction<Preferences>>>(update => {
    setKeys(previous => {
      const current = activePreferences(previous);
      const next = typeof update === 'function' ? update(current) : update;
      return next === current ? previous : savedPreferences(next);
    });
  }, []);
  return <DisplayModeProvider mode={preferences.displayMode}><ConfirmationProvider><SharingProvider><Workbench preferences={preferences} setPreferences={setPreferences} /></SharingProvider></ConfirmationProvider></DisplayModeProvider>;
}
function Workbench({ preferences, setPreferences }: { preferences: Preferences; setPreferences: React.Dispatch<React.SetStateAction<Preferences>> }) {
  const plugins = useOfficialPlugins();
  const layout = useLayout();
  const catalog = useActiveCatalog();
  const { hasWorkspace, hasTool } = catalog;
  const [hostDraft, setHostDraft] = useState<Partial<import('./lan-api').HostDraft>>();
  const [serviceSeed, setServiceSeed] = useState<ServiceDraft>();
  const [workspaceSeed, setWorkspaceSeed] = useState<InputSeed & { page: WorkspaceModuleId }>();
  const [httpInitial, setHttpInitial] = useState<HttpDraft | null>(null);
  const [tasks, setTasks] = useState<Task[]>(() => preferences.startup !== 'home' && hasTool(preferences.startup) ? [createTask(preferences.startup, preferences.indent)] : []);
  const [activeId, setActiveId] = useState<string | null>(tasks[0]?.id ?? null);
  const [pageKey, setPageKey] = useState<Page>(tasks.length ? 'task' : 'home');
  const requestedPage = entryRoute(pageKey);
  const setPage = (next:Page) => setPageKey(workspaceAddress(next));
  const [overviewMode, setOverviewMode] = useState<OverviewMode>('home');
  const libraryOrigins = useRef(new Map<string, HTMLButtonElement>());
  const imageInputs = useRef(new Map<string, File>());
  const fileDrafts = useRef(new Map<string, FileAnalysisDraft>());
  const [performanceVisit, setPerformanceVisit] = useState(0);
  const [homeVisit, setHomeVisit] = useState<{ screen: OverviewScreen }>({ screen: 'launch' });
  const [monitorFocus, setMonitorFocus] = useState<{ id: string }>();
  const [favoriteKeys, setFavoriteKeys] = useState<string[]>(() => {
    const saved = readPreference('devkit:favorites');
    return Array.isArray(saved) ? normalizeFavorites(saved).map(toolAddress) : ['json', 'timestamp'];
  });
  const favorites = useMemo(() => favoriteKeys.map(entryRoute), [favoriteKeys, plugins.registry]);
  function setFavorites(update: React.SetStateAction<ToolId[]>) {
    setFavoriteKeys(keys=>(typeof update==='function' ? update(keys.map(entryRoute)) : update).map(toolAddress));
  }
  const [recent, setRecent] = useState<ToolId[]>([]);
  const sharedTabs = useSharedTabs();
  const [recentKeys, setRecentShared] = useState<WorkspaceModuleId[]>([]);
  const recentShared = useMemo(() => recentKeys.map(entryRoute).filter(hasWorkspace), [recentKeys, hasWorkspace, plugins.registry]);
  const [collapsed, setCollapsed] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  const [searchOpen, setSearchOpen] = useState<boolean | 'resume'>(false), [saveOpen, setSaveOpen] = useState(false), [includeSensitive, setIncludeSensitive] = useState(false);
  const [savingWorkspace, setSavingWorkspace] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [guideConfig, setGuideConfig] = useState<GuideLaunchOptions | null>(null);
  const [sharedOrderSource, setSharedOrderSource] = useState<HTMLButtonElement | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const noticeId = useRef(0);
  const [freshSearch, setFreshSearch] = useState(false);
  const [hint, setHint] = useState<{label:string; left:number; top:number}>();
  function showSidebarHint(target: EventTarget | null) {
    const anchor = target instanceof Element && target.closest<HTMLButtonElement>('button[title]');
    if (!collapsed || narrow || !anchor || anchor.closest('.category-panel')) { setHint(undefined); return; }
    const rect = anchor.getBoundingClientRect();
    setHint({label:anchor.title,left:rect.right + 10, top:rect.top + rect.height / 2});
  }
  function chooseTask(fresh: boolean) {
    setFreshSearch(fresh); setSearchOpen(true);
  }
  const [sharedColor, setSharedColor] = useState('#147D64');
  const [colorFavorites, setColorFavorites] = useState(savedColors);
  const jobs = useRef(new Map<string, Job>()), execute = useRef<(() => void) | null>(null);
  const workspaceFile = useRef<HTMLInputElement>(null), saveDialog = useRef<HTMLDialogElement>(null);
  const tasksRef = useRef(tasks); tasksRef.current = tasks;
  useEffect(()=>{
    setTasks(current=>current.map(task=>{
      const toolId=taskRoute(task.toolId,task.provider);
      return toolId===task.toolId ? task : {...task,toolId};
    }));
  },[plugins.registry]);
  const availableTask = (task:Task) => hasTool(task.toolId) && sameTaskProvider(task);
  const visibleTasks = useMemo(() => tasks.filter(availableTask), [tasks, hasTool, plugins.registry]);
  const visibleFavorites = useMemo(() => favorites.filter(hasTool), [favorites, hasTool]);
  const visibleRecent = useMemo(() => recent.map(entryRoute).filter(hasTool), [recent, hasTool]);
  const pinnedShared = useMemo(() => preferences.pinnedSharedModules.filter(hasWorkspace), [preferences.pinnedSharedModules, hasWorkspace]);
  const toolIndex = useMemo(() => new Map(tools.map(tool => [tool.id, tool])), [tools, plugins.registry]);
  const activeTask = visibleTasks.find(task => task.id === activeId);
  const currentTool = activeTask && toolIndex.get(activeTask.toolId);
  const sharedModules = useMemo(() => {
    const index = new Map(workspaceModules.map(item => [item.id, item]));
    return normalizeSharedModuleOrder(preferences.sharedModuleOrder).filter(hasWorkspace).map(id => index.get(id)!);
  }, [preferences.sharedModuleOrder, hasWorkspace, plugins.registry]);
  const unavailable = (id: Page) => id === 'task' ? !activeTask : !isOverviewMode(id) && id !== 'settings' && id !== 'plugins' && !hasWorkspace(id);
  const page = unavailable(requestedPage) ? 'home' : requestedPage;
  const currentOverview = overviewPages.find(item => item.mode === page);
  const tabOpen = (id: WorkspaceModuleId) => sharedTabs.entries.some(tab => tab.id === id);
  const currentSharedId = sharedModules.find(item => item.id === page)?.id;
  const suspendedLinks = useRef(new Map<WorkspaceModuleId, string>());
  useEffect(() => {
    if (requestedPage !== page) setPage(page);
    for (const entry of sharedTabs.entries) {
      if (!hasWorkspace(entry.id)) suspendedLinks.current.set(workspaceAddress(entry.id), entry.hash);
    }
    const link = parseWorkspaceLink(location.hash);
    if (link && !hasWorkspace(link.page)) history.replaceState(null, '', location.pathname + location.search);
  }, [requestedPage, page, sharedTabs.entries, hasWorkspace]);
  const sensitiveTasks = saveOpen ? sensitiveTaskSummary(tasks) : [];
  const snapshotList = useMemo(() => saveOpen ? snapshotTasks(tasks, includeSensitive) : [], [saveOpen, tasks, includeSensitive]);
  const snapshotCount = snapshotList.length;
  const runningTasks = visibleTasks.filter(task => task.status === 'running');
  const sharingStartupError = useSharingStartupError();
  useBeforeUnload(tasks.some(hasUnsavedTask));
  const pluginShare = usePluginShare(page === 'plugins', notice);
  const [pluginVisit, setPluginVisit] = useState<{ origin: Page; target: string; view: PluginView; intent?: PluginIntent; resumeSearch?: boolean; opener: Element | null }>({ origin: 'home', target: '', view: 'catalog', opener: null });
  useEffect(() => {
    if (!window.devkitPlugins) return;
    function show(event: Event) {
      const { id: target = '', view, intent } = (event as CustomEvent<{id?:string; view: PluginView; intent?: PluginIntent}>).detail;
      if (page === 'plugins' && !target && !intent) return;
      const opener = document.activeElement;
      setPluginVisit(previous => ({
        origin: page === 'plugins' ? previous.origin : page, target, view, intent, opener, resumeSearch: !!searchOpen,
      }));
      setSearchOpen(false);
      setPage('plugins');
      if (narrow) setCollapsed(true);
    }
    window.addEventListener('devkit:open-plugins', show);
    return () => window.removeEventListener('devkit:open-plugins', show);
  }, [page, narrow, searchOpen]);
  function leavePlugins(message?: string) {
    const { origin, opener } = pluginVisit;
    setPage(unavailable(origin) ? 'home' : origin);
    if (pluginVisit.resumeSearch) setSearchOpen('resume');
    if (message) notice(message);
    requestAnimationFrame(() => {
      if (opener instanceof HTMLElement && opener.isConnected && !opener.closest('[hidden],[inert]')) opener.focus({ preventScroll: true });
    });
  }
  function notice(message: string, kind: NoticeKind = 'info', undo?: () => void) {
    if (!message.trim()) return;
    const entry = { id: ++noticeId.current, message, kind, undo };
    setNotices(old => [...old, entry].slice(-3));
  }
  useEffect(() => {
    if (sharingStartupError) notice(`局域网共享未能自动启动。请在共享设置中检查后重试。 ${sharingStartupError}`, 'error');
  }, [sharingStartupError]);
  function patch(id: string, values: Partial<Task>) {
    setTasks(current => current.map(task => {
      if (task.id !== id) return task;
      const changed = values.status === 'success' && values.output !== task.output;
      return { ...task, ...values, saved: changed ? false : task.saved, revision: changed ? (task.revision ?? 0) + 1 : task.revision };
    }));
  }
  function edit(id: string, values: Partial<Task>) {
    // An asynchronous paste/import may finish after a keyboard-triggered run starts.
    stop(id);
    setTasks(current => current.map(task => task.id === id ? editTask(task, values) : task));
  }
  function focusTask(id: string) { setActiveId(id); navigate('task'); }
  function openTool(toolId: ToolId, fresh = false, input?: string, options?: Options, origin?: Pick<Task, 'fileName' | 'encoding' | 'source' | 'originFile' | 'sensitiveOrigin'>) {
    if (!hasTool(toolId)) return;
    const existing = fresh ? undefined : tasksRef.current.find(task =>
      availableTask(task) && task.toolId === toolId && (!options || Object.entries(options).every(([key, value]) => task.options[key] === value)));
    let openedId = existing?.id;
    if (existing) focusTask(existing.id);
    else {
      const task = { ...createTask(toolId, preferences.indent, input), ...origin };
      if (toolId === 'yaml' && input !== undefined) task.options.mode = 'json-yaml';
      if (options) task.options = { ...task.options, ...options };
      if (isColorTool(toolId) && input !== undefined) setSharedColor(input.trim());
      openedId = task.id;
      setTasks(current => [...current, task]); focusTask(task.id);
    }
    setRecent(current => [...new Set([toolAddress(toolId), ...current])].slice(0, tools.length));
    return openedId;
  }
  function sendImage(route: ToolId, file: File) {
    if (route !== 'screen-capture' && !toolClient(route)?.imageAction) return notice('接收图片的工具已停用。', 'error');
    const id=openTool(route,true);
    if(id) imageInputs.current.set(id,file);
  }
  const receiveCapture=useEffectEvent(({data,error}:{data?:Uint8Array<ArrayBuffer>;error?:string})=>{
    if(error) notice(error,'error');
    else if(data)sendImage('screen-capture',new File([data],'截图.png',{type:'image/png'}));
  });
  useEffect(()=>window.devkitDesktop?.onCaptured?.(result=>receiveCapture(result)),[]);
  const openDetection: OpenDetection = (match, file, archives) => {
    if (!catalog.accepts(match)) return;
    if (match.kind === 'tool') {
      const openedId = openTool(match.id, true, match.input, match.options, match.input !== undefined ? file : undefined);
      if (openedId && archives) fileDrafts.current.set(openedId, { file: archives[0], right: archives[1] });
      return;
    }
    if (match.httpDraft) setHttpInitial(match.httpDraft);
    if (match.workspaceInput !== undefined) setWorkspaceSeed(oneTimeSeed({ page: match.id, text: match.workspaceInput }, setWorkspaceSeed));
    setServiceSeed(match.service);
    setHostDraft(match.hostDraft);
    if (match.payload) setWorkspaceSeed(oneTimeSeed({ ...match.payload, page: match.id, text: match.workspaceInput ?? '' }, setWorkspaceSeed));
    if (match.resourceId) openWorkspaceLink(match.id, match.resourceId);
    else navigate(match.id);
  };
  function stop(id: string) {
    const job = jobs.current.get(id);
    if (job) { job.abort?.abort(); job.worker?.terminate(); clearTimeout(job.timeout); jobs.current.delete(id); }
  }
  function cancel(id: string) { stop(id); patch(id, { status: 'cancelled', error: '' }); }
  useEffect(() => {
    for (const id of imageInputs.current.keys()) {
      const task = tasksRef.current.find(item => item.id === id);
      if (!task || !availableTask(task)) imageInputs.current.delete(id);
    }
    for (const [id, job] of jobs.current) {
      const task = tasksRef.current.find(t => t.id === id);
      if (task && (!availableTask(task) || (job.client && toolClient(task.toolId)!==job.client) || (job.pluginUrl && toolWorkerUrl(task.toolId, plugins) !== job.pluginUrl))) cancel(id);
    }
  }, [plugins]);
  function run(id: string) {
    const task = tasksRef.current.find(item => item.id === id);
    if (!task || byAnalysis.get(task.toolId)?.ext === 'file' || jobs.current.has(id) || isColorTool(task.toolId) || ['screen-capture', 'qr-code', 'css-flex', 'css-motion-shadow'].includes(task.toolId)) return;
    if (!availableTask(task)) return;
    if (toolWorkerUrl(task.toolId, plugins) && task.input.length > 2_000_000) {
      patch(id, { status:'error', error:'输入超过 2 MB，请缩小内容后重试。' });
      return;
    }
    patch(id, { status: 'running', error: '' });
    const started = performance.now();
    const fail = (error: string) => { stop(id); patch(id, { status: 'error', error }); };
    const client=toolClient(task.toolId);
    if(client?.runClient) {
      const provider=plugins.registry.tools[task.toolId];
      const abort=new AbortController();
      const timeoutMs = typeof client.timeoutMs === 'number' && Number.isFinite(client.timeoutMs)
        ? Math.max(1000, Math.min(client.timeoutMs, 90_000)) : 20_000;
      const job:Job={client,abort,timeout:setTimeout(()=>fail('插件执行超时，请缩小输入后重试'),timeoutMs)};
      jobs.current.set(id,job);
      void Promise.resolve().then(()=>client.runClient!({input:task.input,options:task.options,signal:abort.signal,
        assetUrl:file=>pluginAssetUrl(provider,file)})).then(output=>{
        if(jobs.current.get(id)!==job)return;
        stop(id);patch(id,{status:'success',output,error:'',elapsed:Math.round(performance.now()-started)});
      }).catch(error=>{if(jobs.current.get(id)===job)fail(String(error));});
      return;
    }
    try {
      const url = toolWorkerUrl(task.toolId,plugins);
      const worker = url ? new Worker(url,{type:'module'}) : new Worker(new URL('./tool.worker.ts', import.meta.url), { type: 'module' });
      const timeout = setTimeout(() => fail('处理超时，任务已停止。请缩小输入或简化表达式后重试。'), task.toolId === 'regex' ? 3000 : 10_000);
      jobs.current.set(id, { worker, timeout, pluginUrl:url });
      worker.onmessage = event => {
        if (jobs.current.get(id)?.worker !== worker) return;
        stop(id);
        if (event.data.error) patch(id, { status: 'error', error: String(event.data.error) });
        else patch(id, { status: 'success', matchCount: event.data.matchCount, output: toolClient(task.toolId)?.mergeOutput?.(task.elapsed === null ? '' : task.output, String(event.data.output)) ?? String(event.data.output ?? ''), error: '', elapsed: Math.round(performance.now() - started) });
      };
      worker.onerror = () => fail('执行模块加载失败，请检查插件状态后重试。');
      worker.onmessageerror = () => fail('无法读取处理结果，请重试。');
      worker.postMessage({ id: url ? localEntry(task.toolId) : task.toolId, input: task.input, options: task.options });
    } catch (error) { fail(`无法启动处理任务：${String(error)}`); }
  }
  execute.current = page === 'task' && activeId && !searchOpen && !saveOpen ? () => run(activeId) : null;
  function closeTask(id: string) {
    const index = tasks.findIndex(task => task.id === id), task = tasks[index];
    if (!task) return;
    libraryOrigins.current.delete(id);
    const fileDraft = fileDrafts.current.get(id);
    imageInputs.current.delete(id);
    fileDrafts.current.delete(id);
    stop(id); setTasks(current => current.filter(item => item.id !== id));
    if (activeId === id) {
      const position = visibleTasks.findIndex(item => item.id === id);
      const next = visibleTasks[position + 1] ?? visibleTasks[position - 1];
      setActiveId(next?.id ?? null);
    }
    notice(`已关闭 ${tools.find(tool => tool.id === task.toolId)!.name}${isColorTool(task.toolId) ? '，图片与颜色面板临时状态已释放' : ''}`, 'success', isColorTool(task.toolId) ? undefined : () => {
      if (tasksRef.current.some(item => item.id === id)) { focusTask(id); return; }
      if (fileDraft) fileDrafts.current.set(id, fileDraft);
      setTasks(current => [...current.slice(0, index), { ...task, status: task.status === 'running' ? 'cancelled' : task.status }, ...current.slice(index)]); focusTask(id);
    });
  }
  function navigate(next: Page, fromLink = false, homeScreen: OverviewScreen = 'launch') {
    if (workspaceModules.some(m => m.id === next) && !hasWorkspace(next)) {
      if (fromLink) history.replaceState(null, '', location.pathname + location.search);
      return;
    }
    if (hasWorkspace(next)) {
      const id = next as WorkspaceModuleId;
      const savedHash = suspendedLinks.current.get(workspaceAddress(id));
      suspendedLinks.current.delete(workspaceAddress(id));
      if (!fromLink && savedHash && parseWorkspaceLink(savedHash)?.id) {
        history.replaceState(null, '', savedHash);
        window.dispatchEvent(new Event('hashchange'));
        return;
      }
    }
    if (!fromLink && parseWorkspaceLink(location.hash)) {
      history.replaceState(null, '', location.pathname + location.search);
      window.dispatchEvent(new Event('hashchange'));
    }
    if (isOverviewMode(next)) setOverviewMode(next);
    if (next === 'home') setHomeVisit({ screen: homeScreen });
    if (hasWorkspace(next)) {
      const modId = next as WorkspaceModuleId;
      sharedTabs.open(modId, fromLink ? location.hash : '#' + workspaceAddress(modId));
      setRecentShared(current => [...new Set([workspaceAddress(modId), ...current])].slice(0, 8));
    }
    setPage(next);
    if (window.matchMedia('(max-width: 760px)').matches) setCollapsed(true);
  }
  function togglePinShared(id: WorkspaceModuleId) {
    setPreferences(current => {
      const exists = current.pinnedSharedModules.includes(id);
      if (!exists && current.pinnedSharedModules.filter(hasWorkspace).length >= 10) { notice('最多置顶 10 个常用共享栏目。'); return current; }
      const pinnedSharedModules = exists ? current.pinnedSharedModules.filter(item => item !== id) : [...current.pinnedSharedModules.filter(hasWorkspace), id, ...current.pinnedSharedModules.filter(item => !hasWorkspace(item))].slice(0, 10);
      return { ...current, pinnedSharedModules };
    });
  }
  const followLink = useEffectEvent(() => { const link = parseWorkspaceLink(location.hash); if (link) navigate(link.page, true); });
  useEffect(() => {
    const follow = () => followLink();
    follow();
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  function toggleFavorite(id: ToolId) {
    const index = favorites.indexOf(id);
    setFavorites(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
    if (index >= 0) notice('已取消收藏「' + tools.find(tool => tool.id === id)!.name + '」', 'info', () => {
      setFavorites(current => current.includes(id) ? current : [...current.slice(0, index), id, ...current.slice(index)]);
    });
  }
  async function restoreWorkspace(file?: File) {
    if (!file) return;
    try {
      if (file.size > workspaceFileByteLimit) throw new Error('工作区文件超过大小限制。');
      const restored = importWorkspace(await file.text());
      if (!restored.tasks.length) { notice('工作区没有可恢复的文本任务。'); return; }
      setTasks(current => [...current, ...restored.tasks.map(task => ({ ...task, saved: true }))]);
      const preferred = restored.tasks[restored.active];
      const target = availableTask(preferred) ? preferred : restored.tasks.find(availableTask);
      if (target) focusTask(target.id);
      else navigate('home');
      setRecent(current => [...new Set([...restored.tasks.map(task => toolAddress(task.toolId)), ...current])]);
      const waiting = restored.tasks.filter(task => !availableTask(task)).length;
      notice(`已恢复 ${restored.tasks.length} 个任务。` + (waiting ? `其中 ${waiting} 个任务在对应插件启用后显示。` : '导入结果标记为待更新，请重新处理。'), 'success');
    } catch (error) { notice(`恢复失败：${error instanceof Error ? error.message : String(error)}`, 'error'); }
  }
  async function saveWorkspace() {
    if (savingWorkspace) return;
    setSavingWorkspace(true);
    setSaveError('');
    try {
      const current = tasksRef.current;
      const saved = new Set(snapshotTasks(current, includeSensitive));
      const snapshot = workspaceSnapshot(current, activeId, includeSensitive);
      const result = await saveText(snapshot, 'devkit-workspace.json', notice);
      if (result === '已取消保存') return;
      setTasks(latest => latest.map(task => saved.has(task) ? { ...task, saved: true } : task));
      setSaveOpen(false);
    } catch (error) { setSaveError(`保存失败：${error instanceof Error ? error.message : String(error)}`); }
    finally { setSavingWorkspace(false); }
  }
  const {trial,setTrial} = useThemeTrial(page==='settings');
  const failedAppearance = useAppearanceFailure();
  const mode = useThemeMode(preferences.theme,failedAppearance ? '' : trial);
  const stored=themePair(preferences);
  const selection = selectTheme(stored,trial);
  useEffect(()=>{
    const pair=preferences.themePair;
    if(!pair || !plugins.ready || (stored.light===pair.light && stored.dark===pair.dark))return;
    setPreferences(value=>({...value,themePair:themePair(value)}));
  },[plugins.ready,stored.light,stored.dark,preferences.themePair,setPreferences]);
  const activeStyle = failedAppearance ? 'default' : normalizeThemeStyle(selection[mode]);
  useEffect(()=>{if(trial && (failedAppearance || !themeStyle(trial.key)))setTrial('')},[trial,failedAppearance,plugins.extensions,setTrial]);
  const appearanceNames = JSON.stringify([
    ...plugins.extensions.filter(e=>'tokensVersion' in e && e.id===activeStyle).map(e=>e.name),
    ...Object.keys(layout.current).flatMap(slot=>layout.active(slot).map(e=>e.name)),
  ]);
  useEffect(()=>watchAppearance(JSON.parse(appearanceNames)),[appearanceNames,failedAppearance]);
  useEffect(()=>{
    function recover(event:KeyboardEvent){
      if(event.key==='F12' && event.shiftKey && (event.ctrlKey||event.metaKey)){
        event.preventDefault();
        if(!failedAppearance && appearanceNames!=='[]')suspendAppearance(JSON.parse(appearanceNames));
      }
    }
    window.addEventListener('keydown',recover);
    return ()=>window.removeEventListener('keydown',recover);
  },[appearanceNames,failedAppearance]);
  function disableAppearance(){
    try {
      disableLayout();
      setTrial('');
      setPreferences(current=>({...current,themeStyle:'default',themePair:undefined}));
      resumeAppearance();
    } catch { notice('暂时无法保存，已继续使用基础界面。','error'); }
  }
  useEffect(() => {
    document.documentElement.dataset.themeStyle = activeStyle;
    document.documentElement.dataset.theme = mode;
  }, [mode,activeStyle]);
  useEffect(() => {
    try { localStorage.setItem('devkit:preferences', JSON.stringify(savedPreferences(preferences))); } catch { notice('偏好设置无法持久保存；本次会话仍然生效。', 'error'); }
  }, [preferences]);
  useEffect(() => { try { localStorage.setItem('devkit:favorites', JSON.stringify(favoriteKeys)); } catch { notice('收藏无法持久保存，请导出设置备份。', 'error'); } }, [favoriteKeys]);
  useEffect(() => { try { localStorage.setItem('devkit:colors', JSON.stringify(colorFavorites)); } catch { notice('收藏色无法保存，请导出备份。', 'error'); } }, [colorFavorites]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !event.isComposing) {
        if (document.querySelector('dialog[open]:not(.command-dialog)')) return;
        event.preventDefault();
        setSearchOpen(current => !current);
        return;
      }
      if (document.querySelector("dialog[open]")) return;
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && execute.current) { event.preventDefault(); execute.current(); }
    };
    const currentJobs = jobs.current;
    window.addEventListener('keydown', handler, true);
    return () => { window.removeEventListener('keydown', handler, true); currentJobs.forEach(job => { job.abort?.abort(); job.worker?.terminate(); clearTimeout(job.timeout); }); currentJobs.clear(); };
  }, []);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const update = () => { setNarrow(media.matches); setCollapsed(media.matches); };
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (!narrow || collapsed) return;
    const previous = document.activeElement;
    const sidebar = document.querySelector<HTMLElement>('.sidebar');
    const controls = () => [...(sidebar?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])].filter(element => element.getClientRects().length > 0);
    controls()[0]?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (event.key === 'Escape') { event.preventDefault(); setCollapsed(true); }
      if (event.key !== 'Tab') return;
      const items = controls(), first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', trap);
    return () => { document.removeEventListener('keydown', trap); if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, [narrow, collapsed]);
  useEffect(() => { if (saveOpen) saveDialog.current?.showModal(); else saveDialog.current?.close(); }, [saveOpen]);
  const toolCounts = new Map<ToolId, number>();
  const taskTabs: WorkspaceTab[] = visibleTasks.map(task => {
    const tool = toolIndex.get(task.toolId)!, Icon = toolIcons[task.toolId];
    const sequence = (toolCounts.get(task.toolId) ?? 0) + 1;
    toolCounts.set(task.toolId, sequence);
    const live = ['screen-capture', 'qr-code', 'css-flex', 'css-motion-shadow'].includes(task.toolId);
    const dot = task.status === 'error' ? 'error' : task.status === 'success' ? 'success' : !live && ['stale', 'idle'].includes(task.status) && task.input ? 'stale' : '';
    return { id: task.id, name: task.fileName || tool.name + (sequence > 1 ? ' ' + sequence : ''), panel: 'task-' + task.id,
      icon: task.status === 'running' ? <LoaderCircle size={14} className="spin" /> : <Icon size={14} />,
      indicator: dot && <i className={'tab-state-' + dot} title={{ error: '处理失败', success: '已完成', stale: '未更新的输入' }[dot]} />,
      status: task.status, select: () => focusTask(task.id), close: () => closeTask(task.id), closeLabel: `关闭${tool.name}任务 ${sequence}` };
  });
  const openTabs = [...taskTabs, ...sharedTabs.entries.filter(entry => hasWorkspace(entry.id)).map(entry => sharedTab(entry, () => {
    const resource = parseWorkspaceLink(entry.hash)?.id;
    if (resource) openWorkspaceLink(entry.id, resource);
    else navigate(entry.id);
  }, () => sharedTabs.close(entry.id)))];
  const searchShortcut = modShortcut('K');
  const runShortcut = modShortcut('↵');
  return <div data-navigation={layout.navigation} data-frame={layout.frame} data-overview={layout.overview} data-card={layout.card} className={`app ${collapsed ? narrow ? 'drawer-closed' : 'sidebar-collapsed' : ''}`} data-density={preferences.density} style={{ '--code-size': `${preferences.fontSize}px` } as CSSProperties}>
    {!failedAppearance && <LayoutRecovery />}
    {failedAppearance && <aside className="appearance-recovery" role="alert">
      <strong>已切换到基础界面</strong>
      <span>{failedAppearance.length ? '暂停使用的外观扩展有'+failedAppearance.join('、')+'。' : ''}当前工作内容已保留。</span>
      <button className="secondary-button" onClick={resumeAppearance}>重试</button>
      <button className="secondary-button" onClick={disableAppearance}>停用这组外观</button>
    </aside>}
<MotionPresence kind="drawer" present={!collapsed && narrow}>{!collapsed && narrow && <button className="sidebar-backdrop" tabIndex={-1} aria-label="关闭工具导航" onClick={() => setCollapsed(true)} />}</MotionPresence>
    {collapsed && !narrow && hint && <div role="tooltip" className="sidebar-hint" style={{left:hint.left,top:hint.top}}>{hint.label}</div>}
    <aside onPointerOver={e => { if (e.pointerType !== 'touch') showSidebarHint(e.target); }} onPointerLeave={() => setHint(undefined)} onFocus={e => showSidebarHint(e.target)} onBlur={() => setHint(undefined)} onClick={() => setHint(undefined)} inert={narrow && collapsed} className="sidebar" role={narrow && !collapsed ? 'dialog' : undefined} aria-modal={narrow && !collapsed ? true : undefined} aria-label="工具导航与工作台">
        {!narrow && <button className="skip-workbench" type="button" onClick={() => document.getElementById('workbench-main')?.focus()}>跳至主内容</button>}
        <button className="brand" onClick={() => navigate('home')} title="工作台总览"><span className="brand-mark"><Code2 size={22} /></span><span className="brand-word"><strong>DevKit<span>.</span></strong><small>本地开发工作台</small></span></button>
      {narrow && <button className="sidebar-search" aria-label="打开工具搜索" onClick={() => { setCollapsed(true); setSearchOpen(true); }}><Search size={15} /><span>搜索工具或用途</span><kbd>{searchShortcut}</kbd></button>}
      <div className="sidebar-workspace">{overviewPages.map(({ mode, label, Icon }) => (
        <button className={`nav-item ${page === mode ? 'active' : ''}`} aria-current={page === mode ? 'page' : undefined} title={label} key={mode} onClick={() => navigate(mode)}>
          <Icon size={17} /><span>{label}</span><small>{mode === 'home' ? catalog.tools.length : mode === 'favorites' ? visibleFavorites.length : visibleRecent.length}</small>
        </button>
      ))}
        {window.devkitPlugins && <button className={page === 'plugins' ? 'nav-item active' : 'nav-item'} aria-current={page === 'plugins' ? 'page' : undefined} title="官方插件" onClick={() => openPluginManager()}><Package size={17}/><span>官方插件</span><small>{page === 'plugins' ? { local: '本机', catalog: '在线', offline: '离线', lan: '局域网' }[pluginVisit.view] : plugins.plugins.length || ''}</small></button>}
        <PluginShareNavigation share={pluginShare} />
      </div>
      <CategoryNavigation dismissKey={`${collapsed}-${searchOpen}-${page}`} activeToolId={page === 'task' ? activeTask?.toolId : undefined} tasks={visibleTasks} narrow={narrow} onChoose={openTool} favorites={visibleFavorites} onFavorite={toggleFavorite} page={page} onChooseWorkspace={navigate} sharedModules={sharedModules} pinnedShared={pinnedShared} recentShared={recentShared} sharedNavView={preferences.sharedNavView} onSharedNavViewChange={sharedNavView => setPreferences(current => ({ ...current, sharedNavView }))} onTogglePinShared={togglePinShared} onEditSharedOrder={setSharedOrderSource} />
      <div className="sidebar-bottom"><button className={`nav-item ${page === 'settings' ? 'active' : ''}`} title="设置" onClick={() => navigate('settings')}><Settings2 size={17} /><span>偏好设置</span><small>v{appVersion}</small></button><div className="local-badge"><ShieldCheck size={15} /><div><strong>离线运行 · 数据留在本机</strong><small>无需登录，无遥测</small></div></div></div>
    </aside>
    <main id="workbench-main" tabIndex={-1} inert={narrow && !collapsed}><header className="topbar floating-navbar">
      <div className="breadcrumb"><button className="icon-button" aria-label={collapsed ? '展开导航' : '收起导航'} onClick={() => setCollapsed(current => !current)}>{collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}</button><button onClick={() => navigate('home')}>工作台</button><span>/</span><strong>{workspaceModules.find(item => item.id === page)?.name || (page === 'task' ? currentTool?.category : page === 'plugins' ? '官方插件' : page === 'settings' ? '偏好设置' : page === 'home' ? '总览' : currentOverview?.label)}</strong></div>
      {collapsed && !narrow && <SharedWorkspaceNavigation page={page} onChoose={navigate} modules={sharedModules} pinned={pinnedShared} recent={recentShared} view={preferences.sharedNavView} onViewChange={sharedNavView => setPreferences(current => ({ ...current, sharedNavView }))} onTogglePin={togglePinShared} onEditOrder={setSharedOrderSource} />}
      <div className="top-actions">
        <button data-search-capsule className="top-search secondary-button" aria-label="打开工具搜索" onClick={event => { event.currentTarget.focus({ preventScroll: true }); setSearchOpen(true); }}><Search size={15} /><span>搜索</span><kbd>{searchShortcut}</kbd></button>
        <ActionPopover className="workspace-menu" label="工作区" triggerClassName="text-button" trigger={<><FolderOpen size={15} /><span>工作区</span></>}>
        <button className="text-button" onClick={() => workspaceFile.current?.click()} aria-label="恢复工作区" title="恢复工作区"><FolderOpen size={15} /><span>恢复工作区</span></button>
        <button className="text-button" disabled={!tasks.length} onClick={() => { setIncludeSensitive(false); setSaveError(''); setSaveOpen(true); }} aria-label="保存工作区" title="保存工作区"><Save size={15} /><span>保存工作区</span></button>
        </ActionPopover>
        <ConfigStorage />
        {currentSharedId && (
          <button
            className="text-button"
            aria-haspopup="dialog"
            title="查看当前共享栏目使用说明"
            onClick={() => setGuideConfig({ tab: 'shared', moduleId: currentSharedId })}
          >
            <BookOpen size={15} /><span>本栏说明</span>
          </button>
        )}
        <SharingButton />
      </div>
    </header>
      <ProjectReturn page={page} />
      <MotionPresence kind="panel" present={openTabs.length > 0}>{openTabs.length > 0 && <div className="task-strip">
        <button className={`home-tab ${!currentSharedId && page !== 'task' && page !== 'plugins' ? 'selected' : ''}`} onClick={() => navigate('home')} title="工作台总览" aria-label="工作台总览"><LayoutGrid size={16} /></button>
        <WorkspaceTabs items={openTabs} active={page === 'task' ? activeId : currentSharedId} label="已打开的任务与共享栏目"
          onEmpty={() => navigate('home')} fallbackFocus={() => document.querySelector('.breadcrumb .icon-button')} />
        <ActionPopover className="task-create" triggerClassName="icon-button" label="新建任务" trigger={<Plus size={16} />}><button onClick={() => chooseTask(false)}>打开工具</button><button onClick={() => chooseTask(true)}>新建独立任务</button></ActionPopover>
      </div>}</MotionPresence>
      <div className="workspace-stage">
        {window.devkitPlugins && <WorkspacePane data-motion-page className="workspace official-plugin-page" hidden={page !== 'plugins'} aria-label="官方插件">
          <OfficialPluginManager active={page === 'plugins'} target={pluginVisit.target} view={pluginVisit.view} intent={pluginVisit.intent}
            onTryTheme={key=>{
              if(failedAppearance || !themeStyle(key)){notice('当前无法试用，请检查主题或恢复外观。','error');return}
              navigate('settings');
              setTrial({target:'both',key,fromStore:true});
            }}
            share={pluginShare} onView={view => setPluginVisit(current => ({ ...current, view, intent: undefined }))} onBack={leavePlugins} />
        </WorkspacePane>}
        <WorkspacePane idleDeps={[plugins.registry]} id="panel-logs" data-motion-page hidden={page !== 'logs'} className="workspace"><LogCenter active={page === 'logs'} /></WorkspacePane>
        <WorkspacePane idleDeps={[plugins.registry, httpInitial]} id="panel-http" data-motion-page hidden={page !== 'http'} className="workspace http-workspace"><HttpWorkbench active={page === 'http'} initial={httpInitial} onNotice={notice} onGenerate={config => openTool('http-code', true, config)} /></WorkspacePane>
        <WorkspacePane idleDeps={[plugins.registry]} tabOpen={tabOpen('projects')} id="panel-projects" data-motion-page hidden={page !== 'projects'} className="workspace project-workspace"><ProjectCenter visible={page === 'projects'} /></WorkspacePane>
        <PluginWorkspaces page={page} seed={workspaceSeed}
          consumeSeed={workspaceSeed?.consume} onOpenTool={id => openTool(id)} onPrepareHttp={setHttpInitial} />
        <WorkspacePane idleDeps={[plugins.registry]} id="panel-transfer" data-motion-page hidden={page !== 'transfer'} className="workspace"><CollaborationPage module="transfer" active={page === 'transfer'} edit onPrepareHttp={setHttpInitial} /></WorkspacePane>
        <WorkspacePane idleDeps={[plugins.registry]} tabOpen={tabOpen('file-shares')} id="panel-file-shares" data-motion-page hidden={page !== 'file-shares'} className="workspace"><FileShares active={page === 'file-shares'} /></WorkspacePane>
        <WorkspacePane idleDeps={[plugins.registry]} id="panel-nginx" data-motion-page hidden={page !== 'nginx'} className="workspace nginx-workspace"><NginxCenter active={page === 'nginx'} /></WorkspacePane>
        <WorkspacePane idleDeps={[plugins.registry, serviceSeed]} id="panel-jar" data-motion-page hidden={page !== 'jar'} className="workspace"><JarCenter active={page === 'jar'} seed={serviceSeed} consumeSeed={() => setServiceSeed(undefined)} /></WorkspacePane>
        <WorkspacePane idleDeps={[plugins.registry, hostDraft]} id="panel-lan-hosts" data-motion-page hidden={page !== 'lan-hosts'} className="workspace"><LanHosts onNotice={notice} initialDraft={hostDraft} consumeDraft={() => setHostDraft(undefined)} active={page === 'lan-hosts'} onOpenMonitor={id => { setMonitorFocus({ id }); navigate('monitor'); }} /></WorkspacePane>
        <WorkspacePane idleDeps={[plugins.registry, monitorFocus]} id="panel-monitor" data-motion-page hidden={page !== 'monitor'} className="workspace"><MonitorCenter active={page === 'monitor'} focus={monitorFocus} /></WorkspacePane>
        <WorkspacePane idleDeps={[plugins.registry, workspaceSeed]} id="panel-net-diag" data-motion-page hidden={page !== 'net-diag'} className="workspace"><NetDiagWorkspace active={page === 'net-diag'} seed={workspaceSeed?.page === 'net-diag' ? workspaceSeed : undefined} /></WorkspacePane>
        <WorkspacePane idleDeps={[plugins.registry, overviewMode]} data-motion-page hidden={!currentOverview} className="workspace overview-workspace"><Overview unavailableFavorites={favorites.length - visibleFavorites.length} onClearRecent={() => setRecent([])} onDetect={openDetection} key={overviewMode} mode={overviewMode} homeVisit={homeVisit} onBrowse={() => navigate('home', false, 'library')} onChoose={(id, fresh, trigger, options) => {
          const openedId = openTool(id, fresh, undefined, options);
          if (openedId && trigger) libraryOrigins.current.set(openedId, trigger);
        }} favorites={visibleFavorites} onFavorite={toggleFavorite} recent={visibleRecent} tasks={visibleTasks} onResume={focusTask} sharedModules={sharedModules} pinnedShared={pinnedShared} onOpenWorkspace={navigate} onOpenSearch={() => setSearchOpen(true)} library={preferences.library} onLibrary={library => setPreferences(current => ({ ...current, library }))} /></WorkspacePane>
        <WorkspacePane idleDeps={[trial, preferences, plugins.registry]} data-motion-page hidden={page !== 'settings'} className="workspace"><Settings performanceVisit={performanceVisit} trial={trial} setTrial={setTrial} preferences={preferences} onChange={setPreferences} favorites={favorites} onFavorites={setFavorites} onNotice={notice} onOpenGuide={(opts) => setGuideConfig(opts ?? { tab: 'shared' })} /></WorkspacePane>
{visibleTasks.map(task => { const CustomWorkbench = toolClient(task.toolId)?.Workbench; const tool = toolIndex.get(task.toolId)!, Icon = toolIcons[task.toolId]; const opener = libraryOrigins.current.get(task.id);
          const headingActions = <>{opener?.isConnected && <button className="secondary-button" onClick={() => {
            if (overviewMode === 'home') navigate('home', false, opener.closest('.home-launch') ? 'launch' : 'library');
            else setPage(overviewMode);
            requestAnimationFrame(() => requestAnimationFrame(() => {
              const target = opener.isConnected && !opener.closest('[inert], [hidden]')
                ? opener : document.querySelector<HTMLElement>('.overview-workspace input:not([disabled])');
              target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: 'nearest' });
            }));
          }}>返回工具列表</button>}<button className="secondary-button" title="新建同类独立任务" onClick={() => openTool(task.toolId, true)}><CopyPlus size={14} /><span>新任务</span></button><button className={`icon-button ${favorites.includes(task.toolId) ? 'is-favorite' : ''}`} title="收藏工具" aria-label={`${favorites.includes(task.toolId) ? '取消收藏' : '收藏'}${tool.name}`} aria-pressed={favorites.includes(task.toolId)} onClick={() => toggleFavorite(task.toolId)}><Star size={17} fill={favorites.includes(task.toolId) ? 'currentColor' : 'none'} />{narrow && (favorites.includes(task.toolId) ? '取消收藏' : '收藏工具')}</button></>; return <WorkspacePane idleDeps={[task, preferences, plugins.registry]} data-motion-page key={task.id} id={`task-${task.id}`} role="tabpanel" aria-labelledby={`tab-${task.id}`} hidden={page !== 'task' || task.id !== activeId} className={`workspace task-pane ${isColorTool(task.toolId) ? 'color-workspace-shell' : 'text-workspace-shell'}`}><div className="page-heading workspace-banner"><span className={`tool-icon page-icon category-${categoryMeta[tool.category].key}`}><Icon size={20} /></span><div className="page-title"><h1>{tool.name}</h1>{(task.fileName || task.originFile) && <p className="task-document-name" title={task.fileName || task.originFile}>{task.fileName || task.originFile}</p>}</div>{narrow ? <ActionPopover className="task-heading-menu" label="任务操作" triggerClassName="secondary-button" trigger="操作">{headingActions}</ActionPopover> : headingActions}</div><TaskTrail task={task} tasks={visibleTasks} onFocus={focusTask} onBranch={parent => openTool(task.toolId, true, parent.output, task.options, transferOrigin(parent))} />{byAnalysis.get(task.toolId)?.ext === 'file' ? <FileWorkbench id={task.toolId} initialDraft={fileDrafts.current.get(task.id)} onDraft={draft => { fileDrafts.current.set(task.id, draft); }} /> : isColorTool(task.toolId) ? <ColorWorkbench mode={task.toolId} primary={sharedColor} onPrimary={setSharedColor} favorites={colorFavorites} onFavorites={setColorFavorites} /> : task.toolId === 'screen-capture' ? <CaptureWorkbench initialImage={imageInputs.current.get(task.id)} scroll={task.options.mode==='scroll'} onNotice={notice} sendImage={sendImage} /> : CustomWorkbench ? <CustomWorkbench initialImage={imageInputs.current.get(task.id)} task={task} onEdit={values => edit(task.id, values)} onRun={() => run(task.id)} onCancel={() => cancel(task.id)} onNotice={notice} /> : task.toolId === 'css-motion-shadow' ? <MotionShadowWorkbench task={task} onEdit={values => edit(task.id, values)} onNotice={notice} /> : ['qr-code', 'css-flex'].includes(task.toolId) ? <VisualWorkbench task={task} onEdit={values => edit(task.id, values)} onNotice={notice} /> : <ToolWorkspace onDebug={config => { setHttpInitial({ config, name: '从代码生成器导入' }); navigate('http'); }} task={task} preferences={preferences} onEdit={values => edit(task.id, values)} onRun={() => run(task.id)} onCancel={() => cancel(task.id)} onNotice={notice} onSend={(toolId, text, options) => openTool(toolId, true, text, options, transferOrigin(task))} />}</WorkspacePane>; })}
      </div>
      <footer className="app-statusbar">
        {layout.status.length>0 && <ActionPopover className="extension-status" label="更多状态" above trigger="状态">
          {layout.status.map(ext=><button key={ext.key} data-layout-status={ext.key} type="button" disabled={!openTabs.length} onClick={() => {
            const id = ext.layout.variant === 'running' ? runningTasks[0]?.id : page === "task" ? activeId : currentSharedId;
            const tab = openTabs.find(item => item.id === id) ?? openTabs[0];
            if (tab) {
              tab.select();
              requestAnimationFrame(() => document.getElementById('tab-' + tab.id)?.focus());
            }
          }}>
            {ext.name} · {ext.layout.variant === 'running' ? runningTasks.length + ' 个运行任务' : openTabs.length + ' 个标签（' + taskTabs.length + ' 个工具任务、' + (openTabs.length - taskTabs.length) + ' 个共享栏目）'} · 转到标签
          </button>)}
        </ActionPopover>}{runningTasks.length > 0 && <ActionPopover className="running-tasks" label="运行中的任务" above trigger={`运行中 · ${runningTasks.length}`}>{runningTasks.map(task => <button key={task.id} onClick={() => focusTask(task.id)}>{tools.find(tool => tool.id === task.toolId)?.name}</button>)}</ActionPopover>}
        <span className="status-context">
          <ShieldCheck size={13} />
          <span className="status-description">{page === 'task' && currentTool && !isColorTool(currentTool.id) ? '文本任务仅保留在内存，主动保存除外' : plugins.desktop.find(entry=>entry.group==='workspaces' && entry.id===page)?.statusText ?? '本地开发工作台'}</span>
          {preferences.displayMode === 'performance' && <button type="button" className="status-perf-badge" title="打开性能设置" onClick={() => {
            setPerformanceVisit(visit => visit + 1);
            navigate('settings');
          }}>性能模式</button>}
        </span>
        <span className="status-meta"><span className="status-shortcuts">{runShortcut} 运行 · {searchShortcut} 搜索</span><span>{openTabs.length} 个已打开标签 · DevKit {appVersion}</span></span></footer>
    </main>
    {sharedOrderSource && <SharedWorkspaceOrder key={catalog.workspaceModules.map(m => m.id).join('|')} modules={sharedModules} defaultModules={catalog.workspaceModules} pinned={pinnedShared} onClose={() => {
      setSharedOrderSource(null);
      sharedOrderSource.focus({ preventScroll: true });
    }} onSave={(order, pinned) => {
      setPreferences(current => {
        let index = 0;
        const sharedModuleOrder = current.sharedModuleOrder.map(id => !hasWorkspace(id) ? id : order[index++]);
        const hiddenPinned = current.pinnedSharedModules.filter(id => !hasWorkspace(id));
        return { ...current, sharedModuleOrder, pinnedSharedModules: [...new Set([...pinned, ...hiddenPinned])].slice(0, 10) };
      });
      notice('共享栏目顺序与置顶已保存', 'success');
    }} />}
    <input ref={workspaceFile} type="file" hidden aria-label="恢复工作区文件" accept=".json" onChange={event => { void restoreWorkspace(event.target.files?.[0]); event.target.value = ''; }} />
    {guideConfig && (
      <Suspense fallback={null}>
        <UserGuideModal
          close={() => setGuideConfig(null)}
          initialTab={guideConfig.tab ?? 'shared'}
          initialGroup={guideConfig.group ?? 'all'}
          initialModuleId={guideConfig.moduleId}
          currentModuleId={currentSharedId}
          onOpenWorkspace={(id) => navigate(id)}
          onOpenTool={(id) => openTool(id)}
        />
      </Suspense>
    )}
    <CommandPalette tasks={freshSearch ? [] : visibleTasks} onResume={focusTask} open={!!searchOpen} resumeQuery={searchOpen === 'resume'} onClose={() => { setSearchOpen(false); setFreshSearch(false); }} onChoose={(id, fresh, options) => openTool(id, freshSearch || fresh, undefined, options)} favorites={visibleFavorites} recent={visibleRecent} pages={freshSearch ? [] : sharedModules.map(item => item.id)} />
    <dialog className="save-dialog motion-native" ref={saveDialog} aria-labelledby="save-title" onCancel={event => { if (savingWorkspace) event.preventDefault(); else setSaveOpen(false); }}>
      <div className="dialog-heading"><h2 id="save-title">保存当前工作区</h2><button className="icon-button" aria-label="关闭保存窗口" disabled={savingWorkspace} onClick={() => setSaveOpen(false)}><X size={17} /></button></div>
      <p>将保存为 devkit-workspace.json，包含文本任务的输入、参数和结果。文件未加密，请妥善保管。</p>
      <div className="snapshot-summary"><strong>{snapshotCount}</strong> 个文本任务将被保存，排除 {tasks.length - snapshotCount} 个</div>
      {snapshotCount > 0 && <details><summary>查看保存范围</summary>
        <ul>{snapshotList.map(task => <li key={task.id}>{toolIndex.get(task.toolId)?.name || "暂不可用的工具"} · 输入 {task.input.length.toLocaleString()} 字符</li>)}</ul>
      </details>}
      {!snapshotCount && <p role="status">{sensitiveTasks.length ? '敏感任务默认排除，当前没有其他可保存的文本任务。' : '当前没有可保存的文本任务。'}</p>}
      {!!sensitiveTasks.length && <><label className="sensitive-toggle"><input className="form-check" type="checkbox" checked={includeSensitive} disabled={savingWorkspace} aria-describedby="sensitive-task-summary" onChange={event => setIncludeSensitive(event.target.checked)} />包含敏感任务</label>
        <p className="preview-note" id="sensitive-task-summary">{sensitiveTasks.map(item => item.name + ' × ' + item.count).join('、')}。输入或参数可能包含口令、令牌或生成密钥。</p></>}
      <p className="preview-note">文件分析、图片和颜色工具的结果请在各工具内单独导出。恢复文本任务后，请重新运行核对结果。</p>
      {saveError && <p className="task-error" role="alert">{saveError}</p>}
      <MotionButton className="run-button" busy={savingWorkspace} disabled={!snapshotCount || savingWorkspace} onClick={() => void saveWorkspace()}><Save size={15} />{savingWorkspace ? '正在保存…' : '选择位置并保存'}</MotionButton>
    </dialog>
    <ToastStack items={notices} dismiss={id => setNotices(old => old.filter(item => item.id !== id))} />
  </div>;
}
