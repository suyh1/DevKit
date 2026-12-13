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
import { Radio, RefreshCw, Plus, CheckCheck, Shield, Sparkles, RotateCcw, Search, ChevronDown } from "lucide-react";
import { isProjectDesktop, projectRequest } from "./project-api";
import type { Sharing, SharingAudit } from "./project-api";
import { emptySharingServices, visitorServices } from "../shared/sharing.mjs";
import type { SharingServices } from "../shared/sharing.mjs";
import { Modal, ModalForm, Field } from "./project-components";
import { MotionButton, MotionPresence } from "./Motion";
import { copyText } from "./motion-primitives";
import "./sharing.css";
import { auditAction, auditOutcome } from './audit-labels';

const opsReadLabels: Record<string, string> = {
  'db-workbench': '数据库与缓存连接档案',
  containers: '容器状态和 Compose 项目',
  'cron-jobs': '任务定义和执行记录',
  'env-vault': '环境配置与脱敏后的字段值',
  runbooks: '运维脚本与参数模板',
  'audit-release': '发布检查单与审计记录',
  'net-diag': 'Hosts 方案和监听端口',
  'traffic-proxy': 'HTTP 代理和抓包记录',
  'incident-blackbox': '故障快照和复盘时间线',
  'protocol-lab': '协议端点和收发记录',
  'fleet-radar': '基线方案和巡检结果',
};

