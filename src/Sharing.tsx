import { useConfirmation } from './Confirmation';
import { useOfficialPlugins } from './official-plugins';
import type { PluginRegistry } from '../shared/workspace-plugins.mjs';
import FloatingDetails from './FloatingDetails';
import { TextInput } from './TextControl';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { Radio, RefreshCw, CheckCheck, Shield, Sparkles, RotateCcw, Search, ChevronDown } from "lucide-react";
import { isProjectDesktop, projectRequest } from "./project-api";
import type { Sharing, SharingAudit } from "./project-api";
import SharingVisitors from './SharingVisitors';
import { SharingContext, useSharingStatus } from './sharing-status';
import SegmentedControl from './SegmentedControl';
import { allowPreset, sameVisitor, sharingChanges, visitorProblem, type SharingService } from './sharing-grants';
export { sharingChanges } from './sharing-grants';
import { emptySharingServices } from "../shared/sharing.mjs";
import type { SharingServices } from "../shared/sharing.mjs";
import { Modal, Field } from "./project-components";
import { MotionButton, MotionPresence } from "./Motion";
import { copyText } from "./motion-primitives";
import "./sharing.css";
import { auditAction, auditOutcome } from './audit-labels';

const opsReadLabels: Record<string,string> = { 'net-diag':'Hosts 方案和监听端口' };

const builtinEdit = (label: string, detail: string) => ({ key: 'edit', label, detail } as const);

const servicesCatalog = ({ sessions,protocolGrants }: PluginRegistry) => {
  const supported=(kind:string,name:string)=>[name,...Object.values(sessions ?? {}).filter(p=>p.kind===kind && p.grants).map(p=>p.name)].join(' / ');
  return [
  {
    id: "projects",
    name: "项目中心",
    description: "项目入口、环境档案与方案对比",
    permissions: [
      builtinEdit("编辑项目与档案", "允许新增、修改、删除、导入及备份恢复"),
      { key: "configBackup", label: "下载工作台配置备份", detail: "整包包含所有工作台配置、访问凭据和密钥，仅授予可信的备份人员" },
      { key: "probe", label: "检测项目入口", detail: "允许由主机探测项目地址的可达性" },
    ],
  },
  {
    id: 'file-shares',
    name: '本机文件共享管理',
    description: '浏览和下载主机已发布的共享。获准使用 SFTP 时也可从共享上传到目标',
    permissions: [],
  },
  {
    id: 'transfer',
    name: '局域网快传',
    description: '文件与文字互传',
    permissions: [builtinEdit('发送与移除', '可向共享收件箱发送内容，也可从所有设备的收件箱移除条目。')],
  },
  {
    id: "nginx",
    name: "Nginx 配置",
    description: "主机实例、配置文件、日志与备份",
    permissions: [
      builtinEdit("编辑配置与实例", "允许填写主机路径、创建和保存文件、维护实例"),
      { key: "control", label: "运行管理", detail: "允许主机程序检测、配置检查、启动、停止和重载" },
    ],
  },
  {
    id: 'jar',
    name: '服务管理',
    description: '主机服务、日志和共享控制台',
    permissions: [
      { key: 'backend', label: '包含 npm、可执行程序与解释器脚本', detail: '允许查看这些服务，并按已有编辑与运行授权操作' },
      builtinEdit('编辑服务与配置文件', '允许维护实例、启动参数、环境档案以及工作目录配置文件和备份'),
      { key: 'control', label: '运行管理与控制台输入', detail: '允许启停服务、控制台输入、系统自启和 Java 检测，有编辑权限时还可检测 Node.js 与 npm' },
    ],
  },
  {
    id: "http",
    name: "HTTP 调试",
    description: "接口项目、文档与环境",
    permissions: [
      builtinEdit("编辑接口项目", "允许保存、导入及恢复主机上的接口定义和环境"),
      { key: "send", label: "发送调试请求", detail: "允许从主机发送 HTTP(S) 请求及取消自己的请求" },
    ],
  },
  {
    id: 'monitor',
    name: '监控中心',
    description: '主机定时检测、状态趋势与故障恢复记录',
    permissions: [
      builtinEdit('编辑监控配置', '允许维护暂停的监控与关联来源；修改运行中的配置还需运行权限'),
      { key: 'control', label: '启停与立即检测', detail: '允许启用、暂停、立即检测；不控制被监控的应用进程' },
    ],
  },
  {
    id: 'logs',
    name: '日志中心',
    description: '已登记的文件日志、控制台输出与多窗对照',
    permissions: [
      { key: 'jar', label: '读取服务日志与控制台输出', detail: '用于日志中心和服务管理页面，可读取文件日志及内存输出。控制台输入另需运行权限。' },
      { key: 'nginx', label: '读取 Nginx 日志', detail: '用于日志中心和 Nginx 页面，可读取实例配置中登记的文件日志。' },
      { key: 'export', label: '导出日志', detail: '允许导出已授权来源的有界近期内容，不修改原文件' },
      { key: 'raw', label: '允许读取原始日志', detail: '访客可在日志中心主动关闭主机脱敏，原始内容可能包含凭据' },
    ],
  },
  {
    id: 'lan-hosts',
    name: '远程主机与终端',
    description: '主机清单、连接档案和远程会话',
    permissions: [
      builtinEdit('管理主机档案', '添加、编辑、移除、置顶和导入主机。可提交连接凭据，已保存的凭据留在共享主机。'),
      { key: 'diagnose', label: '测试与诊断连接', detail: '验证目标地址、端口和已保存的登录。确认或重置 SSH 指纹还需管理主机档案权限。' },
      { key:'terminal',label:'使用 '+supported('terminal','SSH')+' 终端',detail:'打开已登记的终端会话。SSH 目标需先确认指纹。' },
      { key:'files',label:supported('files','SFTP')+' 文件',detail:'配合终端权限浏览、上传和下载远程文件。' },
      { key: 'discover', label: '发现主机', detail: '从共享主机选定的网卡检测直连网段。' },
      { key: 'wake', label: '网络唤醒', detail: '从共享主机唤醒配置了 MAC 地址的设备。' },
      ...Object.values(protocolGrants ?? {}).map(grant => ({ ...grant, extension:true })),
    ],
  },
  {
    id: 'net-diag',
    name: 'Hosts 与端口进程管理',
    description: 'Hosts 多方案切换与实时监听端口占用排查',
    permissions: [
      builtinEdit('维护 Hosts 方案', '新增、编辑、切换或删除 Hosts 映射方案草稿。'),
      { key: 'control', label: '应用系统 Hosts 与终止端口进程', detail: '允许写入主机系统 hosts 文件（自动备份）或终止占用端口的进程。' },
    ],
  },
] as const;
};

