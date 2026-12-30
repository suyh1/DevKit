import PluginWorkspaces from './PluginWorkspaces';
import type { HttpDraft } from './http-model';
import WorkspacePane, {
  HttpWorkbench, ProjectCenter, NginxCenter, JarCenter, LanHosts, MonitorCenter, LogCenter, NetDiagWorkspace, CollaborationPage, PublishedFileShares
} from './WorkspacePane';
import ConfigStorage from './ConfigStorage';
import AboutDetails from './AboutDetails';
import { TextInput } from './TextControl';
import SegmentedControl from './SegmentedControl';
import { changePluginSession, ensureSearch, lockPluginSession, refreshOfficialPlugins, useOfficialPlugins } from './official-plugins';
import { clearPortalPickups } from './publisher-pickups';
import { WebTheme } from './WebTheme';
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Pin, SunMoon, LogOut, Copy, Download, Menu, X, Search, ListOrdered, ChevronRight, Info, Code2, Eye, EyeOff, Server, UserRound, BookOpen, RefreshCw } from "lucide-react";
import PortalNavigation from './PortalNavigation';
import { defaultPinnedSharedModules, normalizeSharedModuleOrder, sharedModuleGroups, workspaceModules } from './catalog';
import { ProjectReturn, WorkspaceFeedback } from './related-workspaces';
import WorkspaceTabs, { sharedTab, useSharedTabs } from './WorkspaceTabs';
import SharedWorkspaceOrder from './SharedWorkspaceOrder';
import CommandPalette from './CommandPalette';
import NavigationSheet from './NavigationSheet';
import { openWorkspaceLink, parseWorkspaceLink, workspaceHash } from './workspace-links';
import { entryRoute, workspaceAddress } from './entry-routes';
import { updatePortalEntries } from './portal-order';
import { useConfirmation, useResetOverlays } from "./Confirmation";
import { projectRequest } from "./project-api";
import type { Session } from "./project-api";
import { canEditSection, setRemoteAccess, workspaceGrantEnabled } from "./workspace-remote";
import { emptySharingServices, sameSharingGrants, sessionServices } from "../shared/sharing.mjs";
import type { SharingServices } from "../shared/sharing.mjs";
import { Modal } from "./project-components";
import CodeEditor from "./CodeEditor";
import { httpCode } from "./http-code";
import { copyText } from "./motion-primitives";
import { saveText } from "./files";
import { DisplayModeProvider } from './DisplayMode';
import type { DisplayMode } from './DisplayMode';

const UserGuideModal = lazy(() => import('./UserGuideModal'));
type Page = import('./catalog').WorkspaceModuleId;

const hashPage = () => parseWorkspaceLink(location.hash)?.page;
const pendingLogout = () => {
  try {
    return sessionStorage.getItem("devkit:logout-pending") === "true";
  } catch {
    return false;
  }
};
const connectionMessage = (error: unknown) =>
  error instanceof TypeError
    ? "无法连接共享主机，请检查网络、地址和共享状态后重试。"
    : (error as Error).message;
function preference(key: string, fallback: string) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}
function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function PortalTheme({ mode, setMode, onGuide, onAbout }: { mode: DisplayMode; setMode: (value: DisplayMode) => void; onGuide: () => void; onAbout: () => void }) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      const menu = details.current;
      if (menu?.open && !event.composedPath().includes(menu) &&
          !(event.target instanceof Element && event.target.closest('.select-menu'))) menu.open = false;
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, []);
  const {extensions} = useOfficialPlugins();

  return (
    <details ref={details} className="portal-appearance" onKeyDown={event => {
      if (event.key === 'Escape' && !(event.target instanceof HTMLOptionElement) && event.currentTarget.open) {
        event.stopPropagation();
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary')?.focus();
      }
    }}>
      <summary className="secondary-button"><SunMoon size={16} aria-hidden="true" /><span>外观</span></summary>
      <div className="portal-appearance-options">
      <div className="choice-field portal-theme"><span>运行模式</span><SegmentedControl label="共享页面运行模式" value={mode}
        options={[{ value: 'normal', label: '正常模式' }, { value: 'performance', label: '性能模式' }]} onChange={setMode} /></div>
      <WebTheme surface="portal" extensions={extensions}/>
      <button type="button" className="portal-about" aria-haspopup="dialog" onClick={() => {
        if (details.current) {
          details.current.open = false;
          details.current.querySelector('summary')?.focus({ preventScroll: true });
        }
        onGuide();
      }}>使用说明<ChevronRight size={14} aria-hidden="true" /></button>
      <button type="button" className="portal-about" aria-haspopup="dialog" onClick={() => {
        if (details.current) {
          details.current.open = false;
          details.current.querySelector('summary')?.focus({ preventScroll: true });
        }
        onAbout();
      }}>关于 DevKit<ChevronRight size={14} aria-hidden="true" /></button>
      </div>
    </details>
  );
}

function PortalAbout({ close }: { close: () => void }) {
  const [feedback, setFeedback] = useState('');
  return <Modal title="关于 DevKit" className="portal-about-dialog" closeLabel="关闭关于 DevKit" close={close}
    icon={<Info size={18} />} feedback={feedback}>
    <AboutDetails onNotice={message => setFeedback(message)} />
  </Modal>;
}

