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
  { id: 'git', name: 'Git 仓库管理', description: '选择文件批量暂存或按差异块暂存，提交并预览推送，在提交图查看分叉、合并、分支与标签。支持克隆、冲突处理和逐仓库授权。', category: '工作台', badge: '共享' },
  { id: 'dev-docs', name: '开发文档管理', description: '按文件夹收藏与编写开发文档，全文检索说明、命令和用法示例，查看历史版本。', category: '工作台', badge: '共享' },
  { id: 'knowledge', name: '团队知识库', description: '按目录、项目和标签组织团队知识，在独立 Markdown 写作页编辑、恢复草稿，批量引用文档与实例，搜索正文并分享章节链接。', category: '工作台', badge: '共享' },
  { id: 'project-todos', name: '待办清单', description: '像编辑文本文件一样管理待办，支持分组、标签、快捷键、归档、清单导入导出及局域网共享。', category: '工作台', badge: '共享' },
  { id: 'project-archive', name: '代码项目打包', description: '把代码项目压缩成 ZIP 或 tar.gz。可选择授权文件夹，设置排除规则和保存目录，将多个项目合并或分别打包。', category: '工作台', badge: '共享' },
  { id: 'file-shares', name: '本机文件共享管理', description: '通过共享清单和详情查看状态、端口和文件范围，管理多项只读共享并在网页下载文件或文件夹 ZIP。', category: '工作台', badge: '共享' },
  { id: 'transfer', name: '局域网快传', description: '电脑与手机之间、两台电脑之间均可传送文件。默认凭密码在线直传，需要离线取件或发送文字、链接时可选支持断点续传的主机暂存。支持通过局域网 IP 和端口直接打开快传页。', category: '工作台', badge: '共享' },
  { id: 'mock', name: '接口模拟服务', description: '按 Schema 或模板生成局域网 HTTP 响应，按请求字段切换场景，查看命中原因并重放请求。项目基础地址支持共享数据集的增删改查。', category: '工作台', badge: '共享' },
  { id: 'relay', name: '跨网路由与隧道', description: '填写跳板机 A 的 IPv4，一键为访问设备配置网段路由或 WireGuard 隧道，用原 IP 访问局域网服务。可取消部署并恢复网络设置。也支持双主机路由和指定服务转发。', category: '工作台', badge: '共享' },
  { id: 'whiteboard', name: '截图协作白板', description: '在共享截图或空白画布上同步绘制、圈选、连箭头和文字标注，可导出 PNG。', category: '工作台', badge: '共享' },
  { id: 'nginx', name: 'Nginx 配置', description: '按主机分组管理本机和远程 Windows / Linux 实例，支持配置草稿检查、影响确认、备份、应用及失败恢复。', category: '工作台', badge: '共享' },
  { id: 'jar', name: '服务管理', description: '按主机管理 Java JAR、npm 项目、可执行程序和解释器脚本，关联项目中心入口，替换服务文件并管理启停、日志、健康检查和系统自启。', category: '工作台', badge: '共享', group: 'ops' },
  { id: 'lan-hosts', name: '远程主机与终端', description: '创建 SSH、Telnet、串口、FTP/FTPS、SFTP、VNC、RDP 和 DevKit 共享会话，支持内嵌远程桌面、SFTP 双栏文件传输与队列、主机发现、端口监控与网络唤醒。', category: '工作台', badge: '共享', group: 'ops' },
  { id: 'db-workbench', name: '数据库与缓存工作台', description: '管理 Redis、SQLite、MySQL 与 PostgreSQL 连接档案，支持前缀 Key 浏览、表结构检查、只读 SQL/命令执行、结果分页与查询收藏，写操作独立授权。', category: '工作台', badge: '共享', group: 'api-data' },
  { id: 'containers', name: '容器与 Compose 管理', description: '登记 Docker / Podman Compose 项目目录，编辑与备份编排 YAML，查看容器状态与限量日志，按授权执行启停、重建与拉取。', category: '工作台', badge: '共享', group: 'ops' },
  { id: 'cron-jobs', name: '定时任务调度中心', description: '统一管理跨平台定时脚本与批处理任务，预览未来触发时间，支持手动触发、超时控制、执行历史留痕及四平台系统调度片段导出。', category: '工作台', badge: '共享', group: 'ops' },
  { id: 'env-vault', name: '团队环境配置与密钥中心', description: '按项目与环境集中维护变量与密钥，支持敏感值默认掩码、授权明文查看审计、版本历史、环境差异对照与 .env / JSON 导出。', category: '工作台', badge: '共享', group: 'dev' },
  { id: 'runbooks', name: '运维脚本库与参数化手册', description: '沉淀团队排障与巡检模板，使用 {{参数}} 表单动态生成最终命令并标注风险等级，支持授权后在主机执行并记录结果。', category: '工作台', badge: '共享', group: 'collab' },
  { id: 'audit-release', name: '发布单与操作审计中心', description: '汇总跨模块共享与运维操作审计时间线，维护包含核查清单、关联模块与回滚预案的团队发布单。', category: '工作台', badge: '共享', group: 'dev' },
  { id: 'net-diag', name: 'Hosts 与端口进程管理', description: '维护可切换的多套 Hosts 方案并自动备份系统 hosts，实时查看 Windows / Linux / macOS 监听端口与占用进程并支持授权终止。', category: '工作台', badge: '共享', group: 'ops' },
  { id: 'traffic-proxy', name: 'HTTP 代理与故障注入', description: '管理多个可同时运行的 HTTP 反向代理，按代理查看联调流量，按路径注入延迟抖动、状态码、弱网限速、TCP 断流或 JSON 改写，一键导出 HAR 或固化为 Mock。', category: '工作台', badge: '共享', group: 'api-data' },
  { id: 'incident-blackbox', name: '故障快照与复盘', description: '一键并发采集脱敏日志、应用服务、监控、容器、监听端口与配置键快照，支持多源时钟校准时间线、团队协作批注及一键沉淀复盘到知识库。', category: '工作台', badge: '共享', group: 'ops' },
  { id: 'protocol-lab', name: '网络与串口协议调试', description: '统一调试 WebSocket、SSE、TCP 客户端/模拟服务端、UDP 与本机串口，内置声明式二进制帧位域解码与非 HTTP 自动应答 Mock 引擎。', category: '工作台', badge: '共享', group: 'api-data' },
  { id: 'fleet-radar', name: '多机环境基线比对', description: '并发采集本机、SSH 远程主机或离线导入的环境基线指纹，以横向矩阵标红 OS/glibc/运行时/时钟偏移与目录哈希漂移，并导出验收报告。', category: '工作台', badge: '共享', group: 'ops' },
] as const;

