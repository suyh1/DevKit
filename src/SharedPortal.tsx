import type { HttpDraft } from './http-model';
import WorkspacePane, {
  HttpWorkbench, ProjectCenter, KnowledgeBase, GitWorkspace, TodoLists, NginxCenter, JarCenter, LanHosts, MonitorCenter, LogCenter, DbWorkbench, ContainersWorkspace, CronJobsWorkspace, EnvVaultWorkspace, RunbooksWorkspace, AuditReleaseWorkspace, NetDiagWorkspace, TrafficProxyWorkspace, IncidentBlackboxWorkspace, ProtocolLabWorkspace, FleetRadarWorkspace, CollaborationPage, ProjectArchive, PublishedFileShares
} from './WorkspacePane';
import ConfigStorage from './ConfigStorage';
import AboutDetails from './AboutDetails';
import { TextInput } from './TextControl';
import SegmentedControl from './SegmentedControl';
import { refreshOfficialPlugins, useOfficialPlugins } from './official-plugins';
import { clearPortalPickups } from './publisher-pickups';
import { themeStyles, normalizeThemeStyle } from './themes';
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { SunMoon, LogOut, Copy, Download, Menu, X, Search, ListOrdered, ChevronRight, Info, Code2, Eye, EyeOff, Server, Pin, Clock3, BookOpen } from "lucide-react";
import { workspaceModuleNav } from './ui';
import { defaultPinnedSharedModules, normalizeSharedModuleOrder, sharedGroupFor, sharedModuleGroups, workspaceModules } from './catalog';
import { ProjectReturn, WorkspaceFeedback } from './related-workspaces';
import WorkspaceTabs, { sharedTab, useSharedTabs } from './WorkspaceTabs';
import SharedWorkspaceOrder from './SharedWorkspaceOrder';
import CommandPalette from './CommandPalette';
import NavigationSheet from './NavigationSheet';
import { openWorkspaceLink, parseWorkspaceLink, workspaceHash } from './workspace-links';
import { useConfirmation, useResetOverlays } from "./Confirmation";
import { projectRequest } from "./project-api";
import type { Session } from "./project-api";
import { setRemoteAccess } from "./workspace-remote";
import { emptySharingServices, sharingServices } from "../shared/sharing.mjs";
import type { SharingServices } from "../shared/sharing.mjs";
import { Modal } from "./project-components";
import CodeEditor from "./CodeEditor";
import { httpCode } from "./http-code";
import { copyText } from "./motion-primitives";
import { saveText } from "./files";
import { DisplayModeProvider } from './DisplayMode';
import type { DisplayMode } from './DisplayMode';

const UserGuideModal = lazy(() => import('./UserGuideModal'));
const portalOrder = ['projects', 'git', 'env-vault', 'project-todos', 'audit-release', 'http', 'mock', 'traffic-proxy', 'protocol-lab', 'db-workbench', 'jar', 'nginx', 'containers', 'cron-jobs', 'monitor', 'logs', 'incident-blackbox', 'lan-hosts', 'fleet-radar', 'net-diag', 'relay', 'dev-docs', 'knowledge', 'runbooks', 'transfer', 'project-archive', 'file-shares', 'whiteboard'] as const satisfies readonly Page[];
const modules = portalOrder.map(id => workspaceModules.find(item => item.id === id)!);
type Page = keyof SharingServices;
type Theme = "system" | "light" | "dark";
const hashPage = () => modules.find(module => module.id === parseWorkspaceLink(location.hash)?.page)?.id;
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
  } catch {
    /* Preferences do not prevent access to host data. */
  }
}

function PortalTheme({ mode, setMode, onGuide, onAbout }: { mode: DisplayMode; setMode: (value: DisplayMode) => void; onGuide: () => void; onAbout: () => void }) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      const menu = details.current;
      if (menu?.open && !event.composedPath().includes(menu)) menu.open = false;
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, []);
  const [themeStyle, setThemeStyle] = useState(() => normalizeThemeStyle(preference("devkit:portal-theme-style", "default")));
  useEffect(() => {
    document.documentElement.dataset.themeStyle = themeStyle;
    remember("devkit:portal-theme-style", themeStyle);
  }, [themeStyle]);
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = preference("devkit:portal-theme", "system");
    return ["system", "light", "dark"].includes(saved)
      ? (saved as Theme)
      : "system";
  });
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === "system" ? (media.matches ? "dark" : "light") : theme;
    };
    apply();
    remember("devkit:portal-theme", theme);
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);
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
      <label className="portal-theme">
        主题风格
        <select aria-label="共享页面主题风格" value={themeStyle} onChange={event => setThemeStyle(normalizeThemeStyle(event.target.value))}>
          {themeStyles.map(style => <option key={style.id} value={style.id}>{style.name}</option>)}
        </select>
      </label>
      <div className="choice-field portal-theme">
      <span>明暗主题</span>
      <SegmentedControl label="共享页面主题" value={theme}
        options={[{ value: 'system', label: '跟随系统' }, { value: 'light', label: '浅色主题' }, { value: 'dark', label: '深色主题' }]} onChange={setTheme} />
      </div>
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
  const [style, setStyle] = useState("fetch"),
    [code, setCode] = useState(""),
    [error, setError] = useState(""),
    [feedback, setFeedback] = useState("");
  useEffect(() => {
    let active = true;
    setError("");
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
  return (
    <Modal
      title="生成请求代码"
      closeLabel="关闭请求代码"
      close={close}
      wide
      feedback={feedback}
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
      <footer>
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
            void saveText(code, style === "curl" ? "request.sh" : "request.js")
              .then(setFeedback)
              .catch((error) => setError(String(error)))
          }
        >
          <Download size={14} />
          导出代码
        </button>
      </footer>
    </Modal>
  );
}