function RequestCode({ source, close }: { source: string; close: () => void }) {
  const [requested, setRequested] = useState(false);
  const [style, setStyle] = useState("fetch"),
    [code, setCode] = useState(""),
    [error, setError] = useState(""),
    [feedback, setFeedback] = useState("");
  useEffect(() => {
    let active = true;
    setError("");
    setCode("");
    setRequested(false);
    setFeedback("");
    void Promise.resolve()
      .then(() => httpCode(source, { style }))
      .then((value) => {
        if (active) setCode(value);
      })
      .catch((error) => {
        if (active) {
          setCode("");
          setError(error.message);
        }
      });
    return () => {
      active = false;
    };
  }, [source, style]);
  const filename = style === "curl" ? "request.sh" : "request.js";
  return (
    <Modal
      title="生成请求代码"
      closeLabel="关闭请求代码"
      close={close}
      wide
      feedback={feedback}
      className="portal-request-code"
      footer={
      <footer><code>{filename}</code>
        <button
          className="secondary-button"
          disabled={!code}
          onClick={() =>
            void copyText(code)
              .then(() => setFeedback("代码已复制。"))
              .catch((error) => setError(String(error)))
          }
        >
          <Copy size={14} />
          复制代码
        </button>
        <button
          className="run-button"
          disabled={!code}
          onClick={() =>
            void saveText(code, filename)
              .then(message => { setFeedback(message + '。请在当前浏览器的下载记录中查看。'); setRequested(true); })
              .catch((error) => setError(String(error)))
          }
        >
          <Download size={14} />
          {requested ? '重新下载' : '导出代码'}
        </button>
      </footer>
      }
    >
      <p>
        在当前浏览器生成代码，不会发送请求。代码可能包含当前请求的鉴权和正文，请妥善保管。
      </p>
      <label>
        代码格式
        <select
          aria-label="请求代码格式"
          value={style}
          onChange={(event) => setStyle(event.target.value)}
        >
          <option value="fetch">Fetch</option>
          <option value="axios">Axios</option>
          <option value="curl">cURL（POSIX shell）</option>
        </select>
      </label>
      {error && (
        <p role="alert" className="pc-error">
          {error}
        </p>
      )}
      <CodeEditor
        label="生成的请求代码"
        value={code}
        language={style === "curl" ? "text" : "javascript"}
        readOnly
        wrap
      />

    </Modal>
  );
}

export default function SharedPortal() {
  const [mode, setMode] = useState<DisplayMode>(() => preference('devkit:portal-display-mode', 'normal') === 'performance' ? 'performance' : 'normal');
  useEffect(() => { remember('devkit:portal-display-mode', mode); }, [mode]);
  return <DisplayModeProvider mode={mode}><Portal mode={mode} setMode={setMode} /></DisplayModeProvider>;
}

