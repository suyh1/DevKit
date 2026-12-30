import SharingSettings, { AccessHistory } from './SharingSettings';
import SharingColumns from './SharingColumns';
import { useOfficialPlugins } from './official-plugins';
import type { PluginRegistry } from '../shared/workspace-plugins.mjs';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { Radio, RefreshCw } from "lucide-react";
import { isProjectDesktop, projectRequest } from "./project-api";
import type { Sharing } from "./project-api";
import SharingVisitors from './SharingVisitors';
import { SharingContext, useSharingStatus } from './sharing-status';
import SegmentedControl from './SegmentedControl';
import { activeVisitors, allowPreset, sameVisitor, scopedServiceUpdate, visitorProblem, type SharingService } from './sharing-grants';
export { sharingChanges } from './sharing-grants';
import { emptySharingServices } from "../shared/sharing.mjs";
import type { SharingServices } from "../shared/sharing.mjs";
import { Modal } from "./project-components";
import { MotionButton, MotionPresence } from "./Motion";
import "./sharing.css";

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
    description: '普通访客可下载已发布的文件，完整远程管理员可创建、修改和停止共享。',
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
      { key: "deploy", label: "部署前端", detail: "还需编辑和运行管理权限。需 HTTPS。普通访客限已授权站点，完整远程管理员可直接选择安全的静态目录。" },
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
      builtinEdit('管理主机档案', '添加、编辑、移除、置顶、排序和导入主机。置顶和排序对可见该主机的用户生效。可提交连接凭据，已保存的凭据留在共享主机。'),
      { key: 'diagnose', label: '测试与诊断连接', detail: '验证目标地址、端口和已保存的登录。确认或重置 SSH 指纹还需管理主机档案权限。' },
      { key:'terminal',label:'使用 '+supported('terminal','SSH')+' 终端',detail:'打开已登记的终端会话。SSH 目标需先确认指纹。' },
      { key:'files',label:supported('files','SFTP')+' 文件',detail:'配合终端权限浏览和传输远程文件。完整远程管理员还可直接管理共享主机磁盘。' },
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
  const applyAvailable = (current: SharingServices, next: SharingServices) => scopedServiceUpdate(current, next, serviceCatalog);
  return { serviceCatalog, applyAvailable,
    preset: (mode: SharingPreset, current?: SharingServices, range = serviceCatalog) => buildAllServices(mode, range, current) };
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
  const { serviceCatalog, preset } = useMemo(() => registeredSharingServices(registry), [registry]);
  const published = useSharingStatus();
  const visitorEditor = useRef<{ add: () => void; locate: (index: number) => void }>(null);
  const [returnHistory, setReturnHistory] = useState(false);
  const [draft, updateDraft] = useState<Sharing | null>(null),
    [password, setPassword] = useState(""),
    [busy, setBusy] = useState(true);
  const [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [columns, setColumns] = useState<{ filter: string | SharingService; revision: number }>({ filter: '', revision: 0 });
  const [page, setPage] = useState<SharingPage>('settings');
  const [visitorIssue, setVisitorIssue] = useState<ReturnType<typeof visitorProblem>>();
  const [baseline, setBaseline] = useState<Sharing | null>(null);
  function setDraft(next: Parameters<typeof updateDraft>[0]) {
    setMessage('');
    setError('');
    updateDraft(next);
  }
  const body = useRef<HTMLDivElement>(null);
  const columnSource = useRef<{ page: 'settings' | 'visitors'; name?: string; target: Element | null; empty: boolean } | null>(null);
  const scrollPositions = useRef<Record<SharingPage, number>>({ settings: 0, services: 0, visitors: 0 });
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = scrollPositions.current[page];
  }, [page]);
  function switchPage(next: SharingPage) {
    if (page === next) return;
    scrollPositions.current[page] = body.current?.scrollTop || 0;
    const previous = columnSource.current;
    if (next !== 'services') columnSource.current = null;
    setPage(next);
    if (previous && previous.page === next) {
      requestAnimationFrame(() => {
        const target = previous.target;
        if (next === 'settings') {
          if (target instanceof HTMLElement) target.focus({ preventScroll: true });
          return;
        }
        const grant = previous.empty &&
          body.current?.querySelector<HTMLInputElement>('.sharing-visitor-service input');
        if (grant) {
          grant.focus();
          grant.closest('.sharing-visitor-service')?.scrollIntoView({ block: 'nearest' });
        } else if (target instanceof HTMLElement && target.offsetWidth) target.focus();
        else body.current?.querySelector<HTMLInputElement>('[aria-label=筛选访客栏目]')?.focus();
      });
    }
  }
  function openServices(filter: string | SharingService = '', name?: string) {
    columnSource.current = { page: name ? 'visitors' : 'settings', name, target: document.activeElement,
      empty: !body.current?.querySelector('.sharing-visitor-service') };
    setColumns(previous => ({ filter, revision: previous.revision + 1 }));
    scrollPositions.current.services = 0;
    switchPage('services');
  }
  function openVisitors() {
    switchPage('visitors');
    if (!draft?.visitors?.length) visitorEditor.current?.add();
  }
  const locked = useRef(false);
  const panel = useRef<HTMLDivElement>(null),
    ready = draft !== null;
  useEffect(() => {
    if (ready)
      panel.current?.querySelector<HTMLSelectElement>('.sharing-settings select')?.focus({ preventScroll: true });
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
      if (draft.allowDefault !== false && password && password.length < 8) {
        switchPage('settings');
        setError('通用口令至少需要 8 位。');
        requestAnimationFrame(() => body.current?.querySelector<HTMLInputElement>('[data-default-password]')?.focus());
        return;
      }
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
        const newAddress = action === 'start' && (!draft.running || draft.addresses.join('|') !== value.addresses.join('|'));
        if (newAddress) {
          columnSource.current = null;
          scrollPositions.current.settings = 0;
          switchPage('settings');
          if (body.current) body.current.scrollTop = 0;
        }
        setMessage(action === 'stop' ? '共享已停止，自动启动已关闭。'
          : action === 'save-sharing-stopped' ? value.autoStart ? '设置已保存，下次启动时自动开启共享。' : '设置已保存，共享和自动启动均已关闭。'
          : draft.running ? newAddress ? '共享设置已应用，请将新地址提供给访客。' : '共享设置已应用。' : '工作台共享已启动。');
      }
    } catch (failure) {
      setError((failure as Error).message);
      try {
        const value = await refresh();
        setBaseline(value);
        updateDraft(current => current && { ...current, running: value.running, addresses: value.addresses });
        if (value.running) setError('设置未应用，原权限仍然有效。草稿已保留，可修正后重试。' + (failure as Error).message);
        else if (action === 'stop') setError('共享已停止，自动启动设置未能保存。' + (failure as Error).message);
      } catch {}
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const enabledCount = draft ? serviceCatalog.filter(s => draft.services[s.id]?.enabled).length : 0;
  const active = draft ? activeVisitors(draft.visitors ?? [], draft.services, serviceCatalog) : 0;
  const canPublish = !!draft && enabledCount > 0 && (draft.allowDefault !== false || active > 0);
  const stopOnSave = !!draft?.running && !canPublish;

  function toggle(item: SharingService, enabled: boolean) {
    if (!draft) return;
    const next = emptySharingServices([item]);
    next[item.id].enabled = enabled;
    setDraft({ ...draft, services: scopedServiceUpdate(draft.services, next, [item]) });
  }

  return (
    <div className="sharing-panel" data-page={page} ref={panel}>
      <Modal
        title="局域网共享"
        icon={<Radio size={18} />}
        headerActions={draft && <>
          <span className="sharing-header-state" data-running={draft.running}>{draft.running ? '共享中' : '未开启'}</span>
          <AccessHistory saved={baseline ?? draft} draft={draft} catalog={serviceCatalog}
            opened={() => setReturnHistory(false)}
            locate={index => {
              switchPage('visitors');
              setReturnHistory(true);
              visitorEditor.current?.locate(index);
            }} />
        </>}
        closeLabel="关闭共享设置"
        discardDetail="放弃后，本次编辑的登录方式、连接设置、开放栏目与访客授权都不会保存。"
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
                <fieldset className="sharing-settings sharing-fields" hidden={page !== 'settings'} disabled={busy}>
                  <SharingSettings draft={draft} saved={baseline ?? draft} catalog={serviceCatalog} active={active}
                    password={password} setPassword={value => { setMessage(''); setError(''); setPassword(value); }}
                    change={setDraft} openServices={openServices} openVisitors={openVisitors}
                    visible={page === 'settings'} />
                </fieldset>
                <fieldset hidden={page !== 'services'} disabled={busy} className="sharing-fields sharing-columns">
                  <SharingColumns key={columns.revision} filter={columns.filter} draft={draft} saved={baseline ?? draft}
                    catalog={serviceCatalog} active={active} visitor={columnSource.current?.name} toggle={toggle}
                    change={services => setDraft({ ...draft, services })} preset={(mode, range) => preset(mode, draft.services, range)} />
                </fieldset>
                <div className="sharing-visitor-page" hidden={page !== 'visitors'} inert={busy}>
                  <SharingVisitors ref={visitorEditor} draft={draft} saved={baseline} catalog={serviceCatalog} issue={visitorIssue}
                    setDefault={allowDefault => setDraft({ ...draft, allowDefault })}
                    openServices={openServices}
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
              {canPublish && <div className="sharing-live-summary">
                <strong>{baseline?.running ? '生效中 · 端口 ' + baseline.port + ' · ' +
                  serviceCatalog.filter(item => baseline.services[item.id]?.enabled).length + ' 栏' : '当前未开启'}</strong>
                <span>{draft.running ? '应用成功后替换权限，受影响的访客需重新登录。'
                  : '仅保存不会立即开放。开启共享后访客可连接。'}</span>
              </div>}
              {!canPublish && <p className="sharing-save-hint" role="status">
                {!enabledCount ? page === 'services' ? '至少选择一个栏目。' :
                  <button type="button" className="text-button" onClick={() => openServices('', page === 'visitors' ? '当前访客' : undefined)}>尚未开放栏目</button>
                  : '仅限访客登录，尚无人获授权。'}
                {stopOnSave ? '保存后将停止共享并关闭自动启动。' : draft.autoStart ? '保存时会关闭自动启动。' : ''}
              </p>}
              {page === 'services' && columnSource.current ? <button type="button" className="text-button visitor-return"
                onClick={() => switchPage(columnSource.current!.page)}>
                {columnSource.current.page === 'visitors' ? '返回访客权限' : '返回共享设置'}
              </button> : null}
              {page === 'visitors' && returnHistory && <button type="button" className="text-button visitor-return"
                onClick={() => panel.current?.querySelector<HTMLElement>('.sharing-history > summary')?.click()}>返回访问记录</button>}
              {enabledCount > 0 && page !== 'visitors' && draft.allowDefault === false && !active &&
                <button type="button" className="text-button visitor-return" onClick={openVisitors}>
                  {draft.visitors?.length ? '分配访客权限' : '添加访客'}</button>}
              {draft.allowDefault !== false && !draft.hasPassword && !password &&
                <button className="text-button visitor-return" type="button" onClick={() => {
                  switchPage('settings');
                  requestAnimationFrame(() => body.current?.querySelector<HTMLInputElement>('[data-default-password]')?.focus());
                }}>设置通用口令</button>}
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