type ServiceId = string;
type SharingPage = 'settings' | 'services' | 'visitors';

const collaborationPresetIds = new Set<ServiceId>(['projects','file-shares','transfer','http']);
const inCollaboration = (item:SharingService) => item.collaborationPreset ?? collaborationPresetIds.has(item.id);
const safeEditKeys = new Set(['edit', 'probe', 'send', 'jar', 'nginx', 'export', 'diagnose']);

type SharingPreset = 'readonly' | 'collab' | 'edit' | 'full';

function buildAllServices(mode: SharingPreset, serviceCatalog: readonly SharingService[], current?: SharingServices): SharingServices {
  const next = emptySharingServices(serviceCatalog);
  const hasEnabled = serviceCatalog.some(({ id }) => current?.[id]?.enabled);
  for (const service of serviceCatalog) {
    const target = next[service.id] as unknown as Record<string, boolean>;
    if (mode === 'readonly') {
      target.enabled = true;
    } else if (mode === 'collab') {
      if (inCollaboration(service)) {
        target.enabled = true;
        for (const perm of service.permissions) {
          if (perm.extension ? allowPreset(perm) && perm.presets?.includes(mode) : ['edit','probe','send'].includes(perm.key)) target[perm.key] = true;
        }
      }
    } else if (mode === 'edit') {
      const keep = hasEnabled ? current?.[service.id]?.enabled === true : true;
      target.enabled = keep;
      if (keep) {
        for (const perm of service.permissions) {
          if (perm.extension ? allowPreset(perm) && perm.presets?.includes(mode) : safeEditKeys.has(perm.key)) target[perm.key] = true;
        }
      }
    } else if (mode === 'full') {
      target.enabled = true;
      for (const perm of service.permissions) target[perm.key] = allowPreset(perm,true);
    }
  }
  return next;
}

const StartupErrorContext = createContext<string | undefined>(undefined);
export const useSharingStartupError = () => useContext(StartupErrorContext);