export default function SharedPortal() {
  const [mode, setMode] = useState<DisplayMode>(() => preference('devkit:portal-display-mode', 'normal') === 'performance' ? 'performance' : 'normal');
  useEffect(() => remember('devkit:portal-display-mode', mode), [mode]);
  return <DisplayModeProvider mode={mode}><Portal mode={mode} setMode={setMode} /></DisplayModeProvider>;
}

function Portal({ mode, setMode }: { mode: DisplayMode; setMode: (value: DisplayMode) => void }) {
  const plugins = useOfficialPlugins();
  const todosInstalled = plugins.installed.has('project-todos');
  const [order, setOrder] = useState<Page[]>(() => {
    try {
      const saved: unknown = JSON.parse(preference('devkit:portal-order', '[]'));
      return normalizeSharedModuleOrder(saved, portalOrder);
    } catch { return [...portalOrder]; }
  });
  const [pinned, setPinned] = useState<Page[]>(() => {
    try {
      const saved: unknown = JSON.parse(preference('devkit:portal-pinned', 'null'));
      if (Array.isArray(saved)) return [...new Set(saved.filter((id): id is Page => portalOrder.includes(id as Page)))].slice(0, 10);
    } catch { /* fallback */ }
    return [...defaultPinnedSharedModules];
  });
  const [navView, setNavView] = useState<'grouped' | 'custom'>(() => preference('devkit:portal-nav-view', 'grouped') === 'custom' ? 'custom' : 'grouped');
  const [recentPages, setRecentPages] = useState<Page[]>([]);
  const orderedModules = order.map(id => modules.find(module => module.id === id)!);
  const [orderTrigger, setOrderTrigger] = useState<HTMLButtonElement | null>(null);
  const [collaborationActions, setCollaborationActions] = useState<HTMLDivElement | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => {
    const desktop = matchMedia('(min-width:781px)'), resize = () => { if (desktop.matches) setDrawerOpen(false); };
    desktop.addEventListener('change', resize); return () => desktop.removeEventListener('change', resize);
  }, []);
  const [session, setSession] = useState<Session | null>(null),
    [workspaceEpoch, setWorkspaceEpoch] = useState(0),
    [page, setPage] = useState<Page>(
      () =>
        hashPage() || (preference("devkit:portal-page", "projects") as Page),
    );
  const sharedTabs = useSharedTabs();
  const [httpInitial, setHttpInitial] = useState<HttpDraft | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [visitor, setVisitor] = useState(() => preference('devkit:portal-visitor', '')), [password, setPassword] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(true),
    [reauth, setReauth] = useState(false),
    [source, setSource] = useState<string | null>(null);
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
    if (!session?.authenticated) { setSearchOpen(false); return; }
    const key = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.key.toLowerCase() !== 'k' || event.isComposing) return;
      if (document.querySelector('dialog[open]:not(.command-dialog)')) return;
      event.preventDefault();
      setSearchOpen(open => !open);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [session?.authenticated]);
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
    setDrawerOpen(false);
    if (drawerOpen) requestAnimationFrame(() => content.current?.focus({ preventScroll: true }));
    if (content.current) positions.current[page] = content.current.scrollTop;
    if (push && location.hash !== hash) location.hash = hash;
    sharedTabs.open(next, push ? hash : parseWorkspaceLink(location.hash)?.page === next ? location.hash : workspaceHash(next));
    setPage(next);
    setRecentPages(old => [next, ...old.filter(id => id !== next)].slice(0, 6));
    remember("devkit:portal-page", next);
    setNotice("");
    setMessage("");
  }
  function togglePin(id: Page) {
    setPinned(old => {
      const exists = old.includes(id);
      if (!exists && old.length >= 10) { setNotice('最多置顶 10 个常用共享栏目。'); return old; }
      const next = exists ? old.filter(item => item !== id) : [...old, id];
      remember('devkit:portal-pinned', JSON.stringify(next));
      return next;
    });
  }
  function changeNavView(next: 'grouped' | 'custom') {
    setNavView(next);
    remember('devkit:portal-nav-view', next);
  }
  useLayoutEffect(() => {
    if (scrollRoot) scrollRoot.scrollTop = positions.current[page] || 0;
  }, [page, scrollRoot]);
  useLayoutEffect(() => {
    if (!scrollRoot) return;
    const resize = new ResizeObserver(() => {
      scrollRoot.style.setProperty("--portal-content-height", scrollRoot.clientHeight + "px");
    });
    resize.observe(scrollRoot);
    return () => resize.disconnect();
  }, [scrollRoot]);
  useEffect(() => {
    if (!session?.authenticated) return;
    const changed = () => {
      const requested = hashPage(),
        next =
          requested && session.services?.[requested].enabled
            ? requested
            : orderedModules.find((module) => session.services?.[module.id].enabled)
                ?.id;
      if (next) {
        if (next === page && requested === next) { sharedTabs.open(next, location.hash); return; }
        navigate(next, false);
        if (requested !== next) {
          if (requested) setNotice(`目标主机未开放${modules.find(item => item.id === requested)?.name || '所选服务'}。`);
          history.replaceState(null, "", "#" + next);
        }
      }
    };
    window.addEventListener("popstate", changed);
    window.addEventListener("hashchange", changed);
    return () => {
      window.removeEventListener("popstate", changed);
      window.removeEventListener("hashchange", changed);
    };
  }, [session, page, order]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 7000);
    return () => clearTimeout(timer);
  }, [notice]);
  function adopt(value: Session) {
    const normalized = value.authenticated
      ? {
          ...value,
          services:
            sharingServices({ ...value, canEdit: value.role === "editor" }),
        }
      : value;
    const grants = (current: Session) => JSON.stringify(sharingServices({ services: current.services }));
    if (session?.authenticated && (!normalized.authenticated || (session.visitor || '') !== (normalized.visitor || '') || grants(session) !== grants(normalized))) {
      if (!normalized.authenticated || session.visitor !== normalized.visitor) clearPortalPickups();
      if (history.state?.creation) history.replaceState(null, '');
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
    }
    setRemoteAccess(normalized.authenticated ? normalized : null);
    setSession(normalized);
    void refreshOfficialPlugins();
    if (normalized.authenticated) {
      setVisitor(normalized.visitor || '');
      remember('devkit:portal-visitor', normalized.visitor || '');
      const linked = hashPage();
      const requested = linked || page;
      if (linked && !normalized.services?.[linked]?.enabled) setNotice(`目标主机未开放${modules.find(module => module.id === linked)?.name || '所选服务'}。`);
      const next = normalized.services?.[requested]?.enabled
        ? requested
        : orderedModules.find((module) => normalized.services?.[module.id].enabled)
            ?.id;
      if (next) {
        sharedTabs.open(next, linked === next ? location.hash : workspaceHash(next));
        setPage(next);
        if (linked !== next) history.replaceState(null, "", "#" + next);
        remember("devkit:portal-page", next);
      }
    }
  }
  async function connect() {
    setBusy(true);
    setMessage("");
    try {
      if (needsLogout.current) {
        await projectRequest("logout");
        rememberLogout(false);
      }
      adopt(await projectRequest<Session>("session"));
    } catch (error) {
      if (needsLogout.current) adopt({ authenticated: false, role: "viewer" });
      setMessage(connectionMessage(error));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void connect();
  }, []);
  useEffect(() => {
    const expired = () => setReauth(true);
    window.addEventListener("devkit:session-required", expired);
    return () => window.removeEventListener("devkit:session-required", expired);
  }, []);
  async function login(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      adopt(await projectRequest<Session>("login", { visitor, password }));
      setPassword(""); setShowPassword(false);
      setReauth(false);
      rememberLogout(false);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    if (
      !(await confirm({
        title: "退出共享工作台？",
        detail:
          "当前页面的草稿、响应和会话历史会关闭，进行中的 HTTP 请求会取消。",
        confirm: "退出",
        context: "局域网共享",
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
      adopt({ authenticated: false, role: "viewer" });
      setPassword(""); setShowPassword(false);
      setSource(null);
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
  const grants = session?.services || emptySharingServices();
  const services = todosInstalled ? grants : { ...grants, 'project-todos': { enabled: false, edit: false } },
    active = services[page],
    available = orderedModules.filter(module => services[module.id].enabled);
  const openTabs = sharedTabs.entries.filter(entry => services[entry.id].enabled).map(entry =>
    sharedTab(entry, () => navigate(entry.id, true, entry.hash), () => sharedTabs.close(entry.id)));
  const sortAction = available.length > 1 && <button type="button" className="shared-sort-action" aria-haspopup="dialog"
    onClick={event => setOrderTrigger(event.currentTarget)}><ListOrdered size={16} />排序</button>;
  const summary = !active?.enabled
    ? "没有可访问的服务"
    : [
        page === 'git' ? '按仓库授权' : ('edit' in active && active.edit)
          ? "可编辑"
          : { 'dev-docs': '开发文档只读', knowledge: '文档只读', projects: "项目只读", 'project-todos': '清单只读', 'project-archive': '可查看打包任务', 'file-shares': '可下载', transfer: '可复制和下载', mock: '可查看接口', relay: '可查看转发规则', whiteboard: '可查看和导出', nginx: "配置只读", http: "接口定义只读", jar: '实例设置只读', monitor: '监控只读', logs: '日志只读', 'lan-hosts': '主机清单只读', 'db-workbench': '连接档案只读', containers: '容器与编排只读', 'cron-jobs': '定时任务只读', 'env-vault': '环境配置只读', runbooks: '脚本模板只读', 'audit-release': '发布与审计只读', 'net-diag': '网络诊断只读', 'traffic-proxy': '抓包记录只读', 'incident-blackbox': '故障快照只读', 'protocol-lab': '报文流只读', 'fleet-radar': '漂移矩阵只读' }[
              page
            ],
        page === 'project-archive' && services['project-archive'].create ? '可创建打包' : '',
        page === 'project-archive' && services['project-archive'].download ? '可下载成品' : '',
        page === "relay" && services.relay.control ? "可检测和启停转发" : "",
        page === "nginx" && services.nginx.control ? "可管理运行" : "",
        page === 'jar' && services.jar.control ? (services.logs.enabled && services.logs.jar ? '可管理运行与控制台输入' : '可管理运行') : '',
        page === 'monitor' && services.monitor.control ? '可启停与立即检测' : '',
        page === 'db-workbench' && services['db-workbench'].query ? (services['db-workbench'].write ? '可读写查询' : '可只读查询') : '',
        page === 'containers' && services.containers.control ? '可控制容器与编排' : '',
        page === 'cron-jobs' && services['cron-jobs'].control ? '可启停与手动触发' : '',
        page === 'env-vault' && services['env-vault'].reveal ? '可查看明文密钥' : '',
        page === 'runbooks' && services.runbooks.run ? '可在主机执行脚本' : '',
        page === 'net-diag' && services['net-diag'].control ? '可应用 Hosts 与终止进程' : '',
        page === 'traffic-proxy' && services['traffic-proxy'].control ? '可启停代理与清空流量' : '',
        page === 'incident-blackbox' && services['incident-blackbox'].capture ? '可触发一键现场快照' : '',
        page === 'protocol-lab' && services['protocol-lab'].connect ? '可建立实时连接与发送帧' : '',
        page === 'fleet-radar' && services['fleet-radar'].scan ? '可执行多机基线扫描' : '',
        page === 'lan-hosts' && services['lan-hosts'].terminal ? '可使用 SSH / Telnet 终端' : '',
        page === 'lan-hosts' && services['lan-hosts'].rdp ? '可连接远程桌面' : '',
        page === 'lan-hosts' && services['lan-hosts'].files ? '可用 SFTP' : '',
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
  const loginForm = (
    <form className="portal-login-form" onSubmit={(event) => void login(event)}>
      <div className="portal-login-field">
        <div className="portal-login-label">
          <label htmlFor="visitor-login-name">访客名称</label>
          <small id="visitor-login-hint">使用共享口令时可留空</small>
        </div>
        <TextInput id="visitor-login-name" autoComplete="username" aria-describedby="visitor-login-hint"
          maxLength={48} value={visitor} onChange={event => setVisitor(event.target.value)} />
      </div>
      <div className="portal-login-field">
        <label htmlFor="visitor-login-password">访问口令</label>
        <div className="portal-login-secret">
          <TextInput id="visitor-login-password" type={showPassword ? "text" : "password"} autoComplete="current-password"
            aria-describedby={message ? "portal-login-error" : undefined} required value={password} onChange={event => setPassword(event.target.value)} />
          <button type="button" aria-label="显示口令" aria-pressed={showPassword}
            title={showPassword ? "隐藏口令" : "显示口令"} onClick={() => setShowPassword(!showPassword)}>
            {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
          </button>
        </div>
      </div>
      <button type="submit" className="run-button" disabled={busy}>
        {busy ? "正在连接…" : "登录"}
      </button>
      {message && (
        <p role="alert" id="portal-login-error" className="pc-error">
          {message}
        </p>
      )}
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
    <main className={`workspace-portal ${session?.authenticated ? 'portal-authenticated' : 'portal-guest'}`}>
      <header className="portal-bar">
        {session?.authenticated && <button className="portal-menu-button secondary-button" aria-label="打开共享导航" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}><Menu size={18} /></button>}
        {session?.authenticated ? (
          <>
            <span className="portal-workspace-mark" aria-hidden="true"><Code2 size={21} /></span>
            <div className="portal-current">
              <strong><span className="portal-group-crumb">{sharedGroupFor(page).name}</span>{modules.find(item => item.id === page)?.name || '共享工作台'}</strong>
              <small><span title={summary}>{summary}</span>{session.visitor && <span title={session.visitor}>{session.visitor}</span>}</small>
            </div>
          </>
        ) : (
          <div className="portal-login-brand">
            <span className="brand-mark"><Code2 size={22} aria-hidden="true" /></span>
            <span className="brand-word"><strong>DevKit<span>.</span></strong></span>
            <span className="portal-brand-context">共享工作台</span>
          </div>
        )}
        <div className="portal-account">
          {session?.authenticated && <ConfigStorage key={workspaceEpoch} portal canDownload={services.projects.configBackup === true} />}
          {session?.authenticated && <button data-search-capsule className="secondary-button" aria-label="搜索共享资源" onClick={event => { event.currentTarget.focus({ preventScroll: true }); setSearchOpen(true); }}><Search size={16} /></button>}
          <PortalTheme mode={mode} setMode={setMode} onGuide={() => setGuideOpen(true)} onAbout={() => setAboutOpen(true)} />
          {session?.authenticated && (
            <button
              className="text-button portal-logout"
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
            onOpenWorkspace={(id) => navigate(id)}
          />
        </Suspense>
      )}
      {session?.authenticated && <CommandPalette key={`search-${workspaceEpoch}`} open={searchOpen} onClose={() => setSearchOpen(false)} pages={available.map(item => item.id)} />}
      {session?.authenticated && <>
        <aside className="portal-sidebar"><div className="portal-nav-heading"><span className="portal-nav-caption">共享工作台 ({available.length})</span>{sortAction}</div><PortalNavigation modules={available} page={page} navigate={navigate} pinned={pinned} recent={recentPages} view={navView} onViewChange={changeNavView} onTogglePin={togglePin} onManageOrder={event => setOrderTrigger(event.currentTarget)} /><p>共享主机 <strong>{location.host}</strong></p></aside>
        <NavigationSheet open={drawerOpen} close={() => setDrawerOpen(false)}><header><strong>共享工作台 ({available.length})</strong>{sortAction}<button className="secondary-button" aria-label="关闭共享导航" onClick={() => setDrawerOpen(false)}><X size={18} /></button></header><PortalNavigation modules={available} page={page} navigate={navigate} pinned={pinned} recent={recentPages} view={navView} onViewChange={changeNavView} onTogglePin={togglePin} onManageOrder={event => setOrderTrigger(event.currentTarget)} /></NavigationSheet>
        {orderTrigger && <SharedWorkspaceOrder modules={available} defaultModules={modules.filter(item => services[item.id].enabled)} pinned={pinned}
          onClose={() => { setOrderTrigger(null); orderTrigger.focus(); }}
          onSave={(sorted, nextPinned) => {
            let index = 0;
            const next = order.map(id => services[id].enabled ? sorted[index++] : id);
            remember('devkit:portal-order', JSON.stringify(next));
            setOrder(next);
            const hiddenPinned = pinned.filter(id => !services[id].enabled);
            const mergedPinned = [...new Set([...nextPinned, ...hiddenPinned])].slice(0, 10) as Page[];
            remember('devkit:portal-pinned', JSON.stringify(mergedPinned));
            setPinned(mergedPinned);
          }} />}
      </>}
      {session?.authenticated && openTabs.length > 1 && <div className="task-strip portal-tab-strip">
        <WorkspaceTabs items={openTabs} active={page} label="已打开的共享栏目" fallbackFocus={() => content.current} />
      </div>}
      <div key={workspaceEpoch} tabIndex={-1} data-page={page} className={`portal-content ${session?.authenticated && page === 'projects' ? 'portal-projects-content' : ''}`} ref={attachContent}>
        {!session?.authenticated ? (
          <section className="portal-login" aria-labelledby="portal-login-title">
            <div className="portal-login-host">
              <div className="portal-login-art" aria-hidden="true" />
              <div className="portal-host-caption">
                <Server size={20} aria-hidden="true" />
                <div><span>共享主机</span><bdi>{location.host}</bdi></div>
              </div>
            </div>
            <div className="portal-login-body">
              <h1 id="portal-login-title">访客登录</h1>
              <p>输入主机管理员提供的口令。</p>
              {loginForm}
            </div>
          </section>
        ) : (
          <WorkspaceFeedback>
            {active?.enabled && <div className="portal-context-row"><ProjectReturn page={page} /><details className="portal-access">
              <summary>主机与权限 <span>{location.host}</span></summary>
              <p>{summary}。{{
                projects: '从当前浏览器打开入口，检测由共享主机发起。',
                git: '仓库与上游凭据位于共享主机。',
                'dev-docs': 'Linux 手册和自建开发文档保存在共享主机。',
                knowledge: '文档和历史版本保存在共享主机。',
                'project-todos': '清单保存在共享主机。',
                transfer: '文件、文字和链接经共享收件箱传送，受保护内容需输入取件密码。',
                mock: '从共享主机查看模拟接口、调用地址和近期记录。',
                relay: '检测和转发由安装 DevKit 的设备执行。',
                whiteboard: '从共享主机查看白板、截图和全部标注。',
                'project-archive': '按已保存规则筛选项目并打包。',
                'file-shares': '从共享主机下载已发布的文件。',
                'lan-hosts': '连接由共享主机发起，目标地址见各连接。',
                logs: '只读追踪来源，导出能力由主机授权。',
                monitor: '共享主机执行定时检测。',
                jar: '路径和进程属于选中的实例主机。',
                nginx: '配置和运行操作作用于选中的实例主机。',
                http: '由共享主机发送请求；快速请求集合保存在当前浏览器。',
                'db-workbench': '数据库连接凭据仅留在共享主机，只读查询受连接与权限双重保护。',
                containers: '容器与 Compose 编排操作在共享主机执行，保存前自动备份。',
                'cron-jobs': '定时任务由共享主机调度执行并留存历史输出。',
                'env-vault': '环境变量与密钥保存在共享主机，明文查看与导出记录审计。',
                runbooks: '运维脚本模板保存在共享主机，授权后可直接执行并记录结果。',
                'audit-release': '发布单保存在共享主机，审计时间线汇总近期跨模块操作。',
                'net-diag': 'Hosts 与监听端口检测针对共享主机执行，应用前自动备份。',
                'traffic-proxy': '流量代理运行在共享主机，局域网设备接入同一代理端口即可实时共享抓包瀑布。',
                'incident-blackbox': '故障快照保存在共享主机，日志已自动脱敏且绝不采集明文密钥。',
                'protocol-lab': '实时协议连接由共享主机发起，访客可实时围观收发帧与位域解码。',
                'fleet-radar': '基线巡检在共享主机与受控 SSH 目标上执行，环境变量仅对比哈希指纹。',
              }[page]}</p>
            </details><button type="button" className="text-button portal-guide-trigger" aria-haspopup="dialog" onClick={() => setGuideOpen(true)}><BookOpen size={14} aria-hidden="true" /><span>本栏使用说明</span></button><div className="portal-module-actions" ref={setCollaborationActions} /></div>}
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
            {available.length === 0 && (
              <section className="portal-empty">
                <h1>当前访客无可访问栏目</h1>
                <p>请联系主机管理者检查服务开放设置。</p>
              </section>
            )}
            {services.projects.enabled && (
              <WorkspacePane id="panel-projects"
                className="portal-page portal-projects-page"
                hidden={page !== "projects"}
              >
                <ProjectCenter visible={page === 'projects'} portal portalSession={session} />
              </WorkspacePane>
            )}
            {services['dev-docs']?.enabled && <WorkspacePane id="panel-dev-docs" hidden={page !== 'dev-docs'} className="portal-page"><KnowledgeBase active={page === 'dev-docs'} section="dev-docs" portal visitor={session?.visitor || ''} canEdit={services['dev-docs'].edit} /></WorkspacePane>}
            {services.knowledge?.enabled && <WorkspacePane id="panel-knowledge" className="portal-page" hidden={page !== 'knowledge'}><KnowledgeBase active={page === 'knowledge'} portal visitor={session?.visitor || ''} canEdit={services.knowledge.edit} /></WorkspacePane>}
            {services.git.enabled && <WorkspacePane id="panel-git" className="portal-page" hidden={page !== 'git'}><GitWorkspace active={page === 'git'} portal edit={services.git.edit} sync={services.git.sync} /></WorkspacePane>}
            {grants['project-todos'].enabled && <WorkspacePane id="panel-project-todos" className="portal-page" hidden={page !== 'project-todos'}><TodoLists portal active={page === 'project-todos'} canEdit={grants['project-todos'].edit} /></WorkspacePane>}
            {(['transfer', 'mock', 'whiteboard', 'relay'] as const).map(id => services[id]?.enabled && <WorkspacePane id={'panel-' + id} key={id} className="portal-page" hidden={page !== id}><CollaborationPage module={id} active={page === id} edit={services[id].edit} onPrepareHttp={setHttpInitial} portalActions={collaborationActions} /></WorkspacePane>)}
            {services['project-archive'].enabled && <WorkspacePane id="panel-project-archive" className="portal-page" hidden={page !== 'project-archive'}><ProjectArchive active={page === 'project-archive'} access={services['project-archive']} /></WorkspacePane>}
            {services['file-shares'].enabled && <WorkspacePane id="panel-file-shares" className="portal-page" hidden={page !== 'file-shares'}><PublishedFileShares active={page === 'file-shares'} /></WorkspacePane>}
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
            {services['db-workbench'].enabled && <WorkspacePane id="panel-db-workbench" className="portal-page" hidden={page !== 'db-workbench'}><DbWorkbench active={page === 'db-workbench'} canEdit={services['db-workbench'].edit} canQuery={services['db-workbench'].query} canWrite={services['db-workbench'].write} /></WorkspacePane>}
            {services.containers.enabled && <WorkspacePane id="panel-containers" className="portal-page" hidden={page !== 'containers'}><ContainersWorkspace active={page === 'containers'} canEdit={services.containers.edit} canControl={services.containers.control} /></WorkspacePane>}
            {services['cron-jobs'].enabled && <WorkspacePane id="panel-cron-jobs" className="portal-page" hidden={page !== 'cron-jobs'}><CronJobsWorkspace active={page === 'cron-jobs'} canEdit={services['cron-jobs'].edit} canControl={services['cron-jobs'].control} /></WorkspacePane>}
            {services['env-vault'].enabled && <WorkspacePane id="panel-env-vault" className="portal-page" hidden={page !== 'env-vault'}><EnvVaultWorkspace active={page === 'env-vault'} canEdit={services['env-vault'].edit} canReveal={services['env-vault'].reveal} /></WorkspacePane>}
            {services.runbooks.enabled && <WorkspacePane id="panel-runbooks" className="portal-page" hidden={page !== 'runbooks'}><RunbooksWorkspace active={page === 'runbooks'} canEdit={services.runbooks.edit} canRun={services.runbooks.run} /></WorkspacePane>}
            {services['audit-release'].enabled && <WorkspacePane id="panel-audit-release" className="portal-page" hidden={page !== 'audit-release'}><AuditReleaseWorkspace active={page === 'audit-release'} canEdit={services['audit-release'].edit} /></WorkspacePane>}
            {services['net-diag'].enabled && <WorkspacePane id="panel-net-diag" className="portal-page" hidden={page !== 'net-diag'}><NetDiagWorkspace active={page === 'net-diag'} canEdit={services['net-diag'].edit} canControl={services['net-diag'].control} /></WorkspacePane>}
            {services['traffic-proxy'].enabled && <WorkspacePane id="panel-traffic-proxy" className="portal-page" hidden={page !== 'traffic-proxy'}><TrafficProxyWorkspace active={page === 'traffic-proxy'} canEdit={services['traffic-proxy'].edit} canControl={services['traffic-proxy'].control} /></WorkspacePane>}
            {services['incident-blackbox'].enabled && <WorkspacePane id="panel-incident-blackbox" className="portal-page" hidden={page !== 'incident-blackbox'}><IncidentBlackboxWorkspace active={page === 'incident-blackbox'} canEdit={services['incident-blackbox'].edit} canCapture={services['incident-blackbox'].capture} /></WorkspacePane>}
            {services['protocol-lab'].enabled && <WorkspacePane id="panel-protocol-lab" className="portal-page" hidden={page !== 'protocol-lab'}><ProtocolLabWorkspace active={page === 'protocol-lab'} canEdit={services['protocol-lab'].edit} canConnect={services['protocol-lab'].connect} /></WorkspacePane>}
            {services['fleet-radar'].enabled && <WorkspacePane id="panel-fleet-radar" className="portal-page" hidden={page !== 'fleet-radar'}><FleetRadarWorkspace active={page === 'fleet-radar'} canEdit={services['fleet-radar'].edit} canScan={services['fleet-radar'].scan} /></WorkspacePane>}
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
            {reauth && (
              <Modal
                title="重新登录共享工作台"
                closeLabel="关闭重新登录提示"
                close={() => setReauth(false)}
                busy={busy}
              >
                <p>
                  会话已失效。用同一访客和权限重新登录可继续编辑。切换访客或权限后会清除当前草稿与响应。
                </p>
                {loginForm}
              </Modal>
            )}
            {source !== null && (
              <RequestCode source={source} close={() => setSource(null)} />
            )}
          </WorkspaceFeedback>
        )}
      </div>
    </main>
  );
}

function PortalNavigation({ modules, page, navigate, pinned, recent, view, onViewChange, onTogglePin, onManageOrder }: {
  modules: { id: Page; name: string }[];
  page: Page;
  navigate: (page: Page) => void;
  pinned: readonly Page[];
  recent: readonly Page[];
  view: 'grouped' | 'custom';
  onViewChange: (next: 'grouped' | 'custom') => void;
  onTogglePin: (id: Page) => void;
  onManageOrder: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const [filter, setFilter] = useState('');
  const q = filter.trim().toLowerCase();
  const visible = q
    ? modules.filter(m => `${m.name} ${m.id} ${sharedGroupFor(m.id).name} ${workspaceModuleNav[m.id].hint}`.toLowerCase().includes(q))
    : modules;
  const pinnedItems = pinned
    .map(id => modules.find(m => m.id === id))
    .filter((m): m is { id: Page; name: string } => !!m);
  const recentItems = recent
    .filter(id => id !== page && !pinned.includes(id))
    .map(id => modules.find(m => m.id === id))
    .filter((m): m is { id: Page; name: string } => !!m)
    .slice(0, 3);

  const renderItem = (module: { id: Page; name: string }) => {
    const { Icon } = workspaceModuleNav[module.id];
    const isPinned = pinned.includes(module.id);
    return <div key={module.id} className="portal-nav-row">
      <button aria-current={page === module.id ? 'page' : undefined} title={module.name} onClick={() => navigate(module.id)}>
        <Icon size={15} /><span>{module.name}</span>
      </button>
      <button type="button" className={`portal-nav-pin ${isPinned ? 'is-pinned' : ''}`} title={isPinned ? '取消置顶' : '置顶到常用区'}
        aria-label={`${isPinned ? '取消置顶' : '置顶'}${module.name}`} aria-pressed={isPinned} onClick={() => onTogglePin(module.id)}>
        <Pin size={12} fill={isPinned ? 'currentColor' : 'none'} />
      </button>
    </div>;
  };

  return <nav className="portal-navigation" aria-label="共享模块">
    {modules.length >= 6 && (
      <div className="portal-nav-tools">
        <div className="shared-panel-search">
          <Search size={13} aria-hidden="true" />
          <input type="search" value={filter} onChange={e => setFilter(e.target.value)} placeholder="搜索栏目或分组…" aria-label="筛选共享栏目" />
        </div>
        {!q && (
          <SegmentedControl label="共享栏目展示方式" value={view}
            options={[{ value: 'grouped', label: '按分组' }, { value: 'custom', label: '自定义' }]}
            onChange={v => onViewChange(v as 'grouped' | 'custom')} />
        )}
      </div>
    )}
    {!q && modules.length >= 4 && (
      <section className="portal-pinned-section" aria-label="常用置顶栏目">
        <div className="shared-section-head">
          <span className="shared-section-title">
            <Pin size={12} fill="currentColor" aria-hidden="true" />
            <span>常用置顶</span>
            <span className="shared-section-badge">{pinnedItems.length}</span>
          </span>
          {modules.length > 1 && <button type="button" className="shared-section-action" aria-haspopup="dialog" onClick={onManageOrder}>管理</button>}
        </div>
        {pinnedItems.length ? (
          <div className="portal-pinned-list">
            {pinnedItems.map(item => {
              const { Icon } = workspaceModuleNav[item.id];
              return <button key={item.id} className="portal-pinned-btn" aria-current={page === item.id ? 'page' : undefined} title={item.name} onClick={() => navigate(item.id)}>
                <span className="shared-pinned-icon"><Icon size={14} /></span>
                <span className="portal-pinned-name">{item.name}</span>
              </button>;
            })}
          </div>
        ) : (
          <p className="shared-pinned-empty">点击下方栏目的图钉可置顶常用项。</p>
        )}
      </section>
    )}
    {!q && recentItems.length > 0 && modules.length >= 6 && (
      <div className="shared-recent-block">
        <div className="shared-section-head">
          <span className="shared-section-title"><Clock3 size={12} aria-hidden="true" /><span>最近访问</span></span>
        </div>
        <div className="shared-chip-grid">
          {recentItems.map(item => {
            const { Icon } = workspaceModuleNav[item.id];
            return <button key={item.id} className="shared-chip" onClick={() => navigate(item.id)}>
              <Icon size={12} /><span>{item.name}</span>
            </button>;
          })}
        </div>
      </div>
    )}
    {!visible.length ? <p className="category-filter-empty">没有匹配的共享栏目{filter && <button type="button" className="text-button" onClick={() => setFilter('')}>清除筛选</button>}</p>
      : (view === 'grouped' && !q && modules.length >= 6) ? (
        sharedModuleGroups.map(group => {
          const items = visible.filter(m => (group.ids as readonly string[]).includes(m.id));
          if (!items.length) return null;
          return <details key={group.id} className="portal-nav-group" open>
            <summary>
              <span className="shared-group-title"><span className="shared-group-dot" aria-hidden="true" /><span>{group.name}</span></span>
              <span className="shared-group-meta"><small>{items.length}</small><ChevronRight size={12} className="shared-group-chevron" aria-hidden="true" /></span>
            </summary>
            <div className="portal-nav-group-items">{items.map(renderItem)}</div>
          </details>;
        })
      ) : visible.map(renderItem)}
  </nav>;
}