const servicesCatalog = ({ protocols, features }: PluginRegistry) => [
  {
    id: "projects",
    name: "项目中心",
    description: "项目入口、环境档案与方案对比",
    permissions: [
      { key: "edit", label: "编辑项目与档案", detail: "允许新增、修改、删除、导入及备份恢复" },
      { key: "configBackup", label: "下载工作台配置备份", detail: "整包包含所有工作台配置、访问凭据和密钥，仅授予可信的备份人员" },
      { key: "probe", label: "检测项目入口", detail: "允许由主机探测项目地址的可达性" },
    ],
  },
  {
    id: 'file-shares',
    name: '本机文件共享管理',
    description: '浏览主机已发布的共享，下载文件与文件夹 ZIP',
    permissions: [],
  },
  {
    id: 'git',
    name: 'Git 仓库管理',
    description: '审阅已发布仓库的工作区、代码差异和历史',
    permissions: [
      { key: 'edit', label: '编辑仓库', detail: '暂存、提交、创建和切换分支、打标签、保存与应用贮藏。' },
      { key: 'sync', label: '同步远端', detail: '使用主机凭据获取、快进拉取和推送至已配置的上游。' },
    ],
  },
  {
    id: 'transfer',
    name: '局域网快传',
    description: '文件与文字互传',
    permissions: [{ key: 'edit', label: '发送与移除', detail: '可向共享收件箱发送内容，也可从所有设备的收件箱移除条目。' }],
  },
  {
    id: 'dev-docs',
    name: '开发文档管理',
    description: Object.hasOwn(features, 'linux-manual') ? '查阅 Linux 命令大全和主机上的开发文档' : '查阅共享主机上的开发文档',
    permissions: [{ key: 'edit', label: '编辑开发文档', detail: '新建目录、编辑或删除开发文档、恢复历史版本。' }],
  },
  {
    id: 'knowledge',
    name: '团队知识库',
    description: '查看共享主机上的全部手册与版本历史',
    permissions: [{ key: 'edit', label: '编辑团队文档', detail: '可创建、编辑、恢复历史版本和删除文档。' }],
  },
  {
    id: 'relay',
    name: '跨网路由与隧道',
    description: '查看 A 可达的网段、主机路由与服务转发规则',
    permissions: [
      { key: 'edit', label: '维护转发规则', detail: '保存和移除已停止的规则。' },
      { key: 'control', label: '检测与启停转发', detail: '从本机检测指定服务、建立和停止转发。使用 SSH 档案还需远程主机与终端授权。' },
    ],
  },
  {
    id: 'whiteboard',
    name: '截图协作白板',
    description: '截图与多人标注',
    permissions: [{ key: 'edit', label: '创建与编辑白板', detail: '可上传截图、添加与移除标注，以及重命名或删除画板。' }],
  },
  {
    id: 'project-todos',
    name: '待办清单',
    description: '查看已发布的纯文本待办清单',
    permissions: [{ key: 'edit', label: '编辑待办清单', detail: '允许在网页创建共享清单，以及编辑和删除已共享的清单。' }],
  },
  {
    id: "nginx",
    name: "Nginx 配置",
    description: "主机实例、配置文件、日志与备份",
    permissions: [
      { key: "edit", label: "编辑配置与实例", detail: "允许填写主机路径、创建和保存文件、维护实例" },
      { key: "control", label: "运行管理", detail: "允许主机程序检测、配置检查、启动、停止和重载" },
    ],
  },
  {
    id: 'jar',
    name: '服务管理',
    description: '主机服务、日志和共享控制台',
    permissions: [
      { key: 'backend', label: '包含 npm、可执行程序与解释器脚本', detail: '允许查看这些服务，并按已有编辑与运行授权操作' },
      { key: 'edit', label: '编辑服务与配置文件', detail: '允许维护实例、启动参数、环境档案以及工作目录配置文件和备份' },
      { key: 'control', label: '运行管理与控制台输入', detail: '允许启停服务、控制台输入、系统自启和 Java 检测，有编辑权限时还可检测 Node.js 与 npm' },
    ],
  },
  {
    id: "http",
    name: "HTTP 调试",
    description: "接口项目、文档与环境",
    permissions: [
      { key: "edit", label: "编辑接口项目", detail: "允许保存、导入及恢复主机上的接口定义和环境" },
      { key: "send", label: "发送调试请求", detail: "允许从主机发送 HTTP(S) 请求及取消自己的请求" },
    ],
  },
  {
    id: 'monitor',
    name: '监控中心',
    description: '主机定时检测、状态趋势与故障恢复记录',
    permissions: [
      { key: 'edit', label: '编辑监控配置', detail: '允许维护暂停的监控与关联来源；修改运行中的配置还需运行权限' },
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
      { key: 'edit', label: '管理主机档案', detail: '添加、编辑、移除、置顶和导入主机。可提交连接凭据，已保存的凭据留在共享主机。' },
      { key: 'diagnose', label: '测试与诊断连接', detail: '验证目标地址、端口和已保存的登录。确认或重置 SSH 指纹还需管理主机档案权限。' },
      Object.hasOwn(protocols, 'telnet')
        ? { key: 'terminal', label: '使用 SSH / Telnet 终端', detail: '打开已登记的 SSH 或 Telnet 会话。SSH 目标需先确认指纹。' }
        : { key: 'terminal', label: '使用 SSH 终端', detail: '打开已登记的 SSH 会话。首次连接需确认指纹。' },
      Object.hasOwn(protocols, 'ftp')
        ? { key: 'files', label: 'SFTP / FTP 文件', detail: '配合终端权限浏览、上传和下载远程文件，支持 SFTP 和 FTP/FTPS。' }
        : { key: 'files', label: 'SFTP 文件', detail: '配合终端权限浏览、上传和下载远程文件。' },
      { key: 'discover', label: '发现主机', detail: '从共享主机选定的网卡检测直连网段。' },
      { key: 'wake', label: '网络唤醒', detail: '从共享主机唤醒配置了 MAC 地址的设备。' },
      ...(Object.hasOwn(protocols, 'rdp') ? [{ key: 'rdp', label: '远程桌面连接', detail: '从共享主机直连已登记的 VNC 桌面，或通过 guacd 网关连接 RDP、VNC。' }] : []),
    ],
  },
  {
    id: 'db-workbench',
    name: '数据库与缓存工作台',
    description: 'Redis / SQLite / MySQL / PostgreSQL 连接档案、结构浏览与查询',
    permissions: [
      { key: 'edit', label: '管理连接档案与收藏查询', detail: '新增、编辑、删除连接档案及保存查询；密码仅留在共享主机。' },
      { key: 'query', label: '浏览结构与只读查询', detail: '允许测试连通、扫描 Redis Key、浏览表结构及执行只读 SQL/命令。' },
      { key: 'write', label: '允许数据写入命令', detail: '仅对关闭“只读保护”的连接放行写入命令与非只读 SQL。' },
    ],
  },
  {
    id: 'containers',
    name: '容器与 Compose 管理',
    description: 'Docker / Podman 容器状态、Compose 编排编辑与限量日志',
    permissions: [
      { key: 'edit', label: '编辑 Compose 编排', detail: '登记编排项目目录、编辑并自动备份 Compose YAML。' },
      { key: 'control', label: '容器与栈运行控制', detail: '允许启停/重启容器及执行 compose up / down / pull / config。' },
    ],
  },
  {
    id: 'cron-jobs',
    name: '定时任务调度中心',
    description: '跨平台定时脚本调度、历史记录与系统定时片段',
    permissions: [
      { key: 'edit', label: '维护任务配置', detail: '创建、编辑或删除暂停中的定时任务。' },
      { key: 'control', label: '启停与立即执行', detail: '允许启用/暂停定时调度以及手动立即触发执行脚本。' },
    ],
  },
  {
    id: 'env-vault',
    name: '团队环境配置与密钥中心',
    description: '按项目与环境维护变量、密钥掩码与环境差异对比',
    permissions: [
      { key: 'edit', label: '编辑环境变量', detail: '新增、修改或删除环境配置集并自动保存历史快照。' },
      { key: 'reveal', label: '查看与导出明文密钥', detail: '允许解除敏感项掩码并导出明文，每次操作均记录审计日志。' },
    ],
  },
  {
    id: 'runbooks',
    name: '运维脚本库与参数化手册',
    description: '团队排障脚本模板与参数表单渲染',
    permissions: [
      { key: 'edit', label: '维护脚本模板', detail: '创建、编辑与删除运维脚本模板与参数定义。' },
      { key: 'run', label: '在共享主机执行脚本', detail: '允许将渲染后的命令直接发送到共享主机执行并留痕。' },
    ],
  },
  {
    id: 'audit-release',
    name: '发布单与操作审计中心',
    description: '跨模块共享与运维操作审计时间线及发版核查清单',
    permissions: [
      { key: 'edit', label: '维护发布单与核查项', detail: '创建、编辑发布单，勾选核查清单及更新发布/回滚状态。' },
    ],
  },
  {
    id: 'net-diag',
    name: 'Hosts 与端口进程管理',
    description: 'Hosts 多方案切换与实时监听端口占用排查',
    permissions: [
      { key: 'edit', label: '维护 Hosts 方案', detail: '新增、编辑、切换或删除 Hosts 映射方案草稿。' },
      { key: 'control', label: '应用系统 Hosts 与终止端口进程', detail: '允许写入主机系统 hosts 文件（自动备份）或终止占用端口的进程。' },
    ],
  },
  {
    id: 'traffic-proxy',
    name: 'HTTP 代理与故障注入',
    description: '局域网共享的本地反向调试代理与混沌故障注入台',
    permissions: [
      { key: 'edit', label: '管理上游配置、混沌规则与抓包标记', detail: '修改上游目标、增删故障规则、维护共享抓包标记以及转存 Mock。' },
      { key: 'control', label: '启停代理监听与清空抓包', detail: '允许启动/停止主机代理端口或清空实时流量缓冲。' },
    ],
  },
  {
    id: 'incident-blackbox',
    name: '故障快照与复盘',
    description: '一键冻结跨模块脱敏现场快照与时钟校准复盘时间线',
    permissions: [
      { key: 'capture', label: '触发一键现场快照采集', detail: '允许并发抓取当前主机各模块的脱敏状态与时间线。' },
      { key: 'edit', label: '协作批注、编辑根因与写入知识库', detail: '追加复盘批注、校准时钟偏移、删除快照或推送到知识库。' },
    ],
  },
  {
    id: 'protocol-lab',
    name: '网络与串口协议调试',
    description: '实时非 HTTP 协议连接、二进制帧解码与自动应答 Mock',
    permissions: [
      { key: 'edit', label: '维护端点档案、帧模板与自动应答', detail: '创建或修改协议连接档案、位域模板及自动回复规则。' },
      { key: 'connect', label: '建立连接、监听端口与发送帧', detail: '允许发起实时连接、启动 TCP 模拟服务端或发送数据帧。' },
    ],
  },
  {
    id: 'fleet-radar',
    name: '多机环境基线比对',
    description: '本机、SSH 主机与离线基线横向漂移矩阵对比',
    permissions: [
      { key: 'edit', label: '维护巡检方案与关注项', detail: '新增、编辑或删除多机巡检方案、关注环境变量与目录。' },
      { key: 'scan', label: '执行实时基线采集与离线对比', detail: '允许触发本机/SSH 主机只读基线采集并生成漂移矩阵。' },
    ],
  },
] as const;