export type WorkspaceModuleId = typeof baseModules[number]['id'];
export type WorkspaceModule = {
  id: WorkspaceModuleId; name: string; description: string; category: string;
  badge: string; group?: string;
};
export const workspaceModules: WorkspaceModule[] = [...baseModules];

export const sharedModuleGroups = [
  { id: 'dev', name: '项目与研发', description: '项目入口、代码仓库、配置密钥与发布追踪', ids: ['projects', 'git', 'env-vault', 'project-todos', 'audit-release'] as const },
  { id: 'api-data', name: '接口与数据', description: 'API 调试、接口模拟、流量代理、实时协议与数据库查询', ids: ['http', 'mock', 'traffic-proxy', 'protocol-lab', 'db-workbench'] as const },
  { id: 'ops', name: '运维与基础设施', description: '应用服务、容器、定时调度、监控日志、故障快照与主机网络', ids: ['jar', 'nginx', 'containers', 'cron-jobs', 'monitor', 'logs', 'incident-blackbox', 'lan-hosts', 'fleet-radar', 'net-diag', 'relay'] as const },
  { id: 'collab', name: '协作与文档', description: '开发手册、知识库、脚本模板与局域网传输', ids: ['dev-docs', 'knowledge', 'runbooks', 'transfer', 'project-archive', 'file-shares', 'whiteboard'] as const },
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
  { name: '结构化数据', key: 'data', description: '整理数据与配置文件', ids: [...analysisTools.filter(tool => tool.category === '结构化数据').map(tool => tool.id), 'json', 'yaml', 'xml', 'csv-json', 'json-csv', 'json-path', 'json-schema', 'mock-data', 'env', 'properties', 'json-lines', 'markdown-table'] },
  { name: '代码与查询', key: 'code', description: '转换类型、生成请求代码与整理查询', ids: [...analysisTools.filter(tool => tool.category === '代码与查询').map(tool => tool.id), 'json-code', 'type-json', 'sql', 'code-format', 'http-code', 'http-status', 'semver'] },
  { name: '编码与解析', key: 'encode', description: '编码转换与地址解析', ids: [...analysisTools.filter(tool => tool.category === '编码与解析').map(tool => tool.id), 'base64', 'gzip', 'url', 'html', 'url-inspect', 'query-string', 'unicode', 'qr-code'] },
  { name: '文本与匹配', key: 'text', description: '比较、匹配与清理文本', ids: [...analysisTools.filter(tool => tool.category === '文本与匹配').map(tool => tool.id), 'diff', 'regex', 'text', 'text-stats'] },
  { name: '时间与数值', key: 'utility', description: '时间、数字、子网与地理坐标的计算', ids: [...analysisTools.filter(tool => tool.category === '时间与数值').map(tool => tool.id), 'timestamp', 'radix', 'cron', 'ipv4', 'geo-coordinates'] },
  { name: '安全与标识', key: 'security', description: '摘要、权限、令牌与安全随机数', ids: [...analysisTools.filter(tool => tool.category === '安全与标识').map(tool => tool.id), 'hash', 'password', 'jwt', 'uuid', 'ulid', 'hmac', 'chmod'] },
  { name: '颜色与设计', key: 'color', description: '取色、搭配与视觉探索', ids: [...analysisTools.filter(tool => tool.category === '颜色与设计').map(tool => tool.id), 'color-picker', 'color-convert', 'color-palette', 'color-gradient', 'color-contrast', 'color-mix', 'css-unit', 'css-flex', 'css-motion-shadow'] },
];