export function SharingProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Sharing | null>(null),
    [error, setError] = useState(""),
    [opened, setOpened] = useState(false);
  const generation = useRef(0),
    alive = useRef(true);
  const publish = useCallback((value: Sharing) => {
    setStatus(current => current && JSON.stringify(current) === JSON.stringify(value) ? current : value);
    setError("");
  }, []);
  const accept = useCallback((value: Sharing) => {
    generation.current++;
    if (alive.current) publish(value);
  }, [publish]);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      const value = await projectRequest<Sharing>("sharing");
      if (alive.current && request === generation.current) publish(value);
      return value;
    } catch (failure) {
      if (alive.current && request === generation.current)
        setError((failure as Error).message);
      throw failure;
    }
  }, [publish]);
  useEffect(() => {
    alive.current = true;
    if (!isProjectDesktop()) return;
    let polling = false;
    const update = () => {
      if (document.hidden || polling) return;
      polling = true;
      void refresh().catch(() => {}).finally(() => { polling = false; });
    };
    update();
    const timer = setInterval(update, 5000);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      alive.current = false;
      generation.current++;
      clearInterval(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [refresh]);
  const value = useMemo(() => ({ status, error, open: () => setOpened(true) }), [status, error]);
  return (
    <SharingContext.Provider value={value}>
      <StartupErrorContext.Provider value={status?.startupError}>{children}</StartupErrorContext.Provider>
      <MotionPresence kind="dialog" present={opened}>
        {opened && (
          <SharingPanel
            close={() => setOpened(false)}
            refresh={refresh}
            accept={accept}
          />
        )}
      </MotionPresence>
    </SharingContext.Provider>
  );
}

export function SharingButton() {
  const context = useContext(SharingContext);
  if (!context || !isProjectDesktop()) return null;
  const { status, error, open } = context;
  const state = error || status?.startupError
    ? "unknown"
    : !status
      ? "loading"
      : status.running
        ? "running"
        : "stopped";
  const description = error
    ? "共享状态读取失败"
    : !status
      ? "正在读取共享状态"
      : status.running
        ? `共享中 · 端口 ${status.port}`
        : status.startupError ? "自动启动失败" : "共享未开启";
  return (
    <button
      type="button"
      className="global-sharing-button"
      data-sharing-state={state}
      aria-label={`局域网共享：${description}`}
      aria-haspopup="dialog"
      title={`局域网共享 · ${description}${status?.running ? "\n" + status.addresses.join("\n") : ""}`}
      onClick={open}
    >
      <Radio size={15} />
      <span>局域网共享</span>
      <small>{status?.running && !error ? <>运行中<bdi> · {status.port}</bdi></> : error ? '状态未知' : !status ? '读取中' : status.startupError ? '启动失败' : '未开启'}</small>
      <i aria-hidden="true" />
    </button>
  );
}

export function registeredSharingServices(registry: PluginRegistry) {
  const serviceCatalog: SharingService[] = servicesCatalog(registry).filter(({id}) =>
    Object.hasOwn(registry.workspaces,id) && !registry.sharing?.[id]);
  for (const item of Object.values(registry.sharing ?? {})) {
    if (Object.hasOwn(registry.workspaces,item.id))
      serviceCatalog.push({...item,id:item.id as ServiceId, permissions:item.permissions.map(p=>({...p,extension:true}))});
  }
  // Old signed workspaces without localized grants can only edit fields
  // already recognized by the settings schema. Never infer new privileges.
  const known = emptySharingServices(registry.sharing);
  for (const id of Object.keys(registry.workspaces) as ServiceId[]) {
    if (!Object.hasOwn(known,id) || serviceCatalog.some(s=>s.id===id)) continue;
    serviceCatalog.push({id,name:id,description:'请更新插件以查看权限说明。',readLabel:'该栏目提供的内容',
      permissions:Object.keys(known[id]).filter(k=>k!=='enabled').map(key=>({
        key,label:key,detail:'旧版插件未提供此权限的说明。',extension:true
      }))});
  }
  // Changing the visible services must not overwrite grants for disabled plugins.
  function applyAvailable(current: SharingServices, next: SharingServices): SharingServices {
    return { ...current, ...Object.fromEntries(serviceCatalog.map(({ id, permissions }) => {
      const updates = (next[id] ?? {enabled:false}) as Record<string, boolean>;
      const grant: SharingServices[string] = { ...current[id], enabled: updates.enabled };
      for (const perm of permissions) grant[perm.key] = allowPreset(perm,true) && updates[perm.key] === true;
      return [id, grant];
    })) };
  }
  return { serviceCatalog, applyAvailable,
    preset:(mode:SharingPreset, current?:SharingServices) => buildAllServices(mode,serviceCatalog,current) };
}

function SharingPanel({
  close,
  refresh,
  accept,
}: {
  close: () => void;
  refresh: () => Promise<Sharing>;
  accept: (value: Sharing) => void;
}) {
  const { registry } = useOfficialPlugins();
  const { serviceCatalog, applyAvailable, preset } = useMemo(() => registeredSharingServices(registry), [registry]);
  const published = useSharingStatus();
  const confirmChanges = useConfirmation();
  const [draft, updateDraft] = useState<Sharing | null>(null),
    [password, setPassword] = useState(""),
    [busy, setBusy] = useState(true);
  const [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [audit, setAudit] = useState<SharingAudit[] | null>(null);
  const [auditError, setAuditError] = useState('');
  const [page, setPage] = useState<SharingPage>('settings');
  const [visitorIssue, setVisitorIssue] = useState<ReturnType<typeof visitorProblem>>();
  const [baseline, setBaseline] = useState<Sharing | null>(null);
  function setDraft(next: Parameters<typeof updateDraft>[0]) {
    setMessage('');
    setError('');
    updateDraft(next);
  }
  const body = useRef<HTMLDivElement>(null);
  const fromVisitor = useRef<{ name: string; target: Element | null; empty: boolean } | null>(null);
  const scrollPositions = useRef<Record<SharingPage, number>>({ settings: 0, services: 0, visitors: 0 });
  function switchPage(next: SharingPage) {
    if (page === next) return;
    scrollPositions.current[page] = body.current?.scrollTop || 0;
    const previous = fromVisitor.current;
    if (next !== 'services') fromVisitor.current = null;
    setPage(next);
    requestAnimationFrame(() => {
      if (body.current) body.current.scrollTop = scrollPositions.current[next];
      if (previous && next === 'visitors') {
        const target = previous.target;
        const grant = previous.empty &&
          body.current?.querySelector<HTMLInputElement>('.sharing-visitor-service input');
        if (grant) {
          grant.focus();
          grant.closest('.sharing-visitor-service')?.scrollIntoView({ block: 'nearest' });
        } else if (target instanceof HTMLElement && target.offsetWidth) target.focus();
        else body.current?.querySelector<HTMLInputElement>('[aria-label=筛选访客栏目]')?.focus();
      }
    });
  }
  async function loadAudit() {
    setAudit(null); setAuditError('');
    try { setAudit(await projectRequest<SharingAudit[]>('sharing-audit')); }
    catch (error) { setAuditError((error as Error).message); }
  }
  const [serviceFilter, setServiceFilter] = useState('');
  const [onlyEnabled, setOnlyEnabled] = useState(false);
  const [showPresets, setShowPresets] = useState(false);
  const [collapsedServices, setCollapsedServices] = useState<Record<string, boolean>>({});
  const locked = useRef(false);
  const panel = useRef<HTMLDivElement>(null),
    ready = draft !== null;
  useEffect(() => {
    if (ready)
      panel.current?.querySelector<HTMLSelectElement>("select")?.focus();
  }, [ready]);
  const fieldsFor = (value: Sharing, secret = '') => ({
    host: value.host, port: value.port, services: value.services, autoStart: value.autoStart,
    password: value.allowDefault === false ? '' : secret, allowDefault: value.allowDefault !== false,
    visitors: value.visitors, tls: value.tls,
  });
  const fields = draft && fieldsFor(draft, password);
  const visitorsChanged = useMemo(() => (draft?.visitors?.length ?? 0) !== (baseline?.visitors?.length ?? 0) ||
    !!draft?.visitors?.some((row, i) => !sameVisitor(row, baseline?.visitors?.[i])), [draft?.visitors, baseline?.visitors]);
  const dirty = !!(fields && baseline && (visitorsChanged ||
    JSON.stringify({ ...fields, visitors: undefined }) !== JSON.stringify({ ...fieldsFor(baseline), visitors: undefined })));
  function savedDraft(value: Sharing) {
    setDraft(value);
    setBaseline(value);
    setPassword('');
    setVisitorIssue(undefined);
  }
  useEffect(() => {
    let active = true;
    void refresh()
      .then((value) => {
        if (active) {
          savedDraft(value);
        }
      })
      .catch((error) => {
        if (active) setError(error.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [refresh]);

  async function apply(action: 'start' | 'stop' | 'save-sharing-stopped') {
    if (locked.current || !draft) return;
    setError('');
    setMessage('');
    if (action !== 'stop') {
      const issue = visitorProblem(draft.visitors || []);
      setVisitorIssue(issue);
      if (issue) { switchPage('visitors'); return; }
      const offline = action === 'save-sharing-stopped' && (!draft.autoStart || !canPublish);
      const invalid = panel.current?.querySelector<HTMLInputElement>(offline && !password
        ? '.sharing-settings input:invalid:not([data-default-password])' : '.sharing-settings input:invalid');
      if (invalid) {
        switchPage('settings');
        const details = invalid.closest('details');
        if (details) details.open = true;
        const label = invalid.closest('label')?.querySelector('span')?.textContent || '共享设置';
        setError(label + ' · ' + invalid.validationMessage);
        requestAnimationFrame(() => invalid.focus());
        return;
      }
    }
    locked.current = true;
    setBusy(true);
    try {
      const payload = action === 'save-sharing-stopped' && !canPublish ? { ...fields, autoStart: false } : fields;
      const value = await projectRequest<Sharing>(action, action === 'stop' ? undefined : payload);
      accept(value);
      if (action === 'stop' && dirty) {
        // Emergency stop must work even with incomplete fields. Keep unsaved edits for retry.
        setBaseline(value);
        setDraft({ ...draft, running: false, addresses: [], autoStart: false });
        setMessage('共享已停止，草稿仍待保存。');
      } else {
        savedDraft(value);
        setMessage(action === 'stop' ? '共享已停止，自动启动已关闭。'
          : action === 'save-sharing-stopped' ? value.autoStart ? '设置已保存，下次启动时自动开启共享。' : '设置已保存，共享和自动启动均已关闭。'
          : draft.running ? '共享设置已应用。' : '工作台共享已启动。');
      }
    } catch (failure) {
      setError((failure as Error).message);
      try {
        const value = await refresh();
        updateDraft(current => current && { ...current, running: value.running, addresses: value.addresses });
        if (value.running) setError('设置未应用，原权限仍然有效。' + (failure as Error).message);
        else if (action === 'stop') setError('共享已停止，自动启动设置未能保存。' + (failure as Error).message);
      } catch {}
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const enabledCount = draft ? serviceCatalog.filter(s => draft.services[s.id]?.enabled).length : 0;
  const canPublish = !!draft && enabledCount > 0 && (draft.allowDefault !== false ||
    !!draft.visitors?.some(visitor => serviceCatalog.some(({ id }) => draft.services[id]?.enabled && visitor.services[id]?.enabled)));
  const stopOnSave = !!draft?.running && !canPublish;
  const grantedPermCount = draft ? serviceCatalog.reduce((sum, service) => {
    const policy = draft.services[service.id] as unknown as Record<string, boolean>;
    if (!policy?.enabled) return sum;
    return sum + service.permissions.filter(p => policy[p.key]).length;
  }, 0) : 0;
  const normalizedFilter = serviceFilter.trim().toLowerCase();
  const searchable = useMemo(() => new Map(serviceCatalog.map(service => [
    service.id, [service.name, service.description, ...service.permissions.flatMap(p => [p.label, p.detail])].join(' ').toLowerCase(),
  ])), [serviceCatalog]);
  const visibleServices = serviceCatalog.filter(service => {
    if (onlyEnabled && draft && !draft.services[service.id]?.enabled) return false;
    if (!normalizedFilter) return true;
    return searchable.get(service.id)?.includes(normalizedFilter);
  });
  const anyExpanded = draft ? serviceCatalog.some(s => draft.services[s.id]?.enabled && collapsedServices[s.id] === false) : false;

  function applyPreset(mode: SharingPreset) {
    applyBatchServices(preset(mode, draft?.services), true);
  }
  async function applyBatchServices(next: SharingServices, collapseAll = false) {
    if (!draft) return;
    const services = applyAvailable(draft.services, next);
    const changes = sharingChanges(serviceCatalog, draft.services, services);
    const shown = new Set(visibleServices.map(service => service.id));
    if (changes.length && !await confirmChanges({
      title: '将批量授权变更写入草稿？',
      detail: <div className="sharing-changes">
        共 {changes.length} 个栏目有变化，其中 {changes.filter(row => !shown.has(row.id)).length} 个不在筛选结果中。保存共享设置后才会生效。
        <ul>{changes.map(row => <li key={row.id}><strong>{row.name}</strong>
          {!!row.added.length && <div className="sharing-add">新增 {row.added.join('、')}</div>}
          {!!row.removed.length && <div className="sharing-revoke">撤销 {row.removed.join('、')}</div>}
        </li>)}</ul>
      </div>,
      confirm: '更新草稿',
    })) return;
    setDraft(current => current?.services === draft.services ? { ...current, services } : current);
    if (collapseAll) {
      setCollapsedServices({});
    }
  }

  function keepEnabledReadonly() {
    if (!draft) return;
    const next = emptySharingServices(serviceCatalog);
    for (const service of serviceCatalog) {
      if (draft.services[service.id]?.enabled) next[service.id].enabled = true;
    }
    applyBatchServices(next);
  }

  function setServiceAllPermissions(serviceId: ServiceId, granted: boolean) {
    if (!draft) return;
    const service = serviceCatalog.find(s => s.id === serviceId)!;
    const updated = { ...draft.services[serviceId] } as unknown as Record<string, boolean>;
    updated.enabled = true;
    for (const perm of service.permissions) updated[perm.key] = granted && allowPreset(perm,true);
    setDraft({
      ...draft,
      services: {
        ...draft.services,
        [serviceId]: updated,
      } as SharingServices,
    });
  }

  return (
    <div className="sharing-panel" data-page={page} ref={panel}>
      <Modal
        title="局域网共享"
        closeLabel="关闭共享设置"
        close={close}
        busy={busy}
        draft={dirty}
        feedback={message}
      >
        <form className="pc-modal-frame" noValidate onSubmit={event => {
          event.preventDefault();
          if (canPublish) void apply('start');
        }}>
          {draft && <SegmentedControl<SharingPage> className="sharing-pages" label="共享管理" value={page}
            onChange={switchPage} options={[
              { value: 'settings', label: '共享设置' },
              { value: 'services', label: '开放栏目', content: <>开放栏目<small>{enabledCount}</small></> },
              { value: 'visitors', label: '访客权限', content: <>访客权限<small>{draft.visitors?.length || 0}</small></> },
            ]} />}
          <div className="pc-modal-body" ref={body}>
            {!draft ? (
              <>
                <p role="status">
                  {busy ? "正在读取共享设置…" : "无法读取共享设置。请重试。"}
                </p>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    setError("");
                    void refresh()
                      .then(savedDraft)
                      .catch((error) => setError(error.message))
                      .finally(() => setBusy(false));
                  }}
                >
                  <RefreshCw size={14} />
                  重试
                </button>
              </>
            ) : (
              <>
                <div className="sharing-settings" hidden={page !== 'settings'}>
                  <div className="pc-sharing-state" data-running={draft.running}>
                    <strong>{draft.running ? "共享正在运行" : "共享已停止"}</strong>
                    {draft.addresses.map((url) => (
                      <div key={url}>
                        <code>{url}</code>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() =>
                            void copyText(url)
                              .then(() => setMessage("共享地址已复制。"))
                              .catch((error) => setError(String(error)))
                          }
                        >
                          复制地址
                        </button>
                      </div>
                    ))}
                    {!draft.running && <small>开启后显示可供访客访问的地址。</small>}
                    <small>数据目录 <code>{draft.directory}</code></small>
                  </div>
                  <fieldset disabled={busy} className="sharing-fields">
                    <div className="pc-form-grid">
                      <Field label="监听范围">
                        <select
                          value={draft.host}
                          onChange={(event) =>
                            setDraft({ ...draft, host: event.target.value })
                          }
                        >
                          <option value="0.0.0.0">局域网（所有 IPv4 网卡）</option>
                          <option value="127.0.0.1">仅本机（用于测试）</option>
                        </select>
                      </Field>
                      <Field label="端口">
                        <input
                          type="number"
                          required
                          min={1}
                          max={65535}
                          value={draft.port}
                          onChange={(event) =>
                            setDraft({ ...draft, port: Number(event.target.value) })
                          }
                        />
                      </Field>
                    </div>
                    <label><input role="switch" className="liquid-toggle" type="checkbox" checked={draft.allowDefault !== false} onChange={event => {
                      if (!event.target.checked) setPassword('');
                      setDraft({ ...draft, allowDefault: event.target.checked });
                    }} />允许使用通用共享口令</label>
                    {draft.allowDefault !== false && <Field
                      label={
                        draft.hasPassword
                          ? "更换访问口令（留空保留）"
                          : "首次访问口令（至少 8 位）"
                      }
                    >
                      <TextInput
                        type="password"
                        data-default-password
                        autoComplete="new-password"
                        required={!draft.hasPassword}
                        minLength={8}
                        maxLength={128}
                        value={password}
                        onChange={(event) => { setMessage(''); setError(''); setPassword(event.target.value); }}
                      />
                    </Field>}
                    <details className="sharing-production">
                      <summary>HTTPS 与证书</summary>
                      <label><input role="switch" className="liquid-toggle" type="checkbox" checked={!!draft.tls} onChange={event => setDraft({ ...draft, tls: event.target.checked ? { cert: '', key: '', hostname: '' } : null })} />使用 HTTPS</label>
                      {draft.tls && <div className="pc-form-grid">
                        <Field label="PEM 证书绝对路径"><TextInput required value={draft.tls.cert} onChange={event => setDraft({ ...draft, tls: { ...draft.tls!, cert: event.target.value } })} /></Field>
                        <Field label="PEM 私钥绝对路径"><TextInput required value={draft.tls.key} onChange={event => setDraft({ ...draft, tls: { ...draft.tls!, key: event.target.value } })} /></Field>
                        <Field label="证书对应域名或 IPv4"><TextInput placeholder="留空时使用主机 IP" value={draft.tls.hostname} onChange={event => setDraft({ ...draft, tls: { ...draft.tls!, hostname: event.target.value } })} /></Field>
                      </div>}
                    </details>
                    <FloatingDetails className="sharing-production" onToggle={event => {
                      if (!event.currentTarget.open) return;
                      void loadAudit();
                    }}><summary>访问记录</summary>
                      {auditError ? <p role="alert">{auditError} <button type="button" className="text-button" onClick={() => void loadAudit()}>重新读取</button></p>
                        : audit ? <ul className="sharing-audit">{audit.map((item, index) => <li key={index}>
                          <time>{new Date(item.at).toLocaleString()}</time>
                          <span>{item.visitor || '通用口令'}</span>
                          <span>{auditAction(item.action)}</span>
                          <strong>{auditOutcome(item.outcome)}</strong>
                        </li>)}</ul>
                        : <p>正在读取审计记录…</p>}
                      {audit?.length === 0 && <p>暂无访问记录。</p>}
                    </FloatingDetails>
                    <label className="pc-check">
                      <input
                        role="switch" className="liquid-toggle" type="checkbox"
                        checked={draft.autoStart}
                        onChange={(event) =>
                          setDraft({ ...draft, autoStart: event.target.checked })
                        }
                      />
                      下次启动 DevKit 时自动开启共享
                    </label>
                  </fieldset>
                  <p className="pc-hint">
                    {draft.tls ? '已配置 HTTPS，请使用客户端信任且名称匹配的证书。' : 'HTTP 使用明文连接，仅用于可信局域网。'}系统防火墙需允许所选端口入站。
                  </p>

                </div>
                <fieldset hidden={page !== 'services'} className="sharing-fields">
                  <div className="sharing-services-heading">
                    <div className="sharing-services-title">
                      <h3>开放栏目</h3>
                      <span className="sharing-summary-pill">已选 {enabledCount} / {serviceCatalog.length} · {grantedPermCount} 项扩展权限</span>
                    </div>
                  </div>
                  <div className="sharing-batch-bar" role="group" aria-label="快捷批量授权">
                    <div className="sharing-batch-filter">
                      <div className="sharing-filter-input">
                        <Search size={13} aria-hidden="true" />
                        <TextInput embedded type="search" aria-label="筛选共享栏目" placeholder="搜索栏目或权限"
                          onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
                          value={serviceFilter} onChange={event => setServiceFilter(event.target.value)} />
                      </div>
                      <button type="button" className={`text-button ${onlyEnabled ? 'is-active' : ''}`} aria-pressed={onlyEnabled} onClick={() => setOnlyEnabled(value => !value)}>只看已开放</button>
                      <button type="button" className="text-button" aria-expanded={showPresets} onClick={() => setShowPresets(!showPresets)}>批量设置 <ChevronDown size={14} /></button>
                    </div>
                    {showPresets && <>
                      <p className="pc-hint">批量设置包含筛选外的栏目，停用插件的授权会保留。保存前可核对新增与撤销的权限。</p>
                      <div className="sharing-batch-presets">
                        <button type="button" className="secondary-button" title={`开启全部 ${serviceCatalog.length} 个栏目，仅允许已开放的查看与下载`} onClick={() => applyPreset('readonly')}><Shield size={13} />全部只读</button>
                        <button type="button" className="secondary-button" title={`协作范围（${serviceCatalog.filter(inCollaboration).length} 项）：${serviceCatalog.filter(inCollaboration).map(service => service.name).join("、")}`} onClick={() => applyPreset('collab')}><Sparkles size={13} />常用协作</button>
                        <button type="button" className="secondary-button" title="为已选栏目（若未选则全选）授予编辑与常规诊断权限，不含主机启停/终端/原始日志" onClick={() => applyPreset('edit')}><CheckCheck size={13} />{enabledCount ? '已选授编辑' : '全选授编辑'}</button>
                        <button type="button" className="secondary-button sharing-batch-full" title={`开启全部 ${serviceCatalog.length} 个栏目及其扩展权限，包括主机运行与终端权限`} onClick={() => applyPreset('full')}><CheckCheck size={13} />全选全部权限</button>
                        {grantedPermCount > 0 && <button type="button" className="text-button" onClick={keepEnabledReadonly}>清除扩展权限</button>}
                        {enabledCount > 0 && <button type="button" className="text-button sharing-revoke" onClick={() => void applyBatchServices(emptySharingServices(serviceCatalog))}><RotateCcw size={13} />全部关闭</button>}
                        {enabledCount > 0 && <button type="button" className="text-button" onClick={() => setCollapsedServices(Object.fromEntries(serviceCatalog.map(s => [s.id, anyExpanded])))}>{anyExpanded ? '收起权限明细' : '展开权限明细'}</button>}
                      </div>
                    </>}
                  </div>
                  {draft.legacyAccess && (
                    <p className="pc-hint">
                      已按旧设置转换各服务权限。各服务可独立关闭，尚未配置的服务管理和监控中心默认不开放，应用后保存为新设置。
                    </p>
                  )}
                  <div className="sharing-services">
                    {visibleServices.map((service) => {
                      const policy = draft.services[service.id] ?? { enabled: false };
                      const policyMap = policy as unknown as Record<string, boolean>;
                      const permCount = service.permissions.length;
                      const grantedInService = service.permissions.filter(p => policyMap[p.key]).length;
                      const collapsed = policy.enabled && collapsedServices[service.id] !== false;
                      const live = published?.running && published.services[service.id]?.enabled;
                      return (
                        <section
                          className="sharing-service"
                          data-service={service.id}
                          data-enabled={policy.enabled}
                          key={service.id}
                        >
                          <div className="sharing-service-header">
                            <label className="sharing-service-toggle">
                              <input
                                role="switch" className="liquid-toggle" type="checkbox"
                                aria-label={"开放" + service.name}
                                checked={policy.enabled}
                                onChange={(event) => {
                                  const checked = event.target.checked;
                                  if (checked) setCollapsedServices(prev => ({ ...prev, [service.id]: false }));
                                  setDraft({
                                    ...draft,
                                    services: {
                                      ...draft.services,
                                      [service.id]: {
                                        ...emptySharingServices(serviceCatalog)[service.id],
                                        enabled: checked,
                                      },
                                    },
                                  });
                                }}
                              />
                              <span>
                                <strong>{service.name}</strong>
                                <small>{service.description}</small>
                              </span>
                              <em>
                                <span>草稿 · {policy.enabled ? (permCount > 0 ? (grantedInService === permCount ? '全部权限' : grantedInService > 0 ? `${grantedInService}/${permCount} 项权限` : '仅查看') : '已选择') : '未选择'}</span>
                                <span data-live={!!live}>{live ? "已发布" : "未发布"}</span>
                              </em>
                            </label>
                            {policy.enabled && (
                              <button
                                type="button"
                                className="icon-button sharing-service-fold"
                                aria-label={`${collapsed ? '展开' : '收起'}${service.name}权限明细`}
                                aria-expanded={!collapsed}
                                onClick={() => setCollapsedServices(prev => ({ ...prev, [service.id]: !collapsed }))}
                              >
                                <ChevronDown size={15} className={collapsed ? 'folded' : undefined} />
                              </button>
                            )}
                          </div>
                          <fieldset
                            className="sharing-service-permissions"
                            hidden={!policy.enabled || collapsed}
                            disabled={!policy.enabled || busy}
                            aria-label={service.name + "访问权限"}
                          >
                            <div className="sharing-service-perm-head">
                              <p>
                                基础权限：查看
                                {service.id === "nginx"
                                  ? "配置和备份，日志在日志中心授权"
                                  : service.id === 'logs' ? '日志中心及原页面的日志读取权限，按下方类别授权' : service.id === 'monitor' ? '监控配置、状态、检测历史及故障恢复记录' : service.id === 'jar' ? '应用状态和自启状态，日志和控制台输出在日志中心授权' : service.id === "http"
                                    ? "接口文档与环境"
                                    : service.id === 'lan-hosts' ? '主机名称、地址、分组与标签'
                                    : service.id === 'transfer' ? '收件箱中的条目，受保护内容须凭取件密码领取'
                                    : service.id === 'file-shares' ? '和下载已发布的文件与文件夹'
                                    : service.readLabel || opsReadLabels[service.id] || "项目与档案"}
                                。
                              </p>
                              {permCount >= 2 && (
                                <div className="sharing-service-perm-actions">
                                  <button type="button" className="text-button" disabled={grantedInService === permCount} onClick={() => setServiceAllPermissions(service.id, true)}>全选本项</button>
                                  <button type="button" className="text-button" disabled={grantedInService === 0} onClick={() => setServiceAllPermissions(service.id, false)}>仅查看</button>
                                </div>
                              )}
                            </div>
                            {service.permissions.map((permission) => (
                              <label key={permission.key}>
                                <input
                                  className="form-check" type="checkbox"
                                  disabled={!allowPreset(permission,true)}
                                  checked={allowPreset(permission,true) && policyMap[permission.key]}
                                  onChange={(event) =>
                                    setDraft({
                                      ...draft,
                                      services: {
                                        ...draft.services,
                                        [service.id]: {
                                          ...policy,
                                          [permission.key]: event.target.checked,
                                        },
                                      } as SharingServices,
                                    })
                                  }
                                />
                                <span>
                                  <strong>{permission.label}</strong>
                                  <small>{!allowPreset(permission,true) ? '缺少有效的权限风险说明，请更新插件后再授权。'
                                    : permission.risk === 'destructive' ? '高风险操作。' + permission.detail : permission.detail}</small>
                                </span>
                              </label>
                            ))}
                          </fieldset>
                        </section>
                      );
                    })}
                    {visibleServices.length === 0 && (
                      <div className="sharing-filter-empty">
                        <span>没有匹配的共享栏目</span>
                        <button type="button" className="text-button" onClick={() => { setServiceFilter(''); setOnlyEnabled(false); }}>重置筛选</button>
                      </div>
                    )}
                  </div>
                  {enabledCount === 0 && (
                    <p className="sharing-empty-hint" role="status">
                      请至少选择一个栏目后开启共享。
                    </p>
                  )}
                </fieldset>
                <div className="sharing-visitor-page" hidden={page !== 'visitors'} inert={busy}>
                  <SharingVisitors draft={draft} saved={baseline} catalog={serviceCatalog} issue={visitorIssue}
                    setDefault={allowDefault => setDraft({ ...draft, allowDefault })}
                    openServices={(filter, name) => {
                      fromVisitor.current = { name, target: document.activeElement,
                        empty: !body.current?.querySelector('.sharing-visitor-service') };
                      setServiceFilter(filter); setOnlyEnabled(false);
                      setShowPresets(false);
                      const item = serviceCatalog.find(service => service.name === filter);
                      if (item) setCollapsedServices(prev => ({ ...prev, [item.id]: false }));
                      scrollPositions.current.services = 0;
                      switchPage('services');
                    }}
                    change={visitors => {
                      setVisitorIssue(undefined);
                      setDraft({ ...draft, visitors });
                    }}
                    undo={visitorsChanged ? () => {
                      setVisitorIssue(undefined);
                      setDraft({ ...draft, visitors: baseline?.visitors });
                    } : undefined} />
                </div>
              </>
            )}
          </div>
          <footer>
            {(error || published?.startupError) && <p className="pc-error" role="alert">
              {error || `局域网共享未能自动启动。 ${published?.startupError}`}
            </p>}
            {draft && <>
              {page === 'services' && fromVisitor.current && <button type="button" className="text-button visitor-return"
                title={'返回访客「' + fromVisitor.current.name + '」继续分配权限'} onClick={() => switchPage('visitors')}>
                返回访客权限
              </button>}
              {!canPublish && <p className="sharing-save-hint" role="status">
                {!enabledCount ? '尚未开放栏目。' : '通用口令已关闭，暂无获授权的访客。'}
                {stopOnSave ? '保存后将停止共享并关闭自动启动。' : draft.autoStart ? '保存时会关闭自动启动。' : '请先分配访问权限再开启共享。'}
              </p>}
              {draft.running ? <MotionButton type="button" className="secondary-button" busy={busy}
                onClick={() => void apply('stop')}>{stopOnSave ? '仅停止共享' : '停止共享'}</MotionButton> :
                dirty && <MotionButton type="button" className="secondary-button" busy={busy}
                  onClick={() => void apply('save-sharing-stopped')}>仅保存设置</MotionButton>}
              {stopOnSave ? <MotionButton type="button" className="run-button" busy={busy}
                onClick={() => void apply('save-sharing-stopped')}>保存并停止共享</MotionButton> :
                <MotionButton type="submit" className="run-button" busy={busy} disabled={!canPublish || busy}>
                  {draft.running ? '保存并应用' : '开启共享'}
                </MotionButton>}
            </>}
          </footer>
        </form>
      </Modal>
    </div>
  );
}
