import { overviewFileDraft } from './overview-input';
import { FileInput, Library, Pin } from 'lucide-react';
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
import { RunningTasks, StatusMenu } from './TaskStatusMenus';
import { ToastStack, type Notice, type NoticeKind } from './ToastStack';
import { SharingProvider, SharingButton, useSharingStartupError } from './Sharing';
import { MotionPresence, MotionButton } from './Motion';
import { Suspense, lazy, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Search, Star, Package, ShieldCheck, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Code2, LayoutGrid, Settings2, Plus, X, Save, FolderOpen, CopyPlus, LoaderCircle, BookOpen } from 'lucide-react';
import { tools } from './tools';
import type { Options, ToolId } from './tools';
import { isColorTool } from './colors';
import { savedColors } from './color-favorites';
import type { FileAnalysisDraft } from './analysis/FileWorkbench';
// File, table and extension tasks can open before the text workspace.
import './tool-layout.css';
import {byAnalysis} from './analysis/catalog';
import { syncDesktopEntries } from './desktop-entries';
import { pluginAssetUrl, openPluginManager, registerDesktopCatalog, useOfficialPlugins, type PluginIntent, type PluginView } from './official-plugins';
import { documentTools } from './documents/document-context';
import { reportTools } from './analysis/report-context';
import { usePausedTasks } from './paused-tasks';
import { PausedTaskView } from './PausedTaskView';
import { clientHeading, siblingTool, siblingWorkspaces, toolClient } from './tool-clients';
import Overview, { isOverviewMode, overviewPages, recentPage, type OverviewMode, type OverviewScreen } from './Overview';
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
import ResumeChoice from './ResumeChoice';
import CommandPalette from './CommandPalette';
import { openWorkspaceLink, parseWorkspaceLink } from './workspace-links';
import CategoryNavigation from './CategoryNavigation';
import { toolIcons, categoryMeta } from './ui';
import { isOpsDesktop } from './ops-api';
import { ProjectReturn } from './related-workspaces';
import TaskTrail from './TaskTrail';
import { transferOrigin, sameTaskProvider, createTask, defaultPreferences, editTask, patchTask, yamlDraftModes, hasUnsavedTask, importWorkspace, normalizeFavorites, validatePreferences, workspaceExclusion, workspaceSensitivity, snapshotTasks, workspaceFileByteLimit, workspaceSnapshot } from './workbench';
import { rememberTaskEditor, resumeTaskEditor } from './task-editor-focus';
import { readPreference, resumeAppearance, suspendAppearance, useAppearanceFailure, watchAppearance } from './appearance-guard';
import { disableLayout, LayoutRecovery } from './AppearanceExtensions';
import type { Preferences, Task } from './workbench';
import { saveText } from './files';
import { version as appVersion } from '../package.json';
import { CloseChoice } from './DesktopClose';
import { ConfirmationProvider, useConfirmation, useBeforeUnload, useUnsavedTabLabels } from './Confirmation';
import { DisplayModeProvider } from './DisplayMode';
import { modShortcut } from './platform-keys';

registerDesktopCatalog(syncDesktopEntries);
// WorkspacePane already owns the loading state. Defer editors and file viewers
// until a task actually uses one, including when restoring saved sessions.
const ToolWorkspace = lazy(() => import('./ToolWorkspace'));
const FileWorkbench = lazy(() => import('./analysis/FileWorkbench'));
const MotionShadowWorkbench = lazy(() => import('./MotionShadowWorkbench'));
const UserGuideModal = lazy(() => import('./UserGuideModal'));
const OfficialPluginManager = lazy(() => import('./OfficialPluginManager'));
const CaptureWorkbench = lazy(() => import('./CaptureWorkbench'));
const VisualWorkbench = lazy(() => import('./VisualWorkbench'));
const ColorWorkbench = lazy(() => import('./ColorWorkbench'));
const Settings = lazy(() => import('./Settings'));

