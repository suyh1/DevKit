import { builtInToolIds, builtInWorkspaces } from '../shared/workspace-plugins.mjs';
import { analysisTools } from './analysis/catalog';
import type { ToolId } from './tools';

// Full-page capabilities live beside the offline task catalog, rather than inside it.
// Both the main navigation and README generator read this registry.
const baseModules = [
  { id: 'logs', name: '日志中心', description: '按主机聚合应用服务日志、控制台输出及 Nginx 日志，支持四窗独立追踪、筛选、主机端脱敏、故障时段联查和限量导出。', category: '工作台', badge: '共享' },
  { id: 'monitor', name: '监控中心', description: '定时 HTTP/TCP 检测，可关联项目、本机与远程应用服务或远程主机，支持维护窗口、故障恢复记录、HTTPS 证书到期提醒与 Webhook 通知。', category: '工作台', badge: '共享' },
  { id: 'http', name: 'HTTP 调试', description: '可局域网共享的 API 项目、接口设计、文档与调试，支持快速请求、multipart 字段与文件上传、环境变量、接口集合回归、响应 Schema 校验及 OpenAPI/Swagger 导入导出。', category: '工作台', badge: '共享' },
  { id: 'projects', name: '项目中心', description: '管理项目入口与环境档案，关联 API、应用服务、Nginx 和监控，查看项目运维总览。', category: '工作台', badge: '共享' },
  { id: 'file-shares', name: '本机文件共享管理', description: '通过共享清单和详情查看状态、端口和文件范围，管理多项只读共享并在网页下载文件或文件夹 ZIP。', category: '工作台', badge: '共享' },
  { id: 'transfer', name: '局域网快传', description: '电脑和手机之间互传文件、文字与链接。默认在主机暂存 24 小时，密码可选，支持续传和单文件重试。在线直传仅传文件，需设置密码并保持双方在线。可通过局域网 IP 和端口直接打开快传页。', category: '工作台', badge: '共享' },
  { id: 'nginx', name: 'Nginx 配置', description: '按主机分组管理本机和远程 Nginx 实例，检查草稿、审阅影响、备份、应用及恢复配置，预览和回滚 dist 前端部署。导出默认只含影响摘要，也可单独选择变更差异或完整配置。', category: '工作台', badge: '共享' },
  { id: 'jar', name: '服务管理', description: '按主机管理 Java JAR、npm 项目、可执行程序和解释器脚本，关联项目中心入口，替换服务文件并管理批量启动、单项启停、日志、健康检查和系统自启。', category: '工作台', badge: '共享', group: 'ops' },
  { id: 'lan-hosts', name: '远程主机与终端', description: '置顶和排序主机，在左侧切换 SSH、SFTP 与 DevKit 共享会话，按已启用的插件扩展连接方式。双栏文件传输支持队列暂停与单项重试，另有主机发现、端口监控与网络唤醒。', category: '工作台', badge: '共享', group: 'ops' },
  { id: 'net-diag', name: 'Hosts 与端口进程管理', description: '维护可切换的多套 Hosts 方案并自动备份系统 hosts，实时查看 Windows / Linux / macOS 监听端口与占用进程并支持授权终止。', category: '工作台', badge: '共享', group: 'ops' },
] as const;

export type WorkspaceModuleId = string;
export type WorkspaceModule = {
  id: WorkspaceModuleId; name: string; description: string; category: string;
  badge: string; group?: string; aliases?:string[];
};
export const workspaceModules: WorkspaceModule[] = [...baseModules];

export const sharedModuleGroups = [
  { id: 'dev', name: '项目与研发', description: '项目入口、代码仓库、配置密钥与发布追踪', ids: ['projects'] as string[] },
  { id: 'api-data', name: '接口与数据', description: 'API 调试、接口模拟、流量代理、实时协议与数据库查询', ids: ['http'] as string[] },
  { id: 'ops', name: '运维与基础设施', description: '应用服务、容器、定时调度、监控日志、故障快照与主机网络', ids: ['jar', 'nginx', 'monitor', 'logs', 'lan-hosts', 'net-diag'] as string[] },
  { id: 'collab', name: '协作与文档', description: '开发手册、知识库、脚本模板与局域网传输', ids: ['transfer', 'file-shares'] as string[] },
] as const;