function Portal({ mode, setMode }: { mode: DisplayMode; setMode: (value: DisplayMode) => void }) {
  const plugins = useOfficialPlugins();
  const moduleIndex = useMemo(() => new Map(workspaceModules.map(item => [item.id, item])), [plugins.registry]);
  const portalOrder = useMemo(() => sharedModuleGroups.flatMap<Page>(group => group.ids), [plugins.registry]);
  const modules = useMemo(() => portalOrder.map(id => moduleIndex.get(id)!), [portalOrder, moduleIndex]);
  // Resolve persisted entry keys after the visitor's routes have been
  // registered. An empty pre-login registry cannot invalidate preferences.
  function savedEntries(key:string, fallback:readonly string[]) {
    try {
      const saved:unknown = JSON.parse(preference(key, 'null'));
      if (Array.isArray(saved)) return saved.filter((item):item is string => typeof item === 'string');
    } catch { /* fallback */ }
    return [...fallback];
  }
  const [order, setOrder] = useState(() => savedEntries('devkit:portal-order', []));
  const [pinKeys, setPinned] = useState(() => savedEntries('devkit:portal-pinned', defaultPinnedSharedModules));
  const [navView, setNavView] = useState<'grouped' | 'custom'>(() => preference('devkit:portal-nav-view', 'grouped') === 'custom' ? 'custom' : 'grouped');
  const [recentPages, setRecentPages] = useState<Page[]>([]);
  const [blockedLink, setBlockedLink] = useState(false);
  const liveOrder = useMemo(() => normalizeSharedModuleOrder(order.map(entryRoute), portalOrder), [order, portalOrder]);
  const orderedModules = useMemo(() => liveOrder.map(id => moduleIndex.get(id)!), [liveOrder, moduleIndex]);
  const [pinsOnly, setPinsOnly] = useState(false);
  const [pinFeedback, setPinFeedback] = useState('');
  const [orderTrigger, setOrderTrigger] = useState<HTMLButtonElement | null>(null);
  const [collaborationActions, setCollaborationActions] = useState<HTMLDivElement | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [session, setSession] = useState<Session | null>(null),
    [workspaceEpoch, setWorkspaceEpoch] = useState(0),
    [selectedPage, setPage] = useState<Page>(
      () =>
        hashPage() || (preference("devkit:portal-page", "projects") as Page),
    );
  // Keep authorized editors mounted for drafts. Only available pages can be active.
  const services = session?.services || emptySharingServices();
  const { transfer, 'net-diag': network } = services;
  const canOpen = (id: Page) => plugins.ready && services[id]?.enabled && Object.hasOwn(plugins.registry.workspaces, id);
  const available = orderedModules.filter(item => canOpen(item.id));
  const visibleIds = available.map(item => item.id);
  const savedPins = [...new Set(pinKeys.map(entryRoute))];
  const pinned = savedPins.filter((id): id is Page => visibleIds.includes(id as Page));
  const page = canOpen(selectedPage) ? selectedPage : undefined;
  const active: SharingServices[string] | undefined = page ? services[page] : undefined;
  const sharedTabs = useSharedTabs();
  const [httpInitial, setHttpInitial] = useState<HttpDraft | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [visitor, setVisitor] = useState(() => preference('devkit:portal-visitor', '')), [password, setPassword] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(true),
    [reauth, setReauth] = useState(false),
    [locked, setLocked] = useState(false),
    returnFocus = useRef<HTMLElement | null>(null),
    [source, setSource] = useState<string | null>(null);
  const [visitorMode, setVisitorMode] = useState(!!visitor);
  const confirm = useConfirmation();
  const resetOverlays = useResetOverlays();
  const content = useRef<HTMLDivElement | null>(null),
    positions = useRef<Partial<Record<Page, number>>>({});
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null),
    [notice, setNotice] = useState("");
  const needsLogout = useRef(pendingLogout());
  const notify = useCallback((text: string) => setNotice(text), []);
  const [searchOpen, setSearchOpen] = useState(false);
  useEffect(() => {
    if (!session?.authenticated || locked || !available.length) { setSearchOpen(false); return; }
    const key = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.key.toLowerCase() !== 'k' || event.isComposing) return;
      if (document.querySelector('dialog[open]:not(.command-dialog)')) return;
      event.preventDefault();
      setSearchOpen(open => !open);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [session?.authenticated, locked, available.length]);
  const attachContent = useCallback((node: HTMLDivElement | null) => {
    content.current = node;
    setScrollRoot(node);
  }, []);
  function rememberLogout(value: boolean) {
    needsLogout.current = value;
    try {
      if (value) sessionStorage.setItem("devkit:logout-pending", "true");
      else sessionStorage.removeItem("devkit:logout-pending");
    } catch {
      /* Keep the intent in memory. */
    }
  }
  function navigate(next: Page, push = true, hash = workspaceHash(next)) {
    if (!canOpen(next)) return;
    if (push) setBlockedLink(false);
    setDrawerOpen(false);
    if (drawerOpen) requestAnimationFrame(() => content.current?.focus({ preventScroll: true }));
    if (page && content.current) positions.current[page] = content.current.scrollTop;
    if (push && location.hash !== hash) location.hash = hash;
    sharedTabs.open(next, push ? hash : parseWorkspaceLink(location.hash)?.page === next ? location.hash : workspaceHash(next));
    setPage(next);
    setRecentPages(old => [next, ...old.filter(id => id !== next)].slice(0, 6));
    remember("devkit:portal-page", next);
    setNotice("");
    setMessage("");
  }
  useEffect(() => {
    if (!pinFeedback) return;
    const timer = setTimeout(() => setPinFeedback(''), 4200);
    return () => clearTimeout(timer);
  }, [pinFeedback]);
  const directory = JSON.stringify(visibleIds);
  useEffect(() => { setOrderTrigger(null); setPinFeedback(''); }, [directory, workspaceEpoch]);
  useEffect(() => {
    function reload(event: StorageEvent) {
      if (event.key && !['devkit:portal-pinned', 'devkit:portal-order'].includes(event.key)) return;
      setOrder(savedEntries('devkit:portal-order', []));
      setPinned(savedEntries('devkit:portal-pinned', defaultPinnedSharedModules));
      if (orderTrigger) {
        setOrderTrigger(null);
        setPinFeedback('其他页面已更改栏目，请重新核对顺序。');
        orderTrigger.focus();
      }
    }
    window.addEventListener('storage', reload);
    return () => window.removeEventListener('storage', reload);
  }, [orderTrigger]);

  function savePins(next: Page[], action = '已更新固定顺序') {
    const keys = updatePortalEntries(savedPins, pinned, next).map(workspaceAddress);
    const persisted = remember('devkit:portal-pinned', JSON.stringify(keys));
    setPinned(keys);
    const message = `${action} · 共 ${next.length} 项${persisted ? '' : '，浏览器存储不可用，仅本次有效'}`;
    if (drawerOpen) setPinFeedback(message);
    else setNotice(message);
  }
  function togglePin(id: Page) {
    if (!visibleIds.includes(id)) return;
    const exists = pinned.includes(id);
    savePins(exists ? pinned.filter(item => item !== id) : [...pinned, id], exists ? '已取消固定' : '已固定到常用区');
  }
  function changeNavView(next: 'grouped' | 'custom') {
    setNavView(next);
    remember('devkit:portal-nav-view', next);
  }
  useLayoutEffect(() => {
    if (scrollRoot && page) scrollRoot.scrollTop = positions.current[page] || 0;
  }, [page, scrollRoot]);
  useLayoutEffect(() => {
    if (!scrollRoot) return;
    const resize = new ResizeObserver(() => {
      scrollRoot.style.setProperty("--portal-content-height", scrollRoot.clientHeight + "px");
    });
    resize.observe(scrollRoot);
    return () => resize.disconnect();
  }, [scrollRoot]);
  useLayoutEffect(() => {
    if (!session?.authenticated || !plugins.ready || locked) return;
    const changed = () => {
      const requested = hashPage();
      const next = requested && canOpen(requested) ? requested : page || available[0]?.id;
      if (!next) {
        if (location.hash) history.replaceState(null, '', location.pathname + location.search);
        return;
      }
      if (requested === next && next !== page) setBlockedLink(false);
      if (next !== page) navigate(next, false);
      else {
        sharedTabs.open(next, requested === next ? location.hash : workspaceHash(next));
        remember("devkit:portal-page", next);
      }
      if (requested !== next) {
        if (location.hash) setBlockedLink(true);
        history.replaceState(null, "", workspaceHash(next));
      }
    };
    changed();
    window.addEventListener("popstate", changed);
    window.addEventListener("hashchange", changed);
    return () => {
      window.removeEventListener("popstate", changed);
      window.removeEventListener("hashchange", changed);
    };
  }, [session, page, order, plugins.registry, plugins.ready, locked]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 7000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (searchOpen && session?.authenticated && !locked) return ensureSearch();
  }, [searchOpen, session, locked]);
  const bootstrapped = useRef(false);
  async function adopt({pluginSnapshot,...value}: Session) {
    const normalized = value.authenticated
      ? {
          ...value,
          services:
            sessionServices({ ...value, canEdit: value.role === "editor" }),
        }
      : value;
    const sameScope = !!session?.authenticated && normalized.authenticated &&
      (session.visitor || '') === (normalized.visitor || '') && session.projectScopeId === normalized.projectScopeId &&
      session.draftIdentity === normalized.draftIdentity &&
      session.remoteAdmin === normalized.remoteAdmin && session.role === normalized.role && sameSharingGrants(session.services, normalized.services);
    if (session?.authenticated && !sameScope) {
      setGuideOpen(false);
      setAboutOpen(false);
      returnFocus.current = null;
      clearPortalPickups();
      const route = hashPage();
      const keep = normalized.authenticated && route && normalized.services?.[route]?.enabled;
      history.replaceState(null, '', keep ? workspaceHash(route) : location.pathname + location.search);
      setBlockedLink(!!(normalized.authenticated && route && !keep));
      sharedTabs.reset();
      setWorkspaceEpoch(epoch => epoch + 1);
      setHttpInitial(null);
      resetOverlays();
      setSearchOpen(false);
      setSource(null);
      setDrawerOpen(false);
      setOrderTrigger(null);
      setNotice('');
      positions.current = {};
      setRecentPages([]);
    }
    if (normalized.authenticated) {
      setVisitor(normalized.visitor || '');
      setVisitorMode(!!normalized.visitor);
      remember('devkit:portal-visitor', normalized.visitor || '');
    }
    setRemoteAccess(normalized.authenticated ? normalized : null);
    bootstrapped.current = changePluginSession(sameScope, pluginSnapshot);
    setSession(normalized);
    setLocked(false);
    setReauth(false);
  }
  async function connect() {
    setBusy(true);
    setMessage("");
    try {
      if (needsLogout.current) {
        await projectRequest("logout");
        rememberLogout(false);
      }
      const next = await projectRequest<Session>("session");
      if (session?.authenticated && !next.authenticated) {
        window.dispatchEvent(new Event('devkit:session-required'));
        return;
      }
      await adopt(next);
      if (session?.authenticated && next.authenticated) setNotice('已重新核对当前登录身份的访问权限。');
    } catch (error) {
      if (needsLogout.current) await adopt({ authenticated: false, role: "viewer" });
      setMessage(connectionMessage(error));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void connect();
  }, []);
  useEffect(() => {
    if (!session?.authenticated || locked) return;
    const expired = () => {
      lockPluginSession();
      setPassword('');
      setShowPassword(false);
      setMessage('');
      setVisitor(session.visitor || '');
      setVisitorMode(!!session.visitor);
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      resetOverlays();
      setDrawerOpen(false);
      setOrderTrigger(null);
      setGuideOpen(false);
      setAboutOpen(false);
      setLocked(true);
      setReauth(true);
    };
    window.addEventListener("devkit:session-required", expired);
    // Register first, so even an immediate 401 on the first load locks the editor.
    if (!bootstrapped.current) void refreshOfficialPlugins();
    return () => window.removeEventListener("devkit:session-required", expired);
  }, [session, locked, resetOverlays]);
  useEffect(() => {
    if (locked || !returnFocus.current) return;
    const frame = requestAnimationFrame(() => {
      returnFocus.current?.focus({ preventScroll: true });
      returnFocus.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [locked]);
  async function login(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      if (needsLogout.current) {
        await projectRequest("logout");
        rememberLogout(false);
      }
      await adopt(await projectRequest<Session>("login", { visitor: visitorMode ? visitor : '', password }));
      setPassword(""); setShowPassword(false);
      setReauth(false);
      rememberLogout(false);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function logout(switchUser = false) {
    if (
      !(await confirm({
        title: switchUser ? "切换访客账号？" : "退出共享工作台？",
        detail: <>将清除本页的草稿、响应和会话历史。<br/>正在发送的 HTTP 请求会取消。</>,
        confirm: switchUser ? '切换账号' : '退出',
        cancel: '取消',
        context: `${session?.visitor || '共享口令访客'} · ${location.host}`,
      }))
    )
      return;
    rememberLogout(true);
    let offline = false;
    try {
      await projectRequest("logout");
      rememberLogout(false);
    } catch {
      offline = true;
    } finally {
      await adopt({ authenticated: false, role: "viewer" });
      setPassword(""); setShowPassword(false);
      setSource(null);
      if (switchUser) { setVisitor(''); setVisitorMode(true); }
      setReauth(false);
      setNotice("");
      positions.current = {};
      setMessage(
        offline
          ? "已退出本页并清除草稿。暂未连上主机，恢复连接后会先注销旧会话。"
          : "",
      );
    }
  }
  const openTabs = sharedTabs.entries.filter(entry => canOpen(entry.id)).map(entry =>
    sharedTab(entry, () => navigate(entry.id, true, entry.hash), () => sharedTabs.close(entry.id)));
  const sortAction = available.length > 1 && <button type="button" className="shared-sort-action" aria-haspopup="dialog"
    onClick={event => { setPinsOnly(false); setOrderTrigger(event.currentTarget); }}><ListOrdered size={16} />排序</button>;
  const declaration = page && plugins.registry.sharing?.[page];
  const canControl = workspaceGrantEnabled(active, 'control');
  const summary = !page || !active?.enabled
    ? "没有可访问的服务"
    : declaration ? [declaration.readLabel,...declaration.permissions.filter(p=>active[p.key]===true).map(p=>p.label)].join(' · ') : [
        canEditSection(active)
          ? "可编辑"
          : ({ projects:'项目只读','file-shares':session?.remoteAdmin ? '可管理' : '可下载',transfer:'可复制和下载',nginx:'配置只读',http:'接口定义只读',jar:'实例设置只读',monitor:'监控只读',logs:'日志只读','lan-hosts':'主机清单只读','net-diag':'网络诊断只读' } as Partial<Record<Page,string>>)[
              page
            ],
        page === "nginx" && canControl ? "可管理运行" : "",
        page === 'jar' && canControl ? (workspaceGrantEnabled(services.logs, 'jar') ? '可管理运行与控制台输入' : '可管理运行') : '',
        page === 'monitor' && canControl ? '可启停与立即检测' : '',
        page === 'net-diag' && canControl ? '可应用 Hosts 与终止进程' : '',
        page === 'lan-hosts' && services['lan-hosts'].terminal ? '可使用 SSH 终端' : '',
        page === 'lan-hosts' && services['lan-hosts'].files && services['lan-hosts'].terminal ? '可用 SFTP' : '',
        page === 'lan-hosts' && Object.keys(plugins.registry.sessions ?? {}).length ? '可连接 '+Object.values(plugins.registry.sessions ?? {}).map(p=>p.name).join(' / ') : '',
        page === 'lan-hosts' && services['lan-hosts'].diagnose ? '可诊断连接' : '',
        page === 'lan-hosts' && services['lan-hosts'].discover ? '可发现主机' : '',
        page === 'lan-hosts' && services['lan-hosts'].wake ? '可唤醒主机' : '',
        page === 'logs' && services.logs.export ? '可导出日志' : '',
        page === 'logs' && services.logs.raw ? '可读原始日志' : '',
        page === "http" && services.http.send ? "可发送请求" : "",
        page === "projects" && services.projects.probe ? "可检测入口" : "",
      ]
        .filter(Boolean)
        .join(" · ");
  const primaryPermission = summary.split(" · ", 1)[0];
  const loginForm = (
    <form className="portal-login-form" onSubmit={(event) => void login(event)}>
      <SegmentedControl label="登录方式" value={visitorMode ? 'visitor' : 'shared'} disabled={busy}
        options={[{value:'shared',label:'共享口令'},{value:'visitor',label:'访客账号'}]}
        onChange={value => {
          setVisitorMode(value === 'visitor'); setMessage(''); setPassword(''); setShowPassword(false);
        }}/>
      {visitorMode && <div className="portal-login-field">
        <label htmlFor="visitor-login-name">访客名称</label>
        <TextInput id="visitor-login-name" autoComplete="username" required pattern=".*\S.*" title="请输入访客名称"
          maxLength={48} value={visitor} onChange={event => setVisitor(event.target.value)} />
      </div>}
      <div className="portal-login-field">
        <label htmlFor="visitor-login-password">{visitorMode ? "访客口令" : "访问口令"}</label>
        <div className="portal-login-secret">
          <TextInput id="visitor-login-password" type={showPassword ? "text" : "password"} autoComplete="current-password"
            aria-invalid={!!message} aria-describedby={message ? "portal-login-error" : undefined} required value={password} onChange={event => setPassword(event.target.value)} />
          <button type="button" aria-label="显示口令" aria-pressed={showPassword}
            title={showPassword ? "隐藏口令" : "显示口令"} onClick={() => setShowPassword(!showPassword)}>
            {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
          </button>
        </div>
      </div>
      {message && <p role="alert" id="portal-login-error" className="pc-error">{message}</p>}
      <button type="submit" className="run-button" disabled={busy}>{busy ? "正在连接…" : "登录"}</button>
      {(!session || needsLogout.current) && !busy && (
        <button
          type="button"
          className="text-button"
          onClick={() => void connect()}
        >
          重试连接
        </button>
      )}
    </form>
  );
  return (
    <>
    <main inert={locked} aria-hidden={locked} className={`workspace-portal ${session?.authenticated ? 'portal-authenticated' : 'portal-guest'}`}>
      <header className="portal-bar">
        <div className="portal-login-brand">
          <span className="brand-mark"><Code2 size={21} aria-hidden/></span>
          <span className="brand-word"><strong>DevKit</strong></span>
          <span className="portal-brand-context">共享工作台</span>
        </div>
        {session?.authenticated && <div className="portal-identity">
          <span title={location.host}><Server size={15} aria-hidden/><bdi>{location.host}</bdi></span>
          <span title={session.visitor || "共享口令访客"}><UserRound size={15} aria-hidden/><bdi>{session.visitor || "共享口令访客"}</bdi>{session.remoteAdmin && <strong> · 完整远程管理</strong>}</span>
        </div>}
        <div className="portal-account">
          {session?.authenticated && <ConfigStorage key={workspaceEpoch} portal canDownload={services.projects.configBackup === true} />}
          <PortalTheme mode={mode} setMode={setMode} onGuide={() => setGuideOpen(true)} onAbout={() => setAboutOpen(true)} />
          {session?.authenticated && (
            <button
              className="text-button portal-logout" aria-label="退出登录" title="退出登录"
              onClick={() => void logout()}
            >
              <LogOut size={15} />
              <span>退出登录</span>
            </button>
          )}
        </div>
      </header>
      {aboutOpen && <PortalAbout close={() => setAboutOpen(false)} />}
      {guideOpen && (
        <Suspense fallback={null}>
          <UserGuideModal
            portal
            close={() => setGuideOpen(false)}
            currentModuleId={session?.authenticated && active?.enabled ? page : undefined}
            initialModuleId={session?.authenticated && active?.enabled ? page : undefined}
            availableModules={session?.authenticated ? available.map((m) => m.id) : undefined}
            onOpenWorkspace={session?.authenticated ? navigate : undefined}
          />
        </Suspense>
      )}
      {session?.authenticated && available.length > 0 && !locked && <CommandPalette key={`search-${workspaceEpoch}`} open={searchOpen} onClose={() => setSearchOpen(false)} pages={available.map(item => item.id)} />}
      {session?.authenticated && available.length > 0 && <>
        <NavigationSheet open={drawerOpen} close={() => setDrawerOpen(false)}>
          <header><strong>共享工作台 ({available.length})</strong>{sortAction}
            <button type="button" className="secondary-button" aria-label="关闭共享导航" onClick={() => setDrawerOpen(false)}><X size={18} /></button>
          </header>
          <PortalNavigation key={String(drawerOpen)} modules={available} page={page} navigate={navigate} pinned={pinned} recentPages={recentPages} view={navView}
            feedback={pinFeedback} onManage={trigger => { setPinsOnly(true); setOrderTrigger(trigger); }}
            onViewChange={changeNavView} onTogglePin={togglePin} />
        </NavigationSheet>
        {orderTrigger && <SharedWorkspaceOrder key={directory} pinLimit={Infinity} pinsOnly={pinsOnly}
          modules={pinsOnly ? pinned.map(id => moduleIndex.get(id)!) : available} defaultModules={modules.filter(item => canOpen(item.id))} pinned={pinned}
          onClose={() => { setOrderTrigger(null); orderTrigger.focus(); }}
          onSave={(sorted, nextPinned) => {
            if (!pinsOnly && sorted.some((id, index) => id !== visibleIds[index])) {
              const next = updatePortalEntries(order.map(entryRoute), visibleIds, sorted).map(workspaceAddress);
              if (!remember('devkit:portal-order', JSON.stringify(next))) setPinFeedback('目录顺序仅本次有效');
              setOrder(next);
            }
            if (nextPinned.length !== pinned.length || nextPinned.some((id, index) => pinned[index] !== id)) savePins(nextPinned);
          }} />}
      </>}
      {session?.authenticated && openTabs.length > 1 && <div className="task-strip portal-tab-strip">
        <WorkspaceTabs items={openTabs} active={page} label="已打开的共享栏目" fallbackFocus={() => content.current} />
      </div>}
      <div key={workspaceEpoch} tabIndex={-1} data-page={page} className={`portal-content ${session?.authenticated && page === 'projects' ? 'portal-projects-content' : ''}`} ref={attachContent}>
        {!session?.authenticated ? (
          <section className="portal-login" aria-labelledby="portal-login-title">
            <div className="portal-login-host">
              <div className="portal-host-caption">
                <Server size={20} aria-hidden="true" />
                <div><span>共享主机</span><bdi>{location.host}</bdi></div>
              </div>
            </div>
            <div className="portal-login-body">
              <h1 id="portal-login-title">访客登录</h1>
              <p>{visitorMode ? "使用主机管理员分配的访客名称和口令。" : "输入主机管理员提供的共享口令。"}</p>
              {loginForm}
            </div>
          </section>
        ) : (
          <WorkspaceFeedback>
            {page && active?.enabled && <div className="portal-context-row">
              <button type="button" className="portal-menu-button icon-button" aria-label="打开共享导航" aria-haspopup="dialog" aria-expanded={drawerOpen}
                onClick={event => { event.currentTarget.focus({preventScroll:true});setDrawerOpen(true); }}><Menu size={19}/></button>
              <strong className="portal-current">{moduleIndex.get(page)?.name}</strong>
              <button type="button" className="icon-button portal-current-pin" aria-pressed={pinned.includes(page)}
                aria-label={pinned.includes(page) ? '取消固定当前栏目' : '固定当前栏目'} title={pinned.includes(page) ? '取消固定当前栏目' : '固定当前栏目'}
                onClick={() => togglePin(page)}><Pin size={15} fill={pinned.includes(page) ? 'currentColor' : 'none'}/></button>
              <details key={page} className="portal-access" onKeyDown={event=>{
                if (event.key === 'Escape' && event.currentTarget.open) {
                  event.preventDefault(); event.stopPropagation(); event.currentTarget.open=false;
                  event.currentTarget.querySelector('summary')?.focus();
                }
              }}>
              <summary title={summary} aria-label={`主机与权限 · ${summary}`}>{primaryPermission}</summary>
              <p>{summary}。{declaration ? declaration.portalDescription ?? declaration.description : ({
                projects: session.projectScopeId ? '只显示主机分配的项目，可从当前浏览器打开和导出可见入口。' : '从当前浏览器打开入口，检测由共享主机发起。',
                transfer: '文件、文字和链接经共享收件箱传送，受保护内容需输入取件密码。',
                'file-shares': session.remoteAdmin ? '可维护共享主机上的文件共享和发布范围。' : '从共享主机下载已发布的文件。',
                'lan-hosts': '连接由共享主机发起，目标地址见各连接。',
                logs: '只读追踪来源，导出能力由主机授权。',
                monitor: '共享主机执行定时检测。',
                jar: '路径和进程属于选中的实例主机。',
                nginx: '配置和运行操作作用于选中的实例主机。',
                http: '由共享主机发送请求，快速请求集合保存在当前浏览器。',
                'net-diag': 'Hosts 与监听端口检测针对共享主机执行，应用前自动备份。',
              } as Partial<Record<Page,string>>)[page]}</p>
            </details>
            <ProjectReturn page={page} />
            <div className="portal-page-tools">
              <button data-search-capsule type="button" className="secondary-button" aria-label="搜索共享资源" title="搜索共享资源"
                onClick={event => { event.currentTarget.focus({ preventScroll: true }); setSearchOpen(true); }}><Search size={16}/><span>搜索共享资源</span></button>
              <button type="button" className="secondary-button portal-guide-trigger" aria-label="本栏使用说明" aria-haspopup="dialog" title="本栏使用说明"
                onClick={() => setGuideOpen(true)}><BookOpen size={16} aria-hidden/><span>本栏说明</span></button>
            </div>
            <div className="portal-module-actions" ref={setCollaborationActions} />
          </div>}
            {blockedLink && page && <section className="portal-notice portal-denied" role="alert">
              <div>所选栏目未开放、未获授权或暂不可用。已返回「{moduleIndex.get(page)?.name}」，未保留原资源地址。
                {message && <p className="pc-error">{message}</p>}</div>
              <button type="button" className="secondary-button" disabled={busy} onClick={() => void connect()}>重新核对权限</button>
              <button type="button" className="text-button" onClick={() => { setBlockedLink(false); content.current?.focus(); }}>返回可访问栏目</button>
            </section>}
            {notice && (
              <div className="portal-notice" role="status">
                <span>{notice}</span>
                <button
                  type="button"
                  className="text-button"
                  aria-label="关闭操作反馈"
                  onClick={() => setNotice("")}
                >
                  关闭
                </button>
              </div>
            )}
            {plugins.error && (
              <div role="alert" className="portal-notice">
                <span>{plugins.error}{plugins.ready && '本次编辑已保留，连接恢复前暂停插件操作。'}</span>
                <button type="button" className="text-button" onClick={() => void refreshOfficialPlugins()}>重试</button>
              </div>
            )}
            {!plugins.ready && !plugins.error && <p className="portal-empty" role="status">正在读取可访问的共享栏目…</p>}
            {plugins.ready && available.length === 0 && (
              <section className="portal-empty">
                <h1>当前访客无可访问栏目</h1>
                <p><bdi>{session.visitor || '共享口令访客'}</bdi> · <bdi>{location.host}</bdi></p>
                <p>主机管理员更新访问范围后，可以在这里重新读取权限。</p>
                <button type="button" className="secondary-button" disabled={busy} onClick={() => void connect()}><RefreshCw size={15}/>重新读取权限</button>
                <button type="button" className="run-button" disabled={busy} onClick={() => void logout(true)}>切换账号</button>
                {message && <p role="alert" className="pc-error">{message}</p>}
              </section>
            )}
            {services.projects.enabled && (!locked || canEditSection(services.projects)) && (
              <WorkspacePane tabOpen={sharedTabs.entries.some(tab => tab.id === 'projects')} id="panel-projects"
                className="portal-page portal-projects-page"
                hidden={page !== "projects"}
              >
                <ProjectCenter visible={page === 'projects'} portal portalSession={session} />
              </WorkspacePane>
            )}
            <PluginWorkspaces page={page} services={services} visitor={session?.visitor} onPrepareHttp={setHttpInitial} portalActions={collaborationActions} />
            {transfer.enabled && <WorkspacePane id="panel-transfer" className="portal-page" hidden={page !== 'transfer'}><CollaborationPage module="transfer" active={page === 'transfer'} edit={canEditSection(transfer)} onPrepareHttp={setHttpInitial} portalActions={collaborationActions} /></WorkspacePane>}
            {services['file-shares'].enabled && <WorkspacePane tabOpen={sharedTabs.entries.some(tab => tab.id === 'file-shares')} id="panel-file-shares" className="portal-page" hidden={page !== 'file-shares'}><PublishedFileShares active={page === 'file-shares'} /></WorkspacePane>}
            {services.nginx.enabled && (
              <WorkspacePane id="panel-nginx"
                className="portal-page"
                hidden={page !== "nginx"}
              >
                <NginxCenter
                  active={page === "nginx"}
                  scrollRoot={scrollRoot}
                />
              </WorkspacePane>
            )}
            {services.jar.enabled && <WorkspacePane id="panel-jar" className="portal-page" hidden={page !== 'jar'}><JarCenter active={page === 'jar'} /></WorkspacePane>}
            {services.monitor.enabled && <WorkspacePane id="panel-monitor" className="portal-page" hidden={page !== 'monitor'}><MonitorCenter active={page === 'monitor'} /></WorkspacePane>}
            {services.logs.enabled && <WorkspacePane id="panel-logs" className="portal-page" hidden={page !== 'logs'}><LogCenter active={page === 'logs'} /></WorkspacePane>}
            {services['lan-hosts'].enabled && <WorkspacePane id="panel-lan-hosts" className="portal-page" hidden={page !== 'lan-hosts'}><LanHosts portal active={page === 'lan-hosts'} onOpenMonitor={id => openWorkspaceLink('monitor', id)} /></WorkspacePane>}
            {network.enabled && <WorkspacePane id="panel-net-diag" className="portal-page" hidden={page !== 'net-diag'}><NetDiagWorkspace active={page === 'net-diag'} canEdit={canEditSection(network)} canControl={workspaceGrantEnabled(network, 'control')} /></WorkspacePane>}
            {services.http.enabled && (
              <WorkspacePane id="panel-http"
                className="portal-page"
                hidden={page !== "http"}
              >
                <HttpWorkbench active={page === 'http'}
                  initial={httpInitial}
                  onNotice={notify}
                  onGenerate={setSource}
                />
              </WorkspacePane>
            )}
            {source !== null && (
              <RequestCode source={source} close={() => setSource(null)} />
            )}
          </WorkspaceFeedback>
        )}
      </div>
    </main>
    {locked && <section className="portal-empty">
      <h1>共享工作台已锁定</h1><p><bdi>{session?.visitor || "共享口令访客"}</bdi> · <bdi>{location.host}</bdi></p>
      <p>以原身份重新登录且权限未变时可继续编辑。切换账号、口令或授权范围会清除草稿和响应。</p>
      <button type="button" className="run-button" onClick={() => setReauth(true)}>重新登录</button>
      <button type="button" className="text-button" onClick={() => void logout()}>退出登录</button>
    </section>}
    {reauth && (
      <Modal title="重新登录共享工作台" closeLabel="关闭重新登录提示" close={() => setReauth(false)} busy={busy}>
        <div className="portal-reauth-context"><strong><bdi>{session?.visitor || '共享口令访客'}</bdi> · <bdi>{location.host}</bdi></strong>
          <p>会话已失效。使用原口令，以同一身份和权限重新登录可继续编辑。</p>
          <p>更换身份、口令或权限会清除当前草稿与响应。</p></div>
        {loginForm}
      </Modal>
    )}
    </>
  );
}