type Page = OverviewMode | 'settings' | 'plugins' | 'task' | WorkspaceModuleId;
type Job = { client?:ReturnType<typeof toolClient>; abort?:AbortController; worker?: Worker; pluginUrl?: string; timeout: ReturnType<typeof setTimeout> };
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
  return <DisplayModeProvider mode={preferences.displayMode}><ConfirmationProvider CloseChoice={CloseChoice}><SharingProvider><Workbench preferences={preferences} setPreferences={setPreferences} /></SharingProvider></ConfirmationProvider></DisplayModeProvider>;
}
function Workbench({ preferences, setPreferences }: { preferences: Preferences; setPreferences: React.Dispatch<React.SetStateAction<Preferences>> }) {
  const ask = useConfirmation();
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
  const captureGuards = useRef(new Map<string, () => Promise<boolean>>());
  const reportCapture = useCallback((id: string, name: string, dirty: boolean) => {
    setTasks(current => current.map(task => task.id !== id || task.fileName === name && task.saved === !dirty
      ? task : { ...task, fileName: name, saved: !dirty }));
  }, []);
  const imageInputs = useRef(new Map<string, File>());
  const fileDrafts = useRef(new Map<string, FileAnalysisDraft>());
  const [performanceVisit, setPerformanceVisit] = useState(0);
  const [homeScreen, setHomeScreen] = useState<OverviewScreen>('launch');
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
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [compactWindow, setCompactWindow] = useState(() => window.matchMedia('(max-width: 1023px)').matches);
  const [canPin, setCanPin] = useState(() => window.matchMedia('(min-width: 800px)').matches);
  const narrow = compactWindow && !(canPin && pinned);
  // A task can keep its editor maximized while another tab uses the regular layout.
  const [maximized, setMaximized] = useState<ReadonlySet<string>>(() => new Set());
  const reportMaximized = useCallback((id: string, enabled: boolean) => {
    setMaximized(previous => {
      if (previous.has(id) === enabled) return previous;
      const next = new Set(previous);
      if (enabled) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const reading = requestedPage === 'task' && !!activeId && maximized.has(activeId);
  const rightRail = layout.frame === 'right' && (narrow || !['floating', 'top'].includes(layout.navigation ?? ''));
  const collapsed = narrow ? !drawerOpen : railCollapsed || reading;
  const RailIcon = rightRail ? (collapsed ? PanelRightOpen : PanelRightClose) : (collapsed ? PanelLeftOpen : PanelLeftClose);
  function setCollapsed(value: boolean) {
    if (narrow) setDrawerOpen(!value);
    else setRailCollapsed(value);
  }
  const [searchOpen, setSearchOpen] = useState<boolean | 'resume'>(false), [saveOpen, setSaveOpen] = useState(false), [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [workspaceError, setWorkspaceError] = useState('');
  const saveWorkspaceButton = useRef<HTMLButtonElement>(null);
  const [savingWorkspace, setSavingWorkspace] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [guideConfig, setGuideConfig] = useState<GuideLaunchOptions | null>(null);
  const [sharedOrderSource, setSharedOrderSource] = useState<{ trigger: HTMLButtonElement; resume: (id?: string) => void } | null>(null);
  function editDirectory(trigger: HTMLButtonElement, resume: (id?: string) => void) {
    setSharedOrderSource({ trigger, resume });
  }
  const [notices, setNotices] = useState<Notice[]>([]);
  const noticeId = useRef(0);
  const [freshSearch, setFreshSearch] = useState(false);
  const [hint, setHint] = useState<{label:string; left:number; top:number}>();
  function showSidebarHint(target: EventTarget | null) {
    const anchor = target instanceof Element && target.closest<HTMLButtonElement>('button[title]');
    if (!collapsed || narrow || !anchor || anchor.closest('.category-panel')) { setHint(undefined); return; }
    const rect = anchor.getBoundingClientRect();
    setHint({label:anchor.title,left:rightRail ? rect.left - 10 : rect.right + 10, top:rect.top + rect.height / 2});
  }
  function chooseTask(fresh: boolean) {
    setFreshSearch(fresh); setSearchOpen(true);
  }
  const [sharedColor, setSharedColor] = useState('#147D64');
  const [colorFavorites, setColorFavorites] = useState(savedColors);
  const jobs = useRef(new Map<string, Job>()), execute = useRef<(() => void) | null>(null);
  const workspaceFile = useRef<HTMLInputElement>(null), saveDialog = useRef<HTMLDialogElement>(null);
  const activity = useRef(new Map<string, number>());
  const tasksRef = useRef(tasks); tasksRef.current = tasks;
  useEffect(()=>{
    setTasks(current=>current.map(task=>{
      const toolId=taskRoute(task.toolId,task.provider);
      return toolId===task.toolId ? task : {...task,toolId};
    }));
  },[plugins.registry]);
  const availableTask = (task:Task) => hasTool(task.toolId) && sameTaskProvider(task);
  const availableTasks = useMemo(() => tasks.filter(availableTask), [tasks, hasTool, plugins.registry]);
  const visibleFavorites = useMemo(() => favorites.filter(hasTool), [favorites, hasTool]);
  const missingFavorites = useMemo(() => plugins.plugins.flatMap(plugin => {
    if (plugin.status === 'enabled' || !plugin.publisher || !plugin.logicalId) return [];
    const prefix = plugin.publisher + '/' + plugin.logicalId + '/tools/';
    const count = favoriteKeys.filter(key => key.startsWith(prefix) && !hasTool(entryRoute(key))).length;
    return count ? [{ id: plugin.id, name: plugin.name, count, installed: plugin.status === 'disabled' }] : [];
  }), [plugins.plugins, favoriteKeys, hasTool]);
  const visibleRecent = useMemo(() => recent.map(entryRoute).filter(hasTool), [recent, hasTool]);
  const pinnedShared = useMemo(() => preferences.pinnedSharedModules.filter(hasWorkspace), [preferences.pinnedSharedModules, hasWorkspace]);
  const toolIndex = useMemo(() => new Map(tools.map(tool => [tool.id, tool])), [tools, plugins.registry]);
  const drafts = usePausedTasks(tasks, availableTasks, toolIndex, plugins.registry.tools, plugins.plugins, fileDrafts.current);
  const visibleTasks = availableTasks.filter(task => !drafts.paused.has(task.id));
  const activeDraft = activeId ? drafts.paused.get(activeId) : undefined;
  const activeTask = visibleTasks.find(task => task.id === activeId);
  const currentTool = activeTask && toolIndex.get(activeTask.toolId);
  const sharedModules = useMemo(() => {
    const index = new Map(workspaceModules.map(item => [item.id, item]));
    return normalizeSharedModuleOrder(preferences.sharedModuleOrder).filter(hasWorkspace).map(id => index.get(id)!);
  }, [preferences.sharedModuleOrder, hasWorkspace, plugins.registry]);
  const workspaceRoutes = { registry: plugins.registry, modules: isOpsDesktop() ? sharedModules : [], navigate };
  const liveWorkspaceRoutes = useRef(workspaceRoutes);
  useLayoutEffect(() => { liveWorkspaceRoutes.current = workspaceRoutes; });
  const unavailable = (id: Page) => id === 'task' ? !activeTask && !activeDraft : !isOverviewMode(id) && id !== 'settings' && id !== 'plugins' && !hasWorkspace(id);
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
  const snapshotList = useMemo(() => saveOpen ? snapshotTasks(tasks, selection) : [], [saveOpen, tasks, selection]);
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
    setTasks(current => current.map(task => task.id === id ? patchTask(task, values) : task));
  }
  function edit(id: string, values: Partial<Task>) {
    // An asynchronous paste/import may finish after a keyboard-triggered run starts.
    stop(id);
    if (tasksRef.current.some(task => task.id === id)) activity.current.set(id, Date.now());
    setTasks(current => current.map(task => task.id === id ? editTask(task, values) : task));
  }
  function focusTask(id: string, opened?: Task) {
    const task = opened ?? tasksRef.current.find(task => task.id === id);
    if (task && availableTask(task)) {
      activity.current.set(id, Date.now());
      const address = toolAddress(task.toolId);
      setRecent(current => current[0] === address ? current : [...new Set([address, ...current])].slice(0, tools.length));
    }
    drafts.resume(id);
    setActiveId(id);
    navigate('task');
  }
  const [chooseDraft,setChooseDraft]=useState<{toolId:ToolId;options?:Options}>();
  const pendingResume = useRef<string | null>(null);
  function resumeFromOverview(id: string) {
    pendingResume.current = id;
    focusTask(id);
  }
  useLayoutEffect(() => {
    const id = pendingResume.current;
    if (!id) return;
    pendingResume.current = null;
    if (page === 'task' && activeId === id) resumeTaskEditor(id);
  }, [page, activeId]);
  function openTool(toolId: ToolId, fresh = false, input?: string, options?: Options, origin?: Pick<Task, 'fileName' | 'encoding' | 'source' | 'originFile' | 'sensitiveOrigin'>) {
    if (!hasTool(toolId)) return;
    const matches = fresh || input !== undefined ? [] : tasksRef.current.filter(task =>
      availableTask(task) && task.toolId === toolId && (!options || Object.entries(options).every(([key, value]) => task.options[key] === value)));
    const existing = matches.length === 1 ? matches[0] : undefined;
    if (matches.length > 1) {
      setChooseDraft({toolId, options});
      return;
    }
    let openedId = existing?.id;
    if (existing) focusTask(existing.id);
    else {
      const task = { ...createTask(toolId, preferences.indent, input), ...origin };
      if (toolId === 'yaml' && input !== undefined) task.options.mode = 'json-yaml';
      if (options) task.options = { ...task.options, ...options };
      if (isColorTool(toolId) && input !== undefined) setSharedColor(input.trim());
      openedId = task.id;
      setTasks(current => [...current, task]); focusTask(task.id, task);
    }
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
      const opener = document.activeElement;
      const openedId = openTool(match.id, true, match.input, match.options, match.input !== undefined ? file : undefined);
      if (openedId && opener instanceof HTMLButtonElement && opener.closest('.smart-open')) libraryOrigins.current.set(openedId,opener);
      if (openedId && archives) fileDrafts.current.set(openedId, overviewFileDraft(archives));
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
        else patch(id, { status: 'success', details: !url ? event.data.details : undefined, matchCount: event.data.matchCount, output: toolClient(task.toolId)?.mergeOutput?.(task.elapsed === null ? '' : task.output, String(event.data.output)) ?? String(event.data.output ?? ''), error: '', elapsed: Math.round(performance.now() - started) });
      };
      worker.onerror = () => fail('执行模块加载失败，请检查插件状态后重试。');
      worker.onmessageerror = () => fail('无法读取处理结果，请重试。');
      worker.postMessage({ id: url ? localEntry(task.toolId) : task.toolId, input: task.input, options: task.options });
    } catch (error) { fail(`无法启动处理任务：${String(error)}`); }
  }
  execute.current = page === 'task' && activeTask && activeId && !searchOpen && !saveOpen ? () => run(activeId) : null;
  function closeTask(id: string) {
    const latest = tasksRef.current;
    const index = latest.findIndex(task => task.id === id), task = latest[index];
    if (!task) return;
    activity.current.delete(id);
    libraryOrigins.current.delete(id);
    const fileDraft = fileDrafts.current.get(id);
    imageInputs.current.delete(id);
    fileDrafts.current.delete(id);
    stop(id); setTasks(current => current.filter(item => item.id !== id));
    if (activeId === id) {
      const next = latest[index + 1] ?? latest[index - 1];
      setActiveId(next?.id ?? null);
    }
    notice(`已关闭 ${drafts.paused.get(task.id)?.name || toolIndex.get(task.toolId)?.name || task.toolId}${isColorTool(task.toolId) ? '，图片与颜色面板临时状态已释放' : ''}`, 'success', isColorTool(task.toolId) || task.toolId === 'screen-capture' ? undefined : () => {
      if (tasksRef.current.some(item => item.id === id)) { focusTask(id); return; }
      if (fileDraft) fileDrafts.current.set(id, fileDraft);
      setTasks(current => [...current.slice(0, index), { ...task, status: task.status === 'running' ? 'cancelled' : task.status }, ...current.slice(index)]); focusTask(id, task);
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
    setDrawerOpen(false);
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
    const opener = document.activeElement;
    function reportError(message: string) {
      if (document.activeElement !== opener) notice(message, 'error');
      else setWorkspaceError(message);
    }
    try {
      if (/\.(?:zip|dkcfg)$/i.test(file.name)) throw new Error('工作区需要 JSON 文件。配置备份请在「配置文件」中选择备份文件。');
      if (file.size > workspaceFileByteLimit) throw new Error('工作区文件超过大小限制。');
      const content=await file.text();
      if (/^\s*\{/.test(content) && content.includes('devkit-preferences') && JSON.parse(content)?.format==='devkit-preferences')
        throw new Error('这是设置文件。请到偏好设置的「数据与偏好」中导入，现有任务未改变。');
      const restored = importWorkspace(content);
      if (!restored.tasks.length) { reportError('工作区没有可恢复的文本任务。'); return; }
      const waiting = restored.tasks.filter(task => !availableTask(task)).length;
      const review = restored.tasks.filter(task => task.toolId === 'json-csv' && task.options.columnsReview === 'required').length;
      if((waiting || review) && !await ask({
        title:'核对后追加工作区任务',context:file.name,
        detail:<><p>当前任务全部保留。将追加 {restored.tasks.length} 个任务，导入的结果需要重新处理。</p>
          {!!waiting && <p>{waiting} 个任务的原插件不可用，暂时只读。</p>}
          {!!review && <p>{review} 个 CSV 任务缺少列选择，需重新选列才能运行或导出。</p>}</>,
        primary:true,confirm:'追加任务',cancel:'取消',
      })) return;
      setTasks(current => [...current, ...restored.tasks.map(task => ({ ...task, saved: true }))]);
      const preferred = restored.tasks[restored.active];
      const target = availableTask(preferred) ? preferred : restored.tasks.find(availableTask);
      setRecent(current => [...new Set([...restored.tasks.map(task => toolAddress(task.toolId)), ...current])]);
      if (target) focusTask(target.id, target);
      else navigate('home');
      notice(['已恢复 ' + restored.tasks.length + ' 个任务。',
        waiting ? '其中 ' + waiting + ' 个任务需启用原插件。' : '',
        review ? review + ' 个转换任务需要重新选列。' : '',
        '导入结果待更新，请核对后重新处理。'].join(''), 'success');
    } catch (error) { reportError(`恢复失败：${error instanceof Error ? error.message : String(error)}`); }
  }
  const canSave = tasks.length > 0;
  function openSaveDialog() {
    setSelection(new Set(snapshotTasks(tasksRef.current, false).map(task => task.id)));
    setSaveError('');
    setSaveOpen(true);
  }
  async function saveWorkspace() {
    if (savingWorkspace) return;
    setSavingWorkspace(true);
    setSaveError('');
    try {
      const current = tasksRef.current;
      const saved = new Set(snapshotTasks(current, selection));
      if (!saved.size || saved.size !== snapshotCount || snapshotList.some(task => !saved.has(task))) {
        setSaveError('任务内容已变化，请重新核对选择。');
        return;
      }
      const snapshot = workspaceSnapshot(current, activeId, selection);
      const result = await saveText(snapshot, 'devkit-workspace.json', notice);
      if (result === '已取消保存') return;
      if (window.devkitDesktop) setTasks(latest => latest.map(task => saved.has(task) ? { ...task, saved: true } : task));
      setSaveOpen(false);
    } catch (error) { setSaveError(`保存失败：${error instanceof Error ? error.message : String(error)}`); }
    finally { setSavingWorkspace(false); }
  }
  const {trial,setTrial} = useThemeTrial(page==='settings');
  const failedAppearance = useAppearanceFailure();
  const mode = useThemeMode(preferences.theme,failedAppearance ? '' : trial);
  const stored=themePair(preferences);
  const themeSelection = selectTheme(stored,trial);
  useEffect(()=>{
    const pair=preferences.themePair;
    if(!pair || !plugins.ready || (stored.light===pair.light && stored.dark===pair.dark))return;
    setPreferences(value=>({...value,themePair:themePair(value)}));
  },[plugins.ready,stored.light,stored.dark,preferences.themePair,setPreferences]);
  const activeStyle = failedAppearance ? 'default' : normalizeThemeStyle(themeSelection[mode]);
  useEffect(()=>{if(trial && (failedAppearance || !themeStyle(trial.key)))setTrial('')},[trial,failedAppearance,plugins.extensions,setTrial]);
  const activeAppearance = [
    ...plugins.extensions.filter(e=>'tokensVersion' in e && e.id===activeStyle).map(e=>e.name),
    ...Object.keys(layout.current).flatMap(slot=>layout.active(slot).map(e=>e.name)),
  ];
  const appearanceNames = JSON.stringify(activeAppearance);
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
  useLayoutEffect(() => {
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
      if (event.target instanceof Element && event.target.closest('[data-local-run]')) return;
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.isComposing && event.keyCode !== 229 && execute.current) {
        event.preventDefault();
        if (!document.querySelector('.task-pane:not([hidden]) [data-block-run="true"]')) execute.current();
      }
    };
    const currentJobs = jobs.current;
    window.addEventListener('keydown', handler, true);
    return () => { window.removeEventListener('keydown', handler, true); currentJobs.forEach(job => { job.abort?.abort(); job.worker?.terminate(); clearTimeout(job.timeout); }); currentJobs.clear(); };
  }, []);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 1023px)');
    const pinRoom = window.matchMedia('(min-width: 800px)');
    const update = () => {
      setCompactWindow(media.matches);
      setCanPin(pinRoom.matches);
      setDrawerOpen(false);
    };
    media.addEventListener('change', update);
    pinRoom.addEventListener('change', update);
    return () => {
      media.removeEventListener('change', update);
      pinRoom.removeEventListener('change', update);
    };
  }, []);
  useEffect(() => {
    if (!narrow || collapsed) return;
    const previous = document.querySelector<HTMLElement>('.breadcrumb .icon-button') ?? document.activeElement;
    const sidebar = document.querySelector<HTMLElement>('.sidebar');
    const controls = () => [...(sidebar?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled)') ?? [])].filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0);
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
  useLayoutEffect(() => {
    // A native save picker blurs its disabled opener. A canceled or failed
    // save leaves the dialog open. Respect any focus moved within it.
    const dialog = saveDialog.current;
    if (!savingWorkspace && dialog?.open && saveOpen && (!dialog.contains(document.activeElement) || document.activeElement === dialog)) {
      saveWorkspaceButton.current?.focus();
    }
  }, [savingWorkspace, saveOpen]);
  useEffect(() => { if (saveOpen) saveDialog.current?.showModal(); else saveDialog.current?.close(); }, [saveOpen]);
  const toolCounts = new Map<ToolId, number>();
  const taskTabs: WorkspaceTab[] = tasks.map(task => {
    const paused = drafts.paused.get(task.id);
    if (paused) {
      return {
        id: task.id, name: task.fileName || paused.name, panel: 'task-' + task.id, icon: <Package size={14}/>,
        indicator: <small className="paused-tab-state">{paused.label}</small>, status: paused.ready ? 'ready' : 'paused',
        unsaved: hasUnsavedTask(task), select: () => focusTask(task.id), close: () => closeTask(task.id),
        closeLabel: '关闭' + paused.name + '草稿',
      };
    }
    const tool = toolIndex.get(task.toolId)!, Icon = toolIcons[task.toolId];
    const sequence = (toolCounts.get(task.toolId) ?? 0) + 1;
    toolCounts.set(task.toolId, sequence);
    const live = ['screen-capture', 'qr-code', 'css-flex', 'css-motion-shadow'].includes(task.toolId);
    const dot = task.status === 'error' ? 'error' : task.status === 'success' ? 'success' : !live && ['stale', 'idle'].includes(task.status) && task.input ? 'stale' : '';
    return { id: task.id, name: task.fileName || tool.name + (sequence > 1 ? ' ' + sequence : ''), panel: 'task-' + task.id,
      icon: task.status === 'running' ? <LoaderCircle size={14} className="spin" /> : <Icon size={14} />,
      indicator: dot && <i className={'tab-state-' + dot} title={{ error: '处理失败', success: '已完成', stale: '未更新的输入' }[dot]} />,
      beforeClose: task.toolId === 'screen-capture' ? () => captureGuards.current.get(task.id)?.() ?? Promise.resolve(!imageInputs.current.has(task.id)) : undefined,
      unsaved: hasUnsavedTask(task), status: task.status, select: () => focusTask(task.id), close: () => closeTask(task.id), closeLabel: `关闭${tool.name}任务 ${sequence}` };
  });
  useUnsavedTabLabels(taskTabs);
  const openTabs = [...taskTabs, ...sharedTabs.entries.filter(entry => hasWorkspace(entry.id)).map(entry => sharedTab(entry, () => {
    const resource = parseWorkspaceLink(entry.hash)?.id;
    if (resource) openWorkspaceLink(entry.id, resource);
    else navigate(entry.id);
  }, () => sharedTabs.close(entry.id)))];
  const searchShortcut = modShortcut('K');
  const runShortcut = modShortcut('↵');
  const showCounter = layout.status.some(item => item.layout.variant === 'opened');
  const selectedTab = page === 'task' ? activeId : currentSharedId;
  function jumpToTab(id: string | null | undefined) {
    const tab = openTabs.find(item => item.id === id) ?? openTabs[0];
    if (!tab) return;
    if (tab.id !== selectedTab) tab.select();
    requestAnimationFrame(() => document.getElementById('tab-' + tab.id)?.focus());
  }
  const inLibrary = page === 'home' && homeScreen === 'library';
  const pageTitle = workspaceModules.find(item => item.id === page)?.name ??
    (page === 'task' ? activeDraft?.name || currentTool?.name : page === 'plugins' ? '官方插件' : page === 'settings' ? '偏好设置'
      : page === 'home' ? inLibrary ? '工具库' : '开发工作台' : currentOverview?.label);
  const openDirectory = () => {
    if (narrow) setDrawerOpen(true);
    requestAnimationFrame(() => {
      const anchor = document.querySelector<HTMLButtonElement>(collapsed && !narrow ? '.shared-nav-trigger' : '.shared-sidebar-trigger');
      anchor?.focus({ preventScroll: true });
      if (anchor?.getAttribute('aria-expanded') !== 'true') anchor?.click();
    });
  };
  return <div data-custom-appearance={activeAppearance.length > 0 || undefined} data-editor-focus={reading || undefined} data-drawer={narrow || undefined} data-navigation={layout.navigation} data-frame={layout.frame} data-overview={layout.overview} data-card={layout.card} className={`app ${collapsed ? narrow ? 'drawer-closed' : 'sidebar-collapsed' : ''}`} data-density={preferences.density} style={{ '--code-size': `${preferences.fontSize}px` } as CSSProperties}>
    {!failedAppearance && <LayoutRecovery />}
    {failedAppearance && <aside className="appearance-recovery" role="alert">
      <strong>已切换到基础界面</strong>
      <span>{failedAppearance.length ? '暂停使用的外观扩展有'+failedAppearance.join('、')+'。' : ''}当前工作内容已保留。</span>
      <button className="secondary-button" onClick={resumeAppearance}>重试</button>
      <button className="secondary-button" onClick={disableAppearance}>停用这组外观</button>
    </aside>}
<MotionPresence kind="drawer" present={!collapsed && narrow}>{!collapsed && narrow && <button className="sidebar-backdrop" tabIndex={-1} aria-label="关闭工具导航" onClick={() => setCollapsed(true)} />}</MotionPresence>
    {collapsed && !narrow && hint && <div role="tooltip" className="sidebar-hint" style={{left:hint.left,top:hint.top,translate:rightRail ? '-100%' : undefined}}>{hint.label}</div>}
    <aside id="workbench-navigation" onPointerOver={e => { if (e.pointerType !== 'touch') showSidebarHint(e.target); }} onPointerLeave={() => setHint(undefined)} onFocus={e => showSidebarHint(e.target)} onBlur={() => setHint(undefined)} onClick={() => setHint(undefined)} inert={narrow && collapsed} className="sidebar" role={narrow && !collapsed ? 'dialog' : undefined} aria-modal={narrow && !collapsed ? true : undefined} aria-label="工具导航与工作台">
        {!narrow && <button className="skip-workbench" type="button" onClick={() => document.getElementById('workbench-main')?.focus()}>跳至主内容</button>}
        <div className="sidebar-identity">
          <button className="brand" onClick={() => navigate('home')} title="工作台总览"><span className="brand-mark"><Code2 size={21} /></span><span className="brand-word"><strong>DevKit</strong></span></button>
          {compactWindow && canPin && !collapsed && <button type="button" className="icon-button" aria-pressed={pinned} title={pinned ? '取消固定导航' : '固定导航'}
            onClick={() => { setRailCollapsed(false); setDrawerOpen(false); setPinned(!pinned); }}><Pin size={16} /></button>}
          {narrow && <button type="button" className="icon-button" aria-label="收起工具导航" onClick={() => setDrawerOpen(false)}><X size={17} /></button>}
        </div>
      {narrow && <button className="sidebar-search" aria-label="打开工具搜索" onClick={() => { setCollapsed(true); setSearchOpen(true); }}><Search size={15} /><span>搜索工具或用途</span><kbd>{searchShortcut}</kbd></button>}
      <div className="sidebar-workspace">
        {[overviewPages[0], { ...overviewPages[0], label: '工具库', Icon: Library, library: true }, ...overviewPages.slice(1)].map(item => {
          const { mode, label, Icon } = item;
          const library = 'library' in item && item.library;
          const active = page === mode && (mode !== 'home' || library === inLibrary);
          const count = library ? catalog.tools.length : mode === 'favorites' ? visibleFavorites.length : mode === recentPage.mode ? visibleRecent.length : null;
          return <button className={`nav-item ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}
            title={label} key={label} onClick={() => navigate(mode, false, library ? 'library' : 'launch')}>
            <Icon size={17} /><span>{label}</span>{count !== null && <small>{count}</small>}
          </button>;
        })}
        <PluginShareNavigation share={pluginShare} />
      </div>
      <CategoryNavigation dismissKey={`${collapsed}-${searchOpen}-${page}`} activeToolId={page === 'task' ? activeTask?.toolId : undefined} tasks={visibleTasks} narrow={narrow} onChoose={openTool} favorites={visibleFavorites} onFavorite={toggleFavorite} page={page} onChooseWorkspace={navigate} sharedModules={sharedModules} pinnedShared={pinnedShared} recentShared={recentShared} sharedNavView={preferences.sharedNavView} onSharedNavViewChange={sharedNavView => setPreferences(current => ({ ...current, sharedNavView }))} onTogglePinShared={togglePinShared} onEditSharedOrder={editDirectory} onBrowse={() => navigate('home', false, 'library')} />
      <div className="sidebar-bottom">
        {window.devkitPlugins && <button className={page === 'plugins' ? 'nav-item active' : 'nav-item'} aria-current={page === 'plugins' ? 'page' : undefined} title="官方插件" onClick={() => openPluginManager()}><Package size={17}/><span>官方插件</span><small>{page === 'plugins' ? { local: '本机', catalog: '在线', offline: '离线', lan: '局域网' }[pluginVisit.view] : plugins.plugins.length || ''}</small></button>}
        <button className={`nav-item ${page === 'settings' ? 'active' : ''}`} title="设置" onClick={() => navigate('settings')}><Settings2 size={17} /><span>偏好设置</span><small>v{appVersion}</small></button><div className="local-badge"><ShieldCheck size={15} /><div><strong>本机运行</strong></div></div></div>
    </aside>
    <main id="workbench-main" tabIndex={-1} inert={narrow && !collapsed}>
      <button type="button" className="skip-workbench skip-navigation" aria-controls="workbench-navigation"
        onClick={() => {
          if (narrow) setDrawerOpen(true);
          else document.querySelector<HTMLButtonElement>('#workbench-navigation .skip-workbench')?.focus();
        }}>{rightRail ? '跳至右侧导航' : '跳至导航'}</button>
      <header className="topbar floating-navbar">
      <div className="breadcrumb">
        <button className="icon-button" aria-label={collapsed ? '展开导航' : '收起导航'} aria-expanded={!collapsed} aria-controls="workbench-navigation" onClick={() => setCollapsed(!collapsed)}>
          <RailIcon size={18} />
        </button>
        <strong title={pageTitle}>{pageTitle}</strong>
      </div>
      {collapsed && !narrow && <SharedWorkspaceNavigation page={page} onChoose={navigate} modules={sharedModules} pinned={pinnedShared} recent={recentShared} view={preferences.sharedNavView} onViewChange={sharedNavView => setPreferences(current => ({ ...current, sharedNavView }))} onTogglePin={togglePinShared} onEditOrder={editDirectory} />}
      <div className="top-actions">
        <button data-search-capsule className="top-search secondary-button" aria-label="打开工具搜索" onClick={event => { event.currentTarget.focus({ preventScroll: true }); setSearchOpen(true); }}><Search size={15} /><span>搜索工具与栏目</span><kbd>{searchShortcut}</kbd></button>
        <ActionPopover className="workspace-menu" label="工作区" error={workspaceError} onDismiss={() => setWorkspaceError('')} triggerClassName="text-button" trigger={<><FolderOpen size={15} /><span>工作区</span></>}>
        <button className="text-button" onClick={() => workspaceFile.current?.click()} aria-label="恢复工作区" title="恢复工作区"><FileInput size={15} /><span>恢复工作区…</span></button>
        <button className="text-button" disabled={!canSave} onClick={openSaveDialog} aria-label="保存工作区" title="保存工作区"><Save size={15} /><span>保存工作区…</span></button>
        <small>恢复 JSON 会新建文本任务，保留当前工作区。</small>
        </ActionPopover>
        <ConfigStorage />
        {page === 'task' && activeTask && <button className="text-button" aria-haspopup="dialog" aria-label="本工具说明"
          title="查看当前工具使用说明" onClick={() => setGuideConfig({ tab: 'tools', toolId: activeTask.toolId })}>
          <BookOpen size={15}/><span>本工具说明</span>
        </button>}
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
        <WorkspaceTabs showCount={reading || visibleTasks.length > 3} countInStatus={showCounter && !reading} items={openTabs} active={selectedTab} label="已打开的任务与共享栏目"
          onEmpty={() => navigate('home')} fallbackFocus={() => document.querySelector('.breadcrumb .icon-button')} />
        <ActionPopover className="task-create" triggerClassName="icon-button" label="新建任务" trigger={<Plus size={16} />}>
          <button type="button" onClick={() => chooseTask(false)}>打开工具<small>已打开时回到原任务</small></button>
          <button type="button" onClick={() => chooseTask(true)}>新建独立任务<small>为所选工具新建空白任务</small></button>
        </ActionPopover>
      </div>}</MotionPresence>
      <div className="workspace-stage">
        {window.devkitPlugins && <WorkspacePane data-motion-page className="workspace official-plugin-page" hidden={page !== 'plugins'} aria-label="官方插件">
          <OfficialPluginManager taskCounts={drafts.impact} taskImpacts={drafts.details} active={page === 'plugins'} target={pluginVisit.target} view={pluginVisit.view} intent={pluginVisit.intent}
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
        <WorkspacePane idleDeps={[plugins.registry, overviewMode]} data-motion-page hidden={!currentOverview} className="workspace overview-workspace"><Overview missingFavorites={missingFavorites} activity={activity.current} pausedTasks={[...drafts.paused.values()]} unavailableFavorites={favorites.length - visibleFavorites.length} onClearRecent={() => setRecent([])} onDetect={openDetection} mode={overviewMode} onScreen={setHomeScreen} onMode={mode => navigate(mode, false, 'library')} onDirectory={openDirectory} homeVisit={homeVisit} onBrowse={() => navigate('home', false, 'library')} onChoose={(id, fresh, trigger, options) => {
          const openedId = openTool(id, fresh, undefined, options);
          if (openedId && trigger) {
            const openCard = trigger.closest('.tool-card')?.querySelector<HTMLButtonElement>('.tool-card-open');
            libraryOrigins.current.set(openedId, openCard ?? trigger);
          }
        }} favorites={visibleFavorites} onFavorite={toggleFavorite} recent={visibleRecent} tasks={visibleTasks} onResume={resumeFromOverview} sharedModules={sharedModules} pinnedShared={pinnedShared} onOpenWorkspace={navigate} activeId={activeId} library={preferences.library} onLibrary={library => setPreferences(current => ({ ...current, library }))} /></WorkspacePane>
        <WorkspacePane idleDeps={[trial, preferences, plugins.registry]} data-motion-page hidden={page !== 'settings'} className="workspace"><Settings onPreviewLayout={next => next === 'settings' ? navigate('settings') : navigate('home', false, next)} previewText={page === 'settings' && activeTask && !workspaceSensitivity(activeTask) ? activeTask.input.slice(0, 240) : undefined} recentTools={visibleRecent} canSave={canSave} onSave={openSaveDialog} onRestore={() => workspaceFile.current?.click()} performanceVisit={performanceVisit} trial={trial} setTrial={setTrial} preferences={preferences} onChange={setPreferences} favorites={favorites} onFavorites={setFavorites} onNotice={notice} onOpenGuide={(opts) => setGuideConfig(opts ?? { tab: 'shared' })} /></WorkspacePane>
        {[...drafts.paused.values()].map(entry => <WorkspacePane key={'paused-' + entry.task.id} data-motion-page
          className="workspace task-pane paused-task-pane" id={'task-' + entry.task.id} role="tabpanel"
          aria-labelledby={'tab-' + entry.task.id} hidden={page !== 'task' || activeId !== entry.task.id}>
          <PausedTaskView active={page === 'task' && activeId === entry.task.id} entry={entry} notify={notice} resume={() => focusTask(entry.task.id)}/>
        </WorkspacePane>)}
        {visibleTasks.map(task => { const CustomWorkbench = toolClient(task.toolId)?.Workbench; const tool = toolIndex.get(task.toolId)!, Icon = toolIcons[task.toolId]; const opener = libraryOrigins.current.get(task.id);
          const inlineControls = clientHeading(task.toolId) || reportTools.has(task.toolId) || documentTools.has(task.toolId) || isColorTool(task.toolId)
            || ['vision-sim', 'screen-capture', 'css-flex', 'css-motion-shadow', 'qr-code','zip-inventory','encoding-repair','file-signature','binary-struct','cert-inspect'].includes(task.toolId);
          const favorite = favorites.includes(task.toolId);
          const favoriteAction = favorite ? '取消收藏' : '收藏工具';
          const headingActions = <>{opener?.isConnected && <button className="secondary-button" onClick={() => {
            if (overviewMode === 'home') navigate('home', false, opener.closest('.home-launch') ? 'launch' : 'library');
            else setPage(overviewMode);
            requestAnimationFrame(() => requestAnimationFrame(() => {
              const target = opener.isConnected && !opener.closest('[inert], [hidden]')
                ? opener : document.querySelector<HTMLElement>('.overview-workspace input:not([disabled])');
              target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: 'nearest' });
            }));
          }}>返回工具列表</button>}
            <button className="secondary-button" title="新建同类独立任务" onClick={() => openTool(task.toolId, true)}>
              <CopyPlus size={14} /><span>新任务</span>
            </button>
            <button className={`icon-button ${favorite ? 'is-favorite' : ''}`}
              title={favoriteAction} aria-label={`${favorite ? '取消收藏' : '收藏'}${tool.name}`}
              aria-pressed={favorite} onClick={() => toggleFavorite(task.toolId)}>
              <Star size={17} fill={favorite ? 'currentColor' : 'none'} />
              {(narrow || inlineControls) && favoriteAction}
            </button>
          </>;
          const toolActions = inlineControls ? <ActionPopover className="task-heading-menu" label="任务操作" triggerClassName="text-button" trigger="任务操作">{headingActions}</ActionPopover> : null;
          return <WorkspacePane idleDeps={[task, preferences, plugins.registry]} data-motion-page key={task.id} id={`task-${task.id}`} onFocusCapture={rememberTaskEditor} role="tabpanel" aria-labelledby={`tab-${task.id}`} hidden={page !== 'task' || task.id !== activeId} className={`workspace task-pane ${isColorTool(task.toolId) ? 'color-workspace-shell' : 'text-workspace-shell'}`}>{inlineControls ? <h1 className="sr-only">{tool.name}</h1> : <div className="page-heading workspace-banner"><span className={`tool-icon page-icon category-${categoryMeta[tool.category].key}`}><Icon size={20} /></span><div className="page-title"><h1>{tool.name}</h1>{(task.fileName || task.originFile) && <p className="task-document-name" title={task.fileName || task.originFile}>{task.fileName || task.originFile}</p>}</div>{narrow ? <ActionPopover className="task-heading-menu" label="任务操作" triggerClassName="secondary-button" trigger="操作">{headingActions}</ActionPopover> : headingActions}</div>}<TaskTrail task={task} tasks={visibleTasks} onFocus={focusTask} onBranch={parent => openTool(task.toolId, true, parent.output, task.options, transferOrigin(parent))} />{byAnalysis.get(task.toolId)?.ext === 'file' ? <FileWorkbench id={task.toolId} headingActions={toolActions}
            onOpen={local => {
              const route = siblingTool(plugins.registry.tools, task.toolId, local);
              if (route && availableTask(task)) openTool(route);
            }} initialDraft={fileDrafts.current.get(task.id)} onDraft={draft => { fileDrafts.current.set(task.id, draft); }} /> : isColorTool(task.toolId) ? <ColorWorkbench headingActions={toolActions} mode={task.toolId} primary={sharedColor} onPrimary={setSharedColor} favorites={colorFavorites} onFavorites={setColorFavorites} /> : task.toolId === 'screen-capture' ? <CaptureWorkbench taskId={task.id} guards={captureGuards.current} reportCapture={reportCapture} headingActions={toolActions} initialImage={imageInputs.current.get(task.id)} scroll={task.options.mode==='scroll'} onNotice={notice} sendImage={sendImage} /> : CustomWorkbench ? <CustomWorkbench relatedWorkspaces={siblingWorkspaces(workspaceRoutes, task.toolId, () => liveWorkspaceRoutes.current)} headingActions={toolActions} initialImage={imageInputs.current.get(task.id)}
              initialDraft={fileDrafts.current.get(task.id)} onDraft={({file,right})=>{
                if (!tasksRef.current.some(item => item.id === task.id)) return;
                fileDrafts.current.set(task.id, { file, right });
                if ((file || right) && !task.fileOnly) patch(task.id, { fileOnly: true });
              }} task={task} onEdit={values => edit(task.id, values)} onRun={() => run(task.id)} onCancel={() => cancel(task.id)} onNotice={notice} /> : task.toolId === 'css-motion-shadow' ? <MotionShadowWorkbench headingActions={toolActions} task={task} onEdit={values => edit(task.id, values)} onNotice={notice} /> : ['qr-code', 'css-flex'].includes(task.toolId) ? <VisualWorkbench task={task} headingActions={toolActions} initialDraft={fileDrafts.current.get(task.id)} onDraft={draft=>{fileDrafts.current.set(task.id,draft)}} onEdit={values => edit(task.id, values)} onNotice={notice} /> : <ToolWorkspace headingActions={toolActions} cursor={task.provider ? drafts.cursor(task.id) : undefined} onMaximize={reportMaximized} onDebug={config => { setHttpInitial({ config, name: '从代码生成器导入' }); navigate('http'); }} task={task} preferences={preferences} onEdit={values => edit(task.id, values)} onRun={() => run(task.id)} onCancel={() => cancel(task.id)} onNotice={notice} onSend={(toolId, text, options) => openTool(toolId, true, text, options, transferOrigin(task))} />}</WorkspacePane>; })}
      </div>
      <footer className="app-statusbar">
        <RunningTasks running={runningTasks} tabs={taskTabs} selected={selectedTab} jump={jumpToTab}
          toolName={id => toolIndex.get(id)?.name ?? ''} />
        <span className="status-context">
          <ShieldCheck size={13} />
          <span className="status-description">{page === 'task' && currentTool && !isColorTool(currentTool.id) ? '文本任务仅保留在内存，主动保存除外' : plugins.desktop.find(entry=>entry.group==='workspaces' && entry.id===page)?.statusText ?? '本地开发工作台'}</span>
          {preferences.displayMode === 'performance' && <button type="button" className="status-perf-badge" title="打开性能设置" onClick={() => {
            setPerformanceVisit(visit => visit + 1);
            navigate('settings');
          }}>性能模式</button>}
        </span>
        {showCounter ? <div className="open-tab-counts">
          <span>工具任务 <b>{taskTabs.length}</b></span>
          <span>共享栏目 <b>{openTabs.length - taskTabs.length}</b></span>
          <button type="button" disabled={!openTabs.length}
            aria-label={`已打开 ${openTabs.length} 项，${!openTabs.length ? '暂无可跳转标签' : selectedTab ? '跳至当前标签' : '跳至首个标签'}`}
            onClick={() => jumpToTab(selectedTab)}>
            <LayoutGrid size={14} aria-hidden="true" />已打开 {openTabs.length} 项
          </button>
        </div> : <span className="status-meta">
          <span className="status-shortcuts">{runShortcut} 运行 · {searchShortcut} 搜索</span>
          {openTabs.length > 0 && <span>{openTabs.length} 个已打开标签</span>}
        </span>}
        <StatusMenu status={layout.status} tabs={openTabs} toolCount={taskTabs.length}
          running={runningTasks} selected={selectedTab} jump={jumpToTab} />
      </footer>
    </main>
    {sharedOrderSource && <SharedWorkspaceOrder key={catalog.workspaceModules.map(m => m.id).join('|')} modules={sharedModules} defaultModules={catalog.workspaceModules} pinned={pinnedShared} onClose={id => {
      setSharedOrderSource(null);
      const { trigger, resume } = sharedOrderSource;
      if (trigger.isConnected && !trigger.closest('[inert]')) resume(id);
      else document.querySelector<HTMLButtonElement>('.breadcrumb .icon-button')?.focus();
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
          initialToolId={guideConfig.toolId}
          currentModuleId={currentSharedId}
          onOpenWorkspace={(id) => navigate(id)}
          onOpenTool={(id, example) => {
            const opened = openTool(id, !!example);
            if (opened && example) edit(opened, example);
          }}
        />
      </Suspense>
    )}
    <div className="paused-task-notice" role="status" aria-atomic="true">{drafts.announcement}</div>
    {chooseDraft && <ResumeChoice
      name={toolIndex.get(chooseDraft.toolId)?.name || '工具'}
      tasks={availableTasks.filter(task=>task.toolId===chooseDraft.toolId && Object.entries(chooseDraft.options??{}).every(([key,value])=>task.options[key]===value))}
      activity={activity.current}
      close={()=>setChooseDraft(undefined)}
      resume={id=>{setChooseDraft(undefined);resumeFromOverview(id)}}
      fresh={()=>{setChooseDraft(undefined);openTool(chooseDraft.toolId,true,undefined,chooseDraft.options)}}/>}
    <CommandPalette onDetect={openDetection} activity={activity.current} tasks={freshSearch ? [] : visibleTasks} onResume={focusTask} open={!!searchOpen} resumeQuery={searchOpen === 'resume'} onClose={() => { setSearchOpen(false); setFreshSearch(false); }} onChoose={(id, fresh, options) => openTool(id, freshSearch || fresh, undefined, options)} favorites={visibleFavorites} recent={visibleRecent} pages={freshSearch ? [] : sharedModules.map(item => item.id)} />
    <dialog className="save-dialog motion-native" ref={saveDialog} aria-labelledby="save-title" onCancel={event => { if (savingWorkspace) event.preventDefault(); else setSaveOpen(false); }}>
      <div className="dialog-heading"><h2 id="save-title">保存当前工作区</h2><button className="icon-button" aria-label="关闭保存窗口" disabled={savingWorkspace} onClick={() => setSaveOpen(false)}><X size={17} /></button></div>
      <p><code>devkit-workspace.json</code> · 未加密</p>
      <div className="snapshot-summary"><strong>{snapshotCount}</strong> 个文本任务将被保存，排除 {tasks.length - snapshotCount} 个</div>
      <p className="preview-note">包含所选任务的输入、参数和结果。敏感任务默认不选。只分享脱敏正文时，请在工具内单独另存副本。</p>
      <ul aria-label="工作区保存范围" className="snapshot-options">{tasks.map((task, i) => {
        const excluded = workspaceExclusion(task), sensitive = workspaceSensitivity(task);
        const name = drafts.paused.get(task.id)?.name || toolIndex.get(task.toolId)?.name || '暂不可用的工具';
        const file = task.fileName || task.originFile;
        return <li key={task.id}><label className={sensitive ? 'sensitive-toggle' : undefined}>
          <input className="form-check" type="checkbox" disabled={savingWorkspace || !!excluded} checked={!excluded && selection.has(task.id)}
            onChange={event => {
              const checked = event.target.checked;
              setSelection(previous => {
                const next = new Set(previous);
                if (checked) next.add(task.id); else next.delete(task.id);
                return next;
              });
            }} />
          <span><b>{file ? file + ' · ' + name : name + ' · 任务 ' + (i + 1)}</b>
            <small>{excluded || sensitive || '输入 ' + task.input.length.toLocaleString() + ' 字符'}
              {task.toolId === 'yaml' && ' · 含 ' + yamlDraftModes(task).length + ' 个方向的草稿'}</small>
          </span>
        </label></li>;
      })}</ul>
      {!snapshotCount && <p role="status">当前未选择可保存的文本任务。图片、文件和颜色内容请在工具内单独导出。</p>}
      {saveError && <p className="task-error" role="alert">{saveError}</p>}
      <footer><button type="button" className="secondary-button" disabled={savingWorkspace} onClick={() => setSaveOpen(false)}>取消</button>
      <MotionButton ref={saveWorkspaceButton} className="run-button" busy={savingWorkspace} disabled={!snapshotCount || savingWorkspace} onClick={() => void saveWorkspace()}><Save size={15} />{savingWorkspace ? '正在保存…' : (window.devkitDesktop ? '选择位置并保存 ' : '下载所选 ') + snapshotCount + ' 项'}</MotionButton></footer>
    </dialog>
    <ToastStack items={notices} dismiss={id => setNotices(old => old.filter(item => item.id !== id))} />
  </div>;
}