export type SharedModuleGroupId = typeof sharedModuleGroups[number]['id'];
export const defaultPinnedSharedModules: readonly WorkspaceModuleId[] = ['projects', 'http', 'jar', 'logs', 'lan-hosts'];

export function sharedGroupFor(id: WorkspaceModuleId) {
  return sharedModuleGroups.find((g) => (g.ids as readonly string[]).includes(id)) ?? sharedModuleGroups[0];
}


export function normalizeSharedModuleOrder(value: unknown, defaults: readonly WorkspaceModuleId[] = workspaceModules.map(item => item.id)): WorkspaceModuleId[] {
  const saved = Array.isArray(value) ? value.filter((id): id is WorkspaceModuleId => defaults.includes(id)) : [];
  return [...new Set([...saved, ...defaults])];
}

export const categories = [
  { name: '结构化数据', key: 'data', description: '整理数据与配置文件', ids: [...analysisTools.filter(tool => tool.category === '结构化数据').map(tool => tool.id), 'json', 'yaml', 'xml', 'csv-json', 'json-csv', 'json-path', 'json-schema', 'env', 'properties', 'json-lines', 'markdown-table'] },
  { name: '代码与查询', key: 'code', description: '转换类型、生成请求代码与整理查询', ids: [...analysisTools.filter(tool => tool.category === '代码与查询').map(tool => tool.id), 'json-code', 'type-json', 'sql', 'http-code', 'http-status', 'semver'] },
  { name: '编码与解析', key: 'encode', description: '编码转换与地址解析', ids: [...analysisTools.filter(tool => tool.category === '编码与解析').map(tool => tool.id), 'base64', 'gzip', 'url', 'html', 'url-inspect', 'query-string', 'unicode', 'qr-code'] },
  { name: '文本与匹配', key: 'text', description: '比较、匹配与清理文本', ids: [...analysisTools.filter(tool => tool.category === '文本与匹配').map(tool => tool.id), 'diff', 'regex', 'text', 'text-stats'] },
  { name: '时间与数值', key: 'utility', description: '时间、数字、子网与地理坐标的计算', ids: [...analysisTools.filter(tool => tool.category === '时间与数值').map(tool => tool.id), 'timestamp', 'radix', 'cron', 'ipv4'] },
  { name: '安全与标识', key: 'security', description: '摘要、权限、令牌与安全随机数', ids: [...analysisTools.filter(tool => tool.category === '安全与标识').map(tool => tool.id), 'hash', 'password', 'jwt', 'uuid', 'ulid', 'hmac', 'chmod'] },
  { name: '颜色与设计', key: 'color', description: '取色、搭配与视觉探索', ids: [...analysisTools.filter(tool => tool.category === '颜色与设计').map(tool => tool.id), 'screen-capture', 'color-picker', 'color-convert', 'color-palette', 'color-gradient', 'color-contrast', 'color-mix', 'css-unit', 'css-flex', 'css-motion-shadow'] },
];