type ServiceId = keyof SharingServices;
type SharingService = { id:ServiceId; name:string; description:string; readLabel?:string; collaborationPreset?:boolean;
  permissions:readonly {key:string;label:string;detail:string}[] };

const collaborationPresetIds = new Set<ServiceId>([
  'projects', 'file-shares', 'project-archive', 'git', 'transfer', 'mock', 'dev-docs', 'knowledge', 'whiteboard', 'project-todos', 'http', 'env-vault', 'runbooks', 'audit-release',
]);
const safeEditKeys = new Set(['edit', 'probe', 'send', 'jar', 'nginx', 'export', 'diagnose', 'query']);

function buildAllServices(mode: 'readonly' | 'collab' | 'edit' | 'full', serviceCatalog: readonly SharingService[], current?: SharingServices): SharingServices {
  const next = emptySharingServices(serviceCatalog);
  const hasEnabled = serviceCatalog.some(({ id }) => current?.[id].enabled);
  for (const service of serviceCatalog) {
    const target = next[service.id] as unknown as Record<string, boolean>;
    if (mode === 'readonly') {
      target.enabled = true;
    } else if (mode === 'collab') {
      if (service.collaborationPreset ?? collaborationPresetIds.has(service.id)) {
        target.enabled = true;
        for (const perm of service.permissions) {
          if (perm.key === 'edit' || perm.key === 'probe' || perm.key === 'send') target[perm.key] = true;
        }
      }
    } else if (mode === 'edit') {
      const keep = hasEnabled ? current![service.id].enabled : true;
      target.enabled = keep;
      if (keep) {
        for (const perm of service.permissions) {
          if (safeEditKeys.has(perm.key)) target[perm.key] = true;
        }
      }
    } else if (mode === 'full') {
      target.enabled = true;
      for (const perm of service.permissions) target[perm.key] = true;
    }
  }
  return next;
}