export const aliases: Partial<Record<ToolId, string>> = {
  'binary-struct': '二进制 hex 结构体 位域 elf pe macho png modbus crc16 解析 解剖',
  'ddl-impact': 'ddl alter 锁表 变更 风险 迁移 回滚 达梦 金仓 mysql postgresql',
  'repro-anonymize': '保形 脱敏 可逆 复现 替换 字典 匿名化 sql json 日志',
  'state-rbac-verify': '状态机 fsm 死胡同 环路 rbac 权限 策略 冲突 越权 验证',
  'trace-stitch': '多源 日志 调用链 链路 trace 甘特 时钟 倒挂 重试 因果 拼装',
  'vision-sim': '色盲 无障碍 视觉 模拟 仿真 灰度 强光 低视力 热图 deuteranopia',
  'har-waterfall': 'har 请求 耗时 瀑布 性能 waterfall',
  pseudonym: '脱敏 一致性 替名 假名 匿名化',
  invisible: '不可见 隐形 零宽 控制字符 zwsp bom',
  'sqlite-inspect': 'sqlite db sqlite3 数据库 离线 表结构 查看',
  'sql-dialect': 'sql 方言 达梦 dm8 金仓 kingbase oracle mysql postgresql 迁移 ddl',
  'http-raw': 'http 原始报文 multipart form-data sse event-stream chunked 抓包',
  'template-render': '模板 批量 渲染 mustache handlebars 生成 sql nginx',
  'log-analyze': '日志 离线 分析 nginx access jsonl logfmt p95 慢接口',
  'route-match': '路由 location nginx glob 通配符 express 路径 匹配',
  'secret-scan': '敏感 密钥 泄露 扫描 脱敏 ak sk 私钥 身份证 手机号 secret',
  'coord-convert': '坐标系 wgs84 gcj02 bd09 火星 百度 wkt polyline 地图',
  snowflake: '雪花 id snowflake 64位 分布式 解析 生成',
  'cors-csp': 'cors csp 跨域 预检 安全策略 content-security-policy',
  'otp-debug': 'totp hotp otp 2fa mfa 动态口令 验证码 otpauth',
  'css-motion-shadow': 'css 动效 贝塞尔 cubic-bezier 缓动 阴影 box-shadow 可视化',
  'font-inspect': '字体 ttf otf woff woff2 字符覆盖 opentype cmap 预览',
  'mock-data': 'mock 测试 数据 随机 中文 批量 faker seed schema',
  'geo-coordinates': '地图 经纬度 坐标 度分秒 DMS GPS 圆心 半径 圆周 四方向 geographic latitude longitude WGS84 提取 清洗',
  xml: 'xml 格式化 压缩 配置 svg pom', gzip: 'gzip gunzip 压缩 解压 base64',
  ipv4: 'ipv4 cidr subnet 子网 掩码 网络 广播 主机 ip', chmod: 'chmod unix linux 权限 八进制 rwx setuid sticky',
  ulid: 'ulid 唯一 标识 可排序 时间 生成 解析', 'text-stats': '文本 统计 分析 字数 字节 行数 emoji unicode analyzer',
  'code-format': '前端 格式化 美化 排版 prettier javascript typescript js jsx ts tsx html css scss',
  'proto-diff': 'protobuf proto2 proto3 protoc 消息 编码 解码 序列化 反序列化 描述符 FileDescriptorSet',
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