export const aliases: Partial<Record<ToolId, string>> = {
  'binary-struct': '二进制 hex 结构体 位域 elf pe macho png modbus crc16 解析 解剖',
  'repro-anonymize': '保形 脱敏 可逆 复现 替换 字典 匿名化 sql json 日志',
  'state-rbac-verify': '状态机 fsm 死胡同 环路 rbac 权限 策略 冲突 越权 验证',
  'trace-stitch': '多源 日志 调用链 链路 trace 甘特 时钟 倒挂 重试 因果 拼装',
  'vision-sim': '色盲 无障碍 视觉 模拟 仿真 灰度 强光 低视力 热图 deuteranopia',
  'har-waterfall': 'har 请求 耗时 瀑布 性能 waterfall',
  pseudonym: '脱敏 一致性 替名 假名 匿名化',
  invisible: '不可见 隐形 零宽 控制字符 zwsp bom',
  'http-raw': 'http 原始报文 multipart form-data sse event-stream chunked 抓包',
  'template-render': '模板 批量 渲染 mustache handlebars 生成 sql nginx',
  'log-analyze': '日志 离线 分析 nginx access jsonl logfmt p95 慢接口',
  'route-match': '路由 location nginx glob 通配符 express 路径 匹配',
  'secret-scan': '敏感 密钥 泄露 扫描 脱敏 ak sk 私钥 身份证 手机号 secret',
  snowflake: '雪花 id snowflake 64位 分布式 解析 生成',
  'cors-csp': 'cors csp 跨域 预检 安全策略 content-security-policy',
  'otp-debug': 'totp hotp otp 2fa mfa 动态口令 验证码 otpauth',
  'css-motion-shadow': 'css 动效 贝塞尔 cubic-bezier 缓动 阴影 box-shadow 可视化',
  xml: 'xml 格式化 压缩 配置 svg pom', gzip: 'gzip gunzip 压缩 解压 base64',
  ipv4: 'ipv4 cidr subnet 子网 掩码 网络 广播 主机 ip', chmod: 'chmod unix linux 权限 八进制 rwx setuid sticky',
  ulid: 'ulid 唯一 标识 可排序 时间 生成 解析', 'text-stats': '文本 统计 分析 字数 字节 行数 emoji unicode analyzer',
  'json-path': '提取 查询 jsonpath selector', 'json-schema': '结构 校验 schema draft',
  'query-string': '参数 query params searchparams', 'http-code': '接口 请求 fetch axios curl api snippet',
  cron: '定时 调度 crontab schedule', env: '环境 变量 dotenv 配置', properties: 'java spring 配置',
  hmac: '签名 密钥 sha 认证 signature', unicode: '转义 中文 unicode escape',
  'css-unit': '前端 单位 px rem em vw 响应式', 'http-status': '接口 状态码 response status',
  json: '格式化 压缩 校验 美化 字符串 转义 反转义 formatter pretty stringify parse', yaml: 'yml 配置 config',
  'csv-json': '表格 导入 excel tsv', 'json-csv': '表格 导出 excel tsv',
  'json-code': 'json java typescript ts 实体类 pojo record bean interface 类型 生成',
  'type-json': 'java typescript ts interface record 实体类 转json mock 示例 反向',
  base64: '解码 编码 decode encode', url: '地址 转义 百分号 percent',
  'url-inspect': '地址 链接 参数 query params', html: '实体 转义 escape',
  diff: '差异 比较 对比 compare patch', regex: '正则 匹配 替换 regexp',
  text: '文本 驼峰 去重 排序 大小写 case', timestamp: '日期 时间 unix epoch timezone',
  radix: '进制 二进制 十六进制 bigint hex binary', hash: '文件 批量 SHA256SUMS 摘要 校验 sha checksum digest',
  password: '密码 随机 安全 secret', jwt: '令牌 token header payload', uuid: '标识 唯一 guid',
  'screen-capture': '截图 屏幕截图 截屏 截图工具 窗口截图 截长图 滚动截图 截图标注 贴图 马赛克 screen capture screenshot',
  'color-picker': '颜色 图片 吸管 picker', 'color-convert': '颜色 hex rgb hsl hsv cmyk',
  'color-palette': '配色 色阶 palette', 'color-gradient': '渐变 gradient css',
  'color-contrast': '对比度 无障碍 wcag', 'color-mix': '混色 插值 blend',
};

export function categoryFor(id: string): string {
  return categories.find(category => category.ids.includes(id))?.name ?? '结构化数据';
}

// A host build documents the same entries as a fresh profile.
export const coreCategories = categories.map(c=>({...c,ids:c.ids.filter(id=>builtInToolIds.has(id))})).filter(c=>c.ids.length);
export const coreWorkspaces = workspaceModules.filter(item=>builtInWorkspaces.has(item.id));