type SharingContextValue = {
  status: Sharing | null;
  error: string;
  open: () => void;
};
const SharingContext = createContext<SharingContextValue | null>(null);
export const useSharingStatus = () => useContext(SharingContext)?.status;

export function SharingProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Sharing | null>(null),
    [error, setError] = useState(""),
    [opened, setOpened] = useState(false);
  const generation = useRef(0),
    alive = useRef(true);
  const accept = useCallback((value: Sharing) => {
    generation.current++;
    if (alive.current) {
      setStatus(value);
      setError("");
    }
  }, []);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      const value = await projectRequest<Sharing>("sharing");
      if (alive.current && request === generation.current) {
        setStatus(value);
        setError("");
      }
      return value;
    } catch (failure) {
      if (alive.current && request === generation.current)
        setError((failure as Error).message);
      throw failure;
    }
  }, []);
  useEffect(() => {
    alive.current = true;
    if (!isProjectDesktop()) return;
    const update = () => {
      if (!document.hidden) void refresh().catch(() => {});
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
  return (
    <SharingContext.Provider
      value={{ status, error, open: () => setOpened(true) }}
    >
      {children}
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
      <small>{status?.running && !error ? '运行中' : error ? '状态未知' : !status ? '读取中' : status.startupError ? '启动失败' : '未开启'}</small>
      <i aria-hidden="true" />
    </button>
  );
}

export function registeredSharingServices(registry: PluginRegistry) {
  const serviceCatalog: SharingService[] = servicesCatalog(registry).filter(({id}) =>
    Object.hasOwn(registry.workspaces,id) && !registry.sharing?.[id]);
  for (const item of Object.values(registry.sharing ?? {})) {
    if (Object.hasOwn(registry.workspaces,item.id))
      serviceCatalog.push({...item,id:item.id as ServiceId});
  }
  // Old signed workspaces without localized grants can only edit fields
  // already recognized by the settings schema. Never infer new privileges.
  const known = emptySharingServices(registry.sharing);
  for (const id of Object.keys(registry.workspaces) as ServiceId[]) {
    if (!Object.hasOwn(known,id) || serviceCatalog.some(s=>s.id===id)) continue;
    serviceCatalog.push({id,name:id,description:'请更新插件以查看权限说明。',readLabel:'该栏目提供的内容',
      permissions:Object.keys(known[id]).filter(k=>k!=='enabled').map(key=>({
        key,label:key,detail:'旧版插件未提供此权限的说明。'
      }))});
  }
  // Changing the visible services must not overwrite grants for disabled plugins.
  function applyAvailable(current: SharingServices, next: SharingServices): SharingServices {
    return { ...current, ...Object.fromEntries(serviceCatalog.map(({ id, permissions }) => {
      const updates = (next[id] ?? {enabled:false}) as Record<string, boolean>;
      const grant: Record<string, boolean> = { ...current[id], enabled: updates.enabled };
      for (const { key } of permissions) grant[key] = updates[key];
      return [id, grant];
    })) };
  }
  return { serviceCatalog, applyAvailable };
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
  const { serviceCatalog, applyAvailable } = useMemo(() => registeredSharingServices(registry), [registry]);
  const published = useSharingStatus();
  const [draft, setDraft] = useState<Sharing | null>(null),
    [password, setPassword] = useState(""),
    [busy, setBusy] = useState(true);
  const [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [saved, setSaved] = useState(0);
  const [audit, setAudit] = useState<SharingAudit[] | null>(null);
  const [auditError, setAuditError] = useState('');
  async function loadAudit() {
    setAudit(null); setAuditError('');
    try { setAudit(await projectRequest<SharingAudit[]>('sharing-audit')); }
    catch (error) { setAuditError((error as Error).message); }
  }
  const [serviceFilter, setServiceFilter] = useState('');
  const [onlyEnabled, setOnlyEnabled] = useState(false);
  const [collapsedServices, setCollapsedServices] = useState<Record<string, boolean>>({});
  const locked = useRef(false);
  const panel = useRef<HTMLDivElement>(null),
    ready = draft !== null;
  useEffect(() => {
    if (ready)
      panel.current?.querySelector<HTMLSelectElement>("select")?.focus();
  }, [ready]);
  const fields = draft
    ? {
        host: draft.host,
        port: draft.port,
        services: draft.services,
        autoStart: draft.autoStart,
        password,
        allowDefault: draft.allowDefault !== false,
        visitors: draft.visitors,
        tls: draft.tls,
      }
    : undefined;
  useEffect(() => {
    let active = true;
    void refresh()
      .then((value) => {
        if (active) {
          setDraft(value);
          setSaved((value) => value + 1);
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

  async function apply(action: "start" | "stop") {
    if (locked.current || !draft) return;
    locked.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const value = await projectRequest<Sharing>(
        action,
        action === "start" ? fields : undefined,
      );
      accept(value);
      setDraft(value);
      setPassword("");
      setSaved((value) => value + 1);
      setMessage(
        action === "start"
          ? draft.running ? "共享设置已应用。" : "工作台共享已启动。"
          : "共享已停止，自动启动已关闭。",
      );
    } catch (failure) {
      setError((failure as Error).message);
      try {
        const value = await refresh();
        setDraft((current) =>
          current
            ? { ...current, running: value.running, addresses: value.addresses }
            : value,
        );
      } catch {}
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const enabledCount = draft ? serviceCatalog.filter(s => draft.services[s.id].enabled).length : 0;
  const grantedPermCount = draft ? serviceCatalog.reduce((sum, service) => {
    const policy = draft.services[service.id] as unknown as Record<string, boolean>;
    if (!policy.enabled) return sum;
    return sum + service.permissions.filter(p => policy[p.key]).length;
  }, 0) : 0;
  const normalizedFilter = serviceFilter.trim().toLowerCase();
  const visibleServices = serviceCatalog.filter(service => {
    if (onlyEnabled && draft && !draft.services[service.id].enabled) return false;
    if (!normalizedFilter) return true;
    const permText = service.permissions.map(p => `${p.label} ${p.detail}`).join(' ');
    return `${service.name} ${service.description} ${permText}`.toLowerCase().includes(normalizedFilter);
  });
  const anyExpanded = draft ? serviceCatalog.some(s => draft.services[s.id].enabled && !collapsedServices[s.id]) : false;

  function applyBatchServices(next: SharingServices, collapseAll = false) {
    if (!draft) return;
    setDraft({ ...draft, services: applyAvailable(draft.services, next) });
    if (collapseAll) {
      setCollapsedServices(Object.fromEntries(serviceCatalog.map(s => [s.id, true])));
    }
  }

  function keepEnabledReadonly() {
    if (!draft) return;
    const next = emptySharingServices(serviceCatalog);
    for (const service of serviceCatalog) {
      if (draft.services[service.id].enabled) next[service.id].enabled = true;
    }
    applyBatchServices(next);
  }

  function setServiceAllPermissions(serviceId: ServiceId, granted: boolean) {
    if (!draft) return;
    const service = serviceCatalog.find(s => s.id === serviceId)!;
    const updated = { ...draft.services[serviceId] } as unknown as Record<string, boolean>;
    updated.enabled = true;
    for (const perm of service.permissions) updated[perm.key] = granted;
    setDraft({
      ...draft,
      services: {
        ...draft.services,
        [serviceId]: updated,
      } as SharingServices,
    });
  }

  return (
    <div className="sharing-panel" ref={panel}>
      <Modal
        title="局域网共享"
        closeLabel="关闭共享设置"
        close={close}
        busy={busy}
        draft={fields}
        savedKey={saved}
        feedback={message}
      >
        <ModalForm
          footer={draft && (
            <footer>
              {draft.running && (
                <MotionButton
                  busy={busy}
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => void apply("stop")}
                >
                  停止共享
                </MotionButton>
              )}
              <MotionButton
                busy={busy}
                className="run-button"
                disabled={busy || enabledCount === 0}
              >
                {draft.running ? "应用设置并重启共享" : "开启共享"}
              </MotionButton>
            </footer>
          )}
          onSubmit={(event) => {
            event.preventDefault();
            void apply("start");
          }}
        >
          {(error || published?.startupError) && (
            <p className="pc-error" role="alert">
              {error || `局域网共享未能自动启动。 ${published?.startupError}`}
            </p>
          )}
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
                    .then((value) => {
                      setDraft(value);
                      setSaved((value) => value + 1);
                    })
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
              <div className="pc-sharing-state">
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
                <label><input role="switch" className="liquid-toggle" type="checkbox" checked={draft.allowDefault !== false} onChange={event => setDraft({ ...draft, allowDefault: event.target.checked })} />允许使用通用共享口令</label>
                {draft.allowDefault !== false && <Field
                  label={
                    draft.hasPassword
                      ? "更换访问口令（留空保留）"
                      : "首次访问口令（至少 8 位）"
                  }
                >
                  <TextInput
                    type="password"
                    autoComplete="new-password"
                    required={!draft.hasPassword}
                    minLength={8}
                    maxLength={128}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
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
                <div className="sharing-services-heading">
                  <div className="sharing-services-title">
                    <h3>开放栏目</h3>
                    <span className="sharing-summary-pill">已选 {enabledCount} / {serviceCatalog.length} · {grantedPermCount} 项扩展权限</span>
                  </div>
                  <p className="pc-hint">
                    快捷方案作用于当前可用的 {serviceCatalog.length} 个栏目或其中已选的栏目，包含筛选框隐藏的项目。停用插件的授权会保留。常用协作包含 {serviceCatalog.filter(service => collaborationPresetIds.has(service.id)).map(service => service.name).join('、')}。保存配置后生效。
                  </p>
                </div>
                <div className="sharing-batch-bar" role="group" aria-label="快捷批量授权">
                  <div className="sharing-batch-presets">
                    <button type="button" className="secondary-button" title={`开启全部 ${serviceCatalog.length} 个栏目，仅允许已开放的查看与下载`} onClick={() => applyBatchServices(buildAllServices('readonly', serviceCatalog), true)}><Shield size={13} />全部只读</button>
                    <button type="button" className="secondary-button" title={`协作范围（${serviceCatalog.filter(service => collaborationPresetIds.has(service.id)).length} 项）：${serviceCatalog.filter(service => collaborationPresetIds.has(service.id)).map(service => service.name).join("、")}`} onClick={() => applyBatchServices(buildAllServices('collab', serviceCatalog), true)}><Sparkles size={13} />常用协作</button>
                    <button type="button" className="secondary-button" title="为已选栏目（若未选则全选）授予编辑与常规诊断权限，不含主机启停/终端/原始日志" onClick={() => applyBatchServices(buildAllServices('edit', serviceCatalog, draft.services), true)}><CheckCheck size={13} />{enabledCount ? '已选授编辑' : '全选授编辑'}</button>
                    <button type="button" className="secondary-button sharing-batch-full" title={`开启全部 ${serviceCatalog.length} 个栏目及其扩展权限，包括主机运行与终端权限`} onClick={() => applyBatchServices(buildAllServices('full', serviceCatalog), true)}><CheckCheck size={13} />全选全部权限</button>
                    {grantedPermCount > 0 && <button type="button" className="text-button" onClick={keepEnabledReadonly}>清除扩展权限</button>}
                    {enabledCount > 0 && <button type="button" className="text-button" onClick={() => { setCollapsedServices({}); applyBatchServices(emptySharingServices(serviceCatalog)); }}><RotateCcw size={13} />全部关闭</button>}
                  </div>
                  <div className="sharing-batch-filter">
                    <div className="sharing-filter-input">
                      <Search size={13} aria-hidden="true" />
                      <TextInput embedded aria-label="筛选共享栏目" placeholder="筛选栏目或权限…" value={serviceFilter} onChange={event => setServiceFilter(event.target.value)} />
                    </div>
                    <button type="button" className={`text-button ${onlyEnabled ? 'is-active' : ''}`} aria-pressed={onlyEnabled} onClick={() => setOnlyEnabled(value => !value)}>仅看已选 ({enabledCount})</button>
                    {enabledCount > 0 && <button type="button" className="text-button" onClick={() => setCollapsedServices(anyExpanded ? Object.fromEntries(serviceCatalog.map(s => [s.id, true])) : {})}>{anyExpanded ? '收起权限明细' : '展开权限明细'}</button>}
                  </div>
                </div>
                {draft.legacyAccess && (
                  <p className="pc-hint">
                    已按旧设置转换各服务权限。各服务可独立关闭，尚未配置的服务管理和监控中心默认不开放，应用后保存为新设置。
                  </p>
                )}
                <div className="sharing-services">
                  {visibleServices.map((service) => {
                    const policy = draft.services[service.id];
                    const policyMap = policy as unknown as Record<string, boolean>;
                    const permCount = service.permissions.length;
                    const grantedInService = service.permissions.filter(p => policyMap[p.key]).length;
                    const collapsed = policy.enabled && !!collapsedServices[service.id];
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
                              {policy.enabled ? (permCount > 0 ? (grantedInService === permCount ? '全部权限' : grantedInService > 0 ? `${grantedInService}/${permCount} 项权限` : '仅查看') : '已选择') : '未选择'} · {published?.running && published.services[service.id]?.enabled ? "已发布" : "未发布"}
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
                                  : service.id === 'relay' ? '服务入口、转发规则和运行状态'
                                  : service.id === 'whiteboard' ? '白板、截图和全部标注'
                                  : service.id === 'file-shares' ? '和下载已发布的文件与文件夹'
                                  : service.id === 'git' ? '已发布仓库的代码差异、分支、标签与提交历史'
                                  : service.id === 'dev-docs' ? '全部开发文档及历史版本' : service.id === 'knowledge' ? '全部团队文档及历史版本' : service.id === 'project-todos' ? '已发布的待办清单' : service.readLabel || opsReadLabels[service.id] || "项目与档案"}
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
                                checked={policyMap[permission.key]}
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
                                <small>{permission.detail}</small>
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
                    请至少选择一个服务后开启共享。如需关闭所有访问，请使用“停止共享”。
                  </p>
                )}
                <FloatingDetails className="sharing-production">
                  <summary>访客权限{draft.visitors?.length ? `（${draft.visitors.length}）` : ''}</summary>
                  <p>每名访客使用自己的名称和口令。共享服务设置限定访客可获得的权限。快捷授权和清空权限仅影响当前可用的栏目。</p>
                  {(draft.visitors || []).map((visitor, index) => {
                    const change = (next: typeof visitor) => setDraft({ ...draft, visitors: draft.visitors!.map((row, position) => position === index ? next : row) });
                    const existing = visitor.hasPassword === true;
                    const effective = visitorServices(draft.services, visitor.services);
                    const grants = serviceCatalog.flatMap(item => {
                      const service = effective[item.id] as Record<string, boolean>;
                      if (!service.enabled) return [];
                      const extra = item.permissions.filter(({ key }) => service[key]).map(({ label }) => label);
                      const read = item.id === 'file-shares' ? '下载' : '查看';
                      return [`${item.name}（${[read, ...extra].join('、')}）`];
                    });
                    const setVisitorBatch = (mode: 'readonly' | 'mirror' | 'clear') => {
                      const next = emptySharingServices(serviceCatalog);
                      if (mode !== 'clear') {
                        for (const item of serviceCatalog) {
                          const globalService = draft.services[item.id] as unknown as Record<string, boolean>;
                          if (!globalService.enabled) continue;
                          const target = next[item.id] as unknown as Record<string, boolean>;
                          target.enabled = true;
                          if (mode === 'mirror') {
                            for (const [key, val] of Object.entries(globalService)) {
                              if (key !== 'enabled' && val) target[key] = true;
                            }
                          }
                        }
                      }
                      change({ ...visitor, services: applyAvailable(visitor.services, next) });
                    };
                    return <fieldset className="sharing-visitor" key={index}><legend>{visitor.name || '新访客'}</legend>
                      <div className="pc-form-grid">
                        <Field label="访客名称"><TextInput required maxLength={48} value={visitor.name} readOnly={existing} onChange={event => change({ ...visitor, name: event.target.value })} /></Field>
                        <Field label={existing ? '更换口令（留空保留）' : '访问口令（至少 8 位）'}><TextInput type="password" required={!existing} autoComplete="new-password" minLength={8} maxLength={128} value={visitor.password || ''} onChange={event => change({ ...visitor, password: event.target.value || (existing ? undefined : '') })} /><small aria-live="polite">{!visitor.password && existing ? '留空将保留原口令' : `${visitor.password?.length || 0}/128 位 · ${(visitor.password?.length || 0) >= 8 ? '已满足长度要求' : '至少需要 8 位'}`}</small></Field>
                      </div>
                      <div className="sharing-visitor-batch" role="group" aria-label="访客快捷授权">
                        <button type="button" className="text-button" disabled={enabledCount === 0} onClick={() => setVisitorBatch('readonly')}>已开放全部只读</button>
                        <button type="button" className="text-button" disabled={enabledCount === 0} onClick={() => setVisitorBatch('mirror')}>同全局全部权限</button>
                        <button type="button" className="text-button" onClick={() => setVisitorBatch('clear')}>清空权限</button>
                      </div>
                      {serviceCatalog.map(item => {
                        const name = item.id, service = visitor.services[name] as Record<string, boolean>;
                        const patch = (key: string, value: boolean) => change({ ...visitor, services: { ...visitor.services, [name]: { ...service, [key]: value } } });
                        return <div className="sharing-visitor-service" key={name}><label><input className="form-check" type="checkbox" checked={service.enabled} disabled={!draft.services[name].enabled} onChange={event => patch('enabled', event.target.checked)} />{item.name}</label>
                          {service.enabled && item.permissions.map(({ key, label }) => <label key={key}><input className="form-check" type="checkbox" checked={service[key]} disabled={!((draft.services[name] as Record<string, boolean>)[key])} onChange={event => patch(key, event.target.checked)} />{label}</label>)}
                        </div>;
                      })}
                      <p className="sharing-effective"><strong>生效权限</strong> {grants.length ? grants.join('；') : '暂无可访问的栏目'}</p>
                      <button type="button" className="text-button" onClick={() => setDraft({ ...draft, visitors: draft.visitors!.filter((_, position) => position !== index) })}>移除访客</button>
                    </fieldset>;
                  })}
                  <button type="button" className="secondary-button" disabled={(draft.visitors?.length || 0) >= 30} onClick={() => setDraft({ ...draft, visitors: [...(draft.visitors || []), { name: '', password: '', services: emptySharingServices(serviceCatalog) }] })}><Plus size={14} />添加访客</button>
                </FloatingDetails>
                <FloatingDetails className="sharing-production" onToggle={event => {
                  if (!event.currentTarget.open) return;
                  void loadAudit();
                }}><summary>访问记录</summary>
                  {auditError ? <p role="alert">{auditError} <button type="button" className="text-button" onClick={() => void loadAudit()}>重新读取</button></p>
                    : audit ? <ul className="sharing-audit">{audit.map((item, index) => <li key={index}><time>{new Date(item.at).toLocaleString()}</time> · {item.visitor || '通用口令'} · {auditAction(item.action)} · {auditOutcome(item.outcome)}</li>)}</ul>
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

            </>
          )}
        </ModalForm>
      </Modal>
    </div>
  );
}
