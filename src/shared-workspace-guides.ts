import type { WorkspaceModuleId } from './catalog';

export interface GuidePlaybook {
  title: string;
  badge?: string;
  summary: string;
  steps: string[];
  code?: { label: string; content: string };
}

export interface SharedWorkspaceGuide {
  id: WorkspaceModuleId;
  tagline: string;
  summary: string;
  scenarios: string[];
  prerequisites: string[];
  steps: { title: string; detail: string }[];
  playbooks: GuidePlaybook[];
  permissions: { key: string; detail: string }[];
  storage: string;
  tips: string[];
  related: WorkspaceModuleId[];
  keywords: string[];
}

export const sharedWorkspaceGuides: Partial<Record<WorkspaceModuleId, SharedWorkspaceGuide>> = {
  projects: {
    id: 'projects',
    tagline: '按环境档案管理项目入口、变量与关联运维总览',
    summary: '集中维护开发、测试、预发、生产等多套环境档案中的项目入口与 URL 模板，并把同一项目的 API 集合、应用服务、Nginx 实例和监控项串联到一个运维总览视图。',
    scenarios: [
      '团队统一管理数十个业务系统在不同环境（开发/测试/生产）的访问地址，避免口口相传和书签过期。',
      '在同一张项目卡片上直接探活入口状态、跳去查看服务日志、Nginx 配置或近期监控故障。',
      '对比 2–4 套环境档案的入口、变量与缺失项，核对发版前环境是否齐备。',
    ],
    prerequisites: [
      '桌面端开箱即用；共享网页由共享主机发起入口探活，浏览器点击入口链接则在访客本地打开。',
      '若要从项目运维总览跳转应用服务、Nginx 或监控，需在「局域网共享」中同时授予对应栏目的访问权限。',
    ],
    steps: [
      { title: '创建环境档案', detail: '左侧新建或复制档案（如「测试环境」「生产环境」），在档案变量中维护公共域名、网关 IP 或端口变量（如 {{host}}）。' },
      { title: '登记项目入口与关联资源', detail: '点击「新建项目」，填写名称、档案内唯一编码、分组与 URL 模板；展开「关联运维资源」可绑定 HTTP 接口项目、应用服务、Nginx 实例和监控项。' },
      { title: '手动探活与批量操作', detail: '点击卡片「探活」或「全部探活」检测状态码与响应耗时（停用项自动跳过）；支持按分组筛选及勾选后的批量启停、批量删除（自动先备份）。' },
      { title: '多档案对比与备份恢复', detail: '点击「对比方案」选择 2–4 份档案横向核对差异并导出 JSON 报告；系统自动保留最近 30 份快照，支持命名备份和导入前差异预览。' },
    ],
    playbooks: [
      {
        title: '用档案变量一键复用多套环境入口',
        badge: '最佳实践',
        summary: '在项目 URL 模板中使用变量占位符，复制档案后只需修改一次变量即可切换整套环境地址。',
        steps: [
          '在「测试环境」档案中定义变量 gateway = http://10.10.2.20:8080。',
          '项目地址模板填写 {{gateway}}/admin?env={{envName}}，预览确认解析结果。',
          '复制档案为「预发环境」，只修改 gateway 变量即可生成整套预发入口。',
        ],
        code: {
          label: 'URL 模板与变量示例',
          content: '变量：gateway = http://10.10.2.20:8080\nURL 模板：{{gateway}}/portal/dashboard?tenant={{tenant}}',
        },
      },
    ],
    permissions: [
      { key: '查看项目', detail: '允许浏览档案、项目清单与打开入口链接。' },
      { key: '编辑项目与档案', detail: '允许新增、修改、导入导出、删除项目与恢复快照。' },
      { key: '手动入口探活', detail: '允许由共享主机发起 HTTP(S) 探活检测。' },
      { key: '下载工作台配置备份', detail: '允许在顶栏下载主机 configs 目录的完整 ZIP 备份。' },
    ],
    storage: 'configs/projects/（projects.json 存索引与快照，每个档案独立为 profile-<id>.json）。',
    tips: [
      '从项目卡片运维总览跳到应用服务、Nginx 或日志后，顶部会出现「返回项目」条，点击可直接回到原卡片。',
      '探活由运行 DevKit 的共享主机发起，若入口使用 127.0.0.1 或内网域名，以主机网络视角为准。',
    ],
    related: ['http', 'jar', 'nginx', 'monitor', 'env-vault'],
    keywords: ['项目入口', '档案', '探活', '环境对比', '运维总览'],
  },





  http: {
    id: 'http',
    tagline: '可局域网共享的 API 项目、接口设计、文档生成与在线调试工作台',
    summary: '集接口定义、目录管理、环境变量、在线请求调试（含 multipart 文件上传）、响应 Schema 校验、集合回归测试与 OpenAPI/Swagger 导入导出于一体的完整接口工作台。',
    scenarios: [
      '团队离线维护内部 API 文档与调试用例，无需依赖云端账号或把内网接口上传第三方。',
      '一键导入 Swagger / OpenAPI JSON 或 YAML 生成全套接口文档，或导出 Markdown 发给对接方。',
      '使用接口集合回归测试批量跑通核心链路，并用 JSON Schema 自动校验响应结构。',
    ],
    prerequisites: [
      '全部界面与接口文档离线可用；只有点击「发送」时才由主机向目标服务发起 HTTP(S) 请求。',
      '共享网页访问时，请求由共享主机发出（目标地址里的 127.0.0.1 指共享主机）。',
    ],
    steps: [
      { title: '新建或导入 API 项目', detail: '在「接口项目」新建项目并设置环境变量（如 {{baseUrl}}、{{token}}），或直接导入 OpenAPI / Swagger / 备份 JSON。' },
      { title: '设计与文档化接口', detail: '按目录维护接口的方法、路径、请求头、Query、JSON/Multipart 正文与响应 Schema；可随时切到「文档」视图查阅或导出 Markdown。' },
      { title: '运行调试与校验', detail: '切到「运行」填写参数并发起请求，查看响应状态码、耗时、格式化正文与 Schema 校验结果；临时请求可使用「快速请求」并支持生成 Fetch / Axios / cURL 代码。' },
      { title: '集合批量回归', detail: '在目录或集合视图连续执行多个接口，快速核对断言与响应结构是否被本次改动破坏。' },
    ],
    playbooks: [
      {
        title: '配合「HTTP 代理与故障注入」联调与补录文档',
        badge: '联动推荐',
        summary: '先抓真实请求，再把接口导入工作台沉淀为长期回归用例。',
        steps: [
          '在「HTTP 代理与故障注入」抓到前端发出的真实请求，点击「复制 cURL」。',
          '在「HTTP 调试」导入该请求或直接粘贴到工作台总览转入，补充环境变量 {{baseUrl}} 并保存。',
          '接口结构稳定后导出 OpenAPI 或直接导入「接口模拟服务」供前端并行开发。',
        ],
      },
    ],
    permissions: [
      { key: '查看接口文档', detail: '只读浏览接口项目与文档（自动剥离敏感凭据字段）。' },
      { key: '编辑接口与环境', detail: '允许新增、修改、导入导出与保存接口项目（带版本冲突校验）。' },
      { key: '发送调试请求', detail: '允许经共享主机向目标接口发送 HTTP(S) 请求。' },
    ],
    storage: 'configs/http/api-workspace.json（含快照与原子写入保护）；共享网页「快速请求」集合独立保存在访客浏览器本地。',
    tips: [
      '「HTTP 调试」作为主动发请求的客户端，适合验证单个接口；若要拦截前端/App 正在发出的流量并做故障注入，请使用「HTTP 代理与故障注入」。',
    ],
    related: ['mock', 'traffic-proxy', 'projects'],
    keywords: ['http', 'api', '接口调试', 'openapi', 'swagger', 'schema', 'multipart'],
  },





  jar: {
    id: 'jar',
    tagline: '跨主机管理 Java JAR、npm 项目、可执行程序与脚本的启停、热替换、日志与自启',
    summary: '按本机与远程主机分组管理各类业务进程服务：统一配置启动参数、环境变量档案、健康检查、崩溃重启、日志轮转与系统自启，支持安全替换 JAR/程序包并自动备份，以及多人实时控制台（独占输入租约）。',
    scenarios: [
      '开发测试机同时跑着十几个 Spring Boot JAR 和 Node.js 服务，一页查看全部状态并一键启停/重启。',
      '发版时通过界面直接上传替换新 JAR 包并自动保留旧备份，出问题一键恢复上一版本。',
      '集中管理远程 Windows/Linux 服务器上的应用进程，在共享网页按授权给同事开放日志或重启能力。',
    ],
    prerequisites: [
      '运行 Java JAR / npm / Python / Node 脚本需在对应目标主机安装相应运行时。',
      '管理远程主机需先在「远程主机与终端」保存 DevKit 共享或 SSH 连接并勾选「服务管理」。',
    ],
    steps: [
      { title: '添加应用服务', detail: '点击「添加服务」，选择目标主机（本机或已保存的远程主机），选择类型（Java JAR / npm 项目 / 可执行程序 / 解释器脚本）并填写程序路径、工作目录、JVM/应用参数。' },
      { title: '配置健康检查与自启', detail: '在设置表单按需展开「健康检查」「日志轮转与崩溃重启」和「系统自启」（自动适配 Windows 任务计划 / Linux systemd / macOS LaunchAgent）。' },
      { title: '启停、控制台与替换包', detail: '点击启动/停止/重启，打开「控制台」实时查看输出（控制台输入实行单人租约防冲突）；发版时点击「替换服务文件」上传新包并自动备份旧文件。' },
    ],
    playbooks: [
      {
        title: '通过 SSH 离线接管远程主机服务',
        badge: '多机运维',
        summary: '远程服务器无需手动安装 DevKit 客户端，通过 SSH 自动离线部署便携守护进程。',
        steps: [
          '在「远程主机与终端」添加目标机的 SSH 连接、核对主机指纹，并勾选启用「服务管理」。',
          '回到「服务管理」点「添加服务」，目标主机选择该 SSH 机器即可浏览远端目录登记 JAR/脚本。',
          'DevKit 自动识别目标架构（Windows x64 / Linux amd64 / Linux ARM64 含麒麟）并上传自带便携运行时接管启停与日志。',
        ],
      },
    ],
    permissions: [
      { key: '查看服务状态', detail: '查看实例清单、运行状态与自启状态（未授权编辑时隐藏敏感环境变量与启动参数）。' },
      { key: '编辑服务配置与替换文件', detail: '允许登记、修改、删除实例、替换程序包及恢复备份。' },
      { key: '运行控制', detail: '允许启停重启、触发健康检查、控制台输入与配置系统自启。' },
    ],
    storage: 'configs/jar/ 保存实例档案、环境与程序备份。',
    tips: [
      '可在工作台总览直接粘贴 `java -jar app.jar`、`npm run start`、`python3 main.py` 命令自动预填新建服务表单。',
      '控制台输入权同一时间仅一人持有，关闭窗口或断线 20 秒后自动释放，不影响应用继续运行。',
    ],
    related: ['lan-hosts', 'logs', 'monitor', 'projects', 'nginx'],
    keywords: ['jar', 'java', 'npm', '服务管理', '进程', '热替换', '自启', '控制台'],
  },

  nginx: {
    id: 'nginx',
    tagline: '多主机 Nginx 实例配置编辑、语法预检、自动备份、安全应用与失败回滚',
    summary: '按本机与远程主机分组管理多套 Nginx 实例，在修改配置前提供语法检查（nginx -t）、影响预览与自动备份，应用失败时可一键恢复旧配置，避免线上网关误配宕机。',
    scenarios: [
      '可视化维护多台服务器的 Nginx 反向代理和上游 upstream，统一语法检查后再重载。',
      '修改前自动留存历史备份，配置出错随时对比并回退。',
      '在共享网页按授权拆分「只读查看」「编辑草稿」与「检查/重载/启停」权限。',
    ],
    prerequisites: [
      '目标主机需已安装对应系统与架构的 `nginx` 可执行程序；管理远程实例需先在「远程主机与终端」登记连接并勾选「Nginx 配置」。',
    ],
    steps: [
      { title: '添加 Nginx 实例', detail: '点击「添加实例」，选择本机或远程主机，指定 nginx 可执行程序与主配置文件路径（或新建一套配置目录）。' },
      { title: '编辑配置与语法预检', detail: '支持源码直接编辑和结构化字段查看；保存前点击「检查配置」执行 `nginx -t` 验证语法与引用路径。' },
      { title: '备份、应用与重载', detail: '确认影响后点击「应用并重载」，系统先自动备份原文件再写入并执行平滑 reload；若重载失败可立即恢复备份。' },
    ],
    playbooks: [
      {
        title: '安全修改线上/测试 Nginx 配置流程',
        badge: '防误操作',
        summary: '始终遵循「先预检 → 再备份应用 → 看错误日志」三步走。',
        steps: [
          '修改完配置草稿后先点「检查配置」，确认无语法错误或端口冲突。',
          '点击「应用并重载」，观察实例状态与返回输出。',
          '如需排查转发路径，可从实例详情直接跳转「日志中心」查看对应的 access.log / error.log。',
        ],
      },
    ],
    permissions: [
      { key: '查看实例与配置', detail: '只读浏览已登记实例、配置文件与历史备份（不触发任何可执行文件）。' },
      { key: '编辑配置与备份', detail: '允许登记/修改实例、保存配置草稿与恢复备份。' },
      { key: '运行与重载管理', detail: '允许执行配置检查、启动、重载与优雅停止。' },
    ],
    storage: 'configs/nginx/ 保存实例注册表与历史备份，实际生效配置仍位于你登记的原路径。',
    tips: [
      '展开实例顶部的「实例路径」可随时核对完整主配置路径、nginx 程序路径与 PID 文件位置。',
    ],
    related: ['lan-hosts', 'logs', 'projects', 'jar'],
    keywords: ['nginx', '反向代理', 'upstream', 'reload', '配置管理'],
  },



  monitor: {
    id: 'monitor',
    tagline: '定时 HTTP(S) / TCP 可用性检测、证书到期提醒、维护窗口与 Webhook 告警',
    summary: '由主机按 10 秒至 24 小时间隔执行 HTTP(S) 或 TCP 连通性检测，可直接关联项目入口、应用服务健康检查或远程主机端口，统一记录故障、恢复、响应趋势、维护窗口与 HTTPS 证书到期提醒。',
    scenarios: [
      '持续巡检测试/预发/内网核心服务可用性，连续失败达到阈值才告警，避免网络瞬断误报。',
      '提前 30 天与 7 天收到 HTTPS 证书到期 Webhook 提醒，防止证书过期导致业务中断。',
      '发版期间设置「维护窗口」，暂停期间告警且在时间线上清晰留痕。',
    ],
    prerequisites: [
      '监控由运行 DevKit 的主机（或独立 Node 服务）在后台持续执行，最小化到托盘或关闭共享网页均不中断；完全退出主机进程后停止。',
    ],
    steps: [
      { title: '添加监控项', detail: '点击「添加监控」，可填自定义 HTTP(S) / TCP 地址，或直接选择「关联项目入口」「关联应用服务」或「关联远程主机端口」。' },
      { title: '设置间隔、阈值与预期状态码', detail: '配置检测间隔（10s–24h）、超时（1–60s）、连续失败确认次数与 HTTP 预期状态码（默认 2xx/3xx）。' },
      { title: '配置维护窗口与 Webhook', detail: '按需配置维护窗口抑制发版告警；在 Webhook 设置中填写企微/钉钉/飞书/自建回调 URL 并开启故障恢复和证书到期提醒。' },
      { title: '查看趋势与故障时间线', detail: '选中监控项查看 24 小时成功率、平均耗时、最近 60 次响应曲线（支持拖动读数）及故障恢复时间线。' },
    ],
    playbooks: [
      {
        title: '故障发生时一键进入「故障快照与复盘」',
        badge: '应急联动',
        summary: '监控发现服务不可用时，第一时间冻结多源现场快照供事后定位根因。',
        steps: [
          '在「监控中心」确认告警发生时间与异常服务。',
          '切到「故障快照与复盘」点击「采集故障快照」，并发抓取告警时刻的日志、服务状态、容器、端口与配置摘要。',
          '结合时间线定位根因后，一键生成复盘文档沉淀到「团队知识库」。',
        ],
      },
    ],
    permissions: [
      { key: '查看监控与历史', detail: '查看监控状态、趋势图与故障恢复记录。' },
      { key: '编辑暂停中的监控', detail: '允许维护监控配置、关联来源与维护窗口。' },
      { key: '启用、暂停与立即检测', detail: '允许启停监控项及手动发起一次立即检测。' },
    ],
    storage: 'configs/monitor/monitors.json（每项最多保留最近 1,440 次且不超过 7 天的样本及最近 100 次故障）。',
    tips: [
      'HTTP 检测仅读取响应头不消费大体积正文，最多跟随 5 次重定向并校验证书有效期。',
    ],
    related: ['projects', 'jar', 'lan-hosts', 'incident-blackbox'],
    keywords: ['监控', '巡检', '探活', 'webhook', '证书到期', 'tcp', 'http'],
  },

  logs: {
    id: 'logs',
    tagline: '按主机聚合服务日志、控制台输出与 Nginx 日志，四窗并行追踪与故障时段联查',
    summary: '集中查看本机与远程主机上的应用服务文件日志、实时控制台输出及 Nginx access/error 日志，支持最多四窗分屏并行追踪、关键词/级别筛选、主机端脱敏、故障时段联查与限量导出。',
    scenarios: [
      '微服务链路排查时同时开 4 个日志窗口，对照网关 Nginx 与上游 3 个业务服务的实时输出。',
      '线上告警发生后按「故障时段」快速拉取对应时间窗口前后的日志片段并导出。',
      '给测试或研发同事开放脱敏后的只读日志查看，无需把服务器 SSH 密码发给所有人。',
    ],
    prerequisites: [
      '可直接复用已在「服务管理」「Nginx 配置」登记的日志来源，也可手动添加主机上的自定义日志路径。',
    ],
    steps: [
      { title: '选择或添加日志来源', detail: '左侧按主机和类别（应用服务 / 控制台 / Nginx / 自定义文件）勾选需要查看的来源。' },
      { title: '开启追踪与四窗对照', detail: '点选来源加入追踪视图（支持 1–4 窗独立布局），每个窗口可单独暂停/继续追踪、调整预览行数与筛选关键词。' },
      { title: '脱敏开关与限量导出', detail: '默认对敏感字段进行主机端脱敏（有原始日志权限可按需切换）；排查完毕后可限量导出当前筛选片段。' },
    ],
    playbooks: [
      {
        title: '四窗联查网关与下游服务超时问题',
        badge: '排障实战',
        summary: '同屏对比 Nginx 入口日志与下游应用日志，一眼看清耗时卡在网关还是业务服务。',
        steps: [
          '窗口 1 打开 Nginx access.log，窗口 2 打开 Nginx error.log，窗口 3/4 打开对应 Java/Node 服务日志。',
          '在四个窗口的筛选框输入同一个 traceId 或接口路径。',
          '若需把多源原始日志做成带耗时甘特图的因果调用链，复制片段送入离线工具「多源日志调用链分析」。',
        ],
      },
    ],
    permissions: [
      { key: '应用服务日志 / Nginx 日志', detail: '按日志类别独立授权，未授权类别不可查看。' },
      { key: '导出日志', detail: '允许限量下载筛选后的日志文本。' },
      { key: '查看原始未脱敏日志', detail: '高敏权限，关闭时始终由主机端完成脱敏后再下发。' },
    ],
    storage: '来源配置保存在工作台配置中，日志内容实时从目标主机读取，不在中心端全量复制落盘。',
    tips: [
      '性能模式下会适当降低文件日志自动刷新频率以节省 CPU 与网络占用。',
    ],
    related: ['jar', 'nginx', 'monitor', 'incident-blackbox'],
    keywords: ['日志', 'tail', '四窗', '脱敏', 'nginx 日志', '服务日志'],
  },


  'lan-hosts': {
    id: 'lan-hosts',
    tagline: '集中管理 SSH、Telnet、串口、FTP/SFTP、VNC、RDP 与 DevKit 共享会话',
    summary: '既是全功能多协议终端与文件客户端（SSH 终端、SFTP 双栏文件传输队列、桌面内嵌 VNC、RDP、Telnet、串口），也是 DevKit 多机协同的底座——勾选关联后即可让「服务管理」「Nginx 配置」「监控中心」「多机环境基线比对」集中管控远程机器。',
    scenarios: [
      '在一处保存所有开发/测试服务器的 SSH、SFTP、VNC/RDP 连接，双击即开多标签终端并支持全屏沉浸操作。',
      '通过 SFTP 双栏视图拖拽上传/下载整个文件夹，实时查看传输速度、进度条与失败重试队列。',
      '直连网段主机发现、CSV / OpenSSH config 批量导入与局域网网络唤醒（WOL）。',
    ],
    prerequisites: [
      'SSH 和 SFTP 可直接使用。Telnet、FTP/FTPS、VNC 与 RDP 需要在主机上启用相应插件。串口还需匹配主机的驱动和系统权限。桌面 RDP 调用系统客户端（Windows mstsc / Linux Remmina / macOS Windows App）。',
      '共享网页连接 RDP 或经网关连接 VNC 需部署 Apache Guacamole `guacd`（或 VNC 直连共享主机模式）。',
    ],
    steps: [
      { title: '添加或批量导入主机', detail: '点击「添加主机」选择协议、地址、认证方式（密码 / SSH Agent / 私钥 / 跳板机）与分组标签；也可点「发现主机」扫描直连网段，或从 OpenSSH config / CSV 预览导入。' },
      { title: '打开会话与多标签全屏', detail: '双击已保存主机（或选中按 Enter）打开会话；多会话时可点「展开工作区」或「会话全屏」，全屏下鼠标停靠屏幕上沿中央（或按 Alt+Shift+M）唤出切换栏与工具菜单。' },
      { title: 'SFTP 双栏文件传输', detail: '打开 SFTP 会话后左栏浏览本机、右栏浏览远端，右键文件或文件夹上传、下载或加入队列，底部集中管理进度与重试。' },
      { title: '启用多机协同能力', detail: '在主机档案中勾选「服务管理」「Nginx 配置」或点「启用端口监控」，即可把该主机纳入集中管理。' },
    ],
    playbooks: [
      {
        title: '配置 SSH 跳板机与指纹信任',
        badge: '安全连接',
        summary: '内网机器需经堡垒机中转时，直接在档案里关联已保存的跳板机档案。',
        steps: [
          '先登记跳板机的 SSH 连接并点「测试连接」核对并信任其 SSH 主机指纹。',
          '登记目标内网机时在「跳板机」下拉框选择上述跳板机档案，连接时自动复用隧道。',
          '「跨网路由与隧道」「多机环境基线比对」等栏目也会自动复用已确认指纹的 SSH 档案。',
        ],
      },
    ],
    permissions: [
      { key: '查看主机清单', detail: '浏览不含凭据明文的主机清单、分组与标签。' },
      { key: '管理档案 / 诊断 / 终端 / 文件 / 发现 / 唤醒 / 远程桌面', detail: '7 项细粒度权限全部独立开关，凭据仅加密留在主机，网页端写入只写不回显。' },
    ],
    storage: 'configs/lan-hosts/（主机凭据使用独立密钥加密存储）。',
    tips: [
      '桌面与网页 VNC 均支持双向复制粘贴文字（及支持 DIB 的截图）；操作远端 Linux 终端时可勾选「终端复制粘贴」自动把 Ctrl+C/V 映射为终端快捷键。',
      '在总览直接粘贴 `ssh -p 2222 dev@10.0.0.5`、`sftp://...`、`vnc://host:1`、`COM3 115200` 可自动带入新建表单。',
    ],
    related: ['jar', 'nginx', 'fleet-radar', 'relay', 'monitor'],
    keywords: ['ssh', 'sftp', 'vnc', 'rdp', 'telnet', '串口', '终端', '远程主机', '局域网主机', 'wol'],
  },


  'net-diag': {
    id: 'net-diag',
    tagline: '多套 Hosts 方案一键切换与自动备份，实时查看四平台监听端口与占用进程',
    summary: '告别手动翻找系统 hosts 文件和敲各种系统的端口命令：用受管理的区块安全切换多套 Hosts 方案（写入前展示完整差异并自动备份原文件），并在同一界面实时列出 Windows / Linux / macOS 全部监听端口与占用进程，支持授权一键终止。',
    scenarios: [
      '在开发、测试、预发域名映射之间秒级切换，互不污染系统原有的 hosts 内容。',
      '启动服务提示「端口 8080 已被占用」，1 秒搜出占用 PID 与进程名并经确认后终止。',
    ],
    prerequisites: [
      '写入系统 hosts（Windows `System32/drivers/etc/hosts`、Linux/macOS `/etc/hosts`）需要操作系统写入权限（必要时以管理员/具备写权限账户运行）。',
      '端口探测自动适配 Windows (`netstat`/`tasklist`)、Linux (`ss`/`lsof`) 与 macOS (`lsof`)。',
    ],
    steps: [
      { title: '维护多套 Hosts 方案', detail: '点击「新建方案」，填写方案名和映射行（如 `127.0.0.1 api.local`），可通过侧栏开关灵活组合启用多套方案。' },
      { title: '差异预览与安全写入', detail: '点击「预览并应用到系统 Hosts」，弹窗会并排展示当前系统 hosts 与合并后的目标内容，确认后先备份再就地写入（仅管理 DevKit 专属标记区块，不动你的原有条目）。' },
      { title: '监听端口排查与释放', detail: '切到「监听端口与进程」页签，按端口号、IP 或进程名搜索；确认无误后可点击「终止进程」（带二次确认）。' },
    ],
    playbooks: [
      {
        title: '组合多套 Hosts 方案避免重复维护',
        badge: '高效用法',
        summary: '把公共中间件映射和单项目映射拆分成独立方案，按需叠加开启。',
        steps: [
          '建立「基础中间件」方案（如 Redis / MinIO / 鉴权中心域名）保持常开。',
          '再分别建立「订单联调-测试」「订单联调-本机」两套方案，联调时只切项目方案开关再点应用。',
        ],
        code: {
          label: 'Hosts 方案内容示例',
          content: '127.0.0.1 api.local\n127.0.0.1 static.local\n10.10.2.20 sso.internal.local',
        },
      },
    ],
    permissions: [
      { key: '查看方案与端口列表', detail: '只读查看 Hosts 方案、当前系统 hosts 及监听端口表。' },
      { key: '编辑 Hosts 方案', detail: '允许新增、编辑与删除方案草稿（不直接改写系统文件）。' },
      { key: '写入系统 Hosts 与终止进程', detail: '高敏控制权限，允许落盘写入系统 hosts 及终止占用端口的进程。' },
    ],
    storage: 'configs/ops-hub/hosts-profiles.json，系统 hosts 备份保存在 configs/ops-hub/。',
    tips: [
      '切换侧栏方案开关时不会覆盖右侧正在编辑但尚未保存的方案草稿；若系统 hosts 在预览后被外部修改，应用前会自动拦截并提示重新预览。',
    ],
    related: ['traffic-proxy', 'jar', 'incident-blackbox'],
    keywords: ['hosts', '端口占用', '进程', 'netstat', 'lsof', 'ss', '网络诊断'],
  },





  transfer: {
    id: 'transfer',
    tagline: '电脑与手机、电脑与电脑之间局域网互传文件、文字与链接，支持直传与断点续传暂存',
    summary: '无需登录微信/网盘或插 U 盘，在局域网内快速互传大文件、文字和链接。默认采用凭取件密码的「在线直传」（不占主机磁盘），需要离线取件或发文字/链接时可切换支持断点续传的「主机暂存」，并可开启独立短地址端口供手机免密登录直达。',
    scenarios: [
      '把安装包、日志压缩包或测试视频从开发机秒传给同事或测试手机。',
      '把一长段配置文本、测试链接从电脑发到手机（或反之），免去在手机上手动敲字。',
      '给局域网所有设备开放一个极简短地址（如 `http://192.168.1.20:8780`），打开即收发文件。',
    ],
    prerequisites: [
      '设备处于同一局域网即可，接收方仅需系统自带浏览器，无需安装任何软件。',
    ],
    steps: [
      { title: '选择传输方式并添加内容', detail: '拖入/选择文件（或切到文字/链接），设置取件密码；默认「在线直传」（发送页保持打开，收件方凭密码保存），如需离线取件或发文字选「主机暂存」并设有效期。' },
      { title: '邀请设备或开启快速链接', detail: '点击「邀请设备」生成二维码/局域网链接；桌面端可点「快速链接设置」绑定空闲端口（如 8780），收件人直接访问 `http://<IP>:8780` 免工作台口令直达快传收件箱。' },
      { title: '凭密码取件与续传', detail: '接收方在收件箱输入取件密码即可下载文件或复制文字；主机暂存上传中途暂停/中断后，10 分钟内同标签页重发相同文件与密码会自动从已确认位置断点续传。' },
    ],
    playbooks: [
      {
        title: '配置局域网免口令「快传短地址」供手机随时收发',
        badge: '最常用',
        summary: '手机浏览器收藏一次短地址，以后传图传包一步到位。',
        steps: [
          '在桌面端打开「局域网快传」，点击标题栏「快速链接设置」。',
          '填写一个空闲端口（例如 8780）并保存开启。',
          '手机扫码或在浏览器输入 `http://<本机局域网IP>:8780`，即可直接进入快传页双向收发（敏感文件仍可通过取件密码保护）。',
        ],
      },
    ],
    permissions: [
      { key: '查看收件箱并取件', detail: '浏览收件箱列表，凭取件密码下载受保护文件或读取文字。' },
      { key: '发送与移除内容', detail: '允许发起直传、上传主机暂存内容以及移除已发布的项目。' },
    ],
    storage: '主机暂存文件保存在 configs/collaboration/，到期清理或手动移除后自动释放磁盘空间。',
    tips: [
      '发送方忘记自己刚设的取件密码时，可在发布端收件箱点「查看我的取件密码」核对。',
      '待发送文件清单每页显示 30 项，发送和暂停按钮固定在清单上方，批量传几十个文件时无需翻到底部找按钮。',
    ],
    related: ['file-shares', 'whiteboard'],
    keywords: ['快传', '文件传输', '手机传文件', '断点续传', '短链接'],
  },

  'file-shares': {
    id: 'file-shares',
    tagline: '将本机指定目录或文件发布为只读网页下载站，支持文件名筛选与文件夹打包 ZIP',
    summary: '将本机某个构建产物目录、日志目录或文档资料夹发布为受控的只读网页下载服务：支持多套共享独立启停、按网卡复制访问链接、在网页端筛选文件名并直接流式打包下载整个文件夹 ZIP。',
    scenarios: [
      '打包完多个安装包或测试素材后，直接把 `dist/` 或 `artifacts/` 目录共享出去，团队成员在浏览器按需挑着下。',
      '只读共享某台构建机的归档目录，既方便下载又保证访客绝对无法修改或删掉源文件。',
    ],
    prerequisites: [
      '仅提供只读下载，严禁路径穿越访问共享根目录之外的文件。',
    ],
    steps: [
      { title: '创建本机文件共享', detail: '点击「新建共享」，选择本机要开放的文件夹或文件，设置共享名称与监听端口。' },
      { title: '启动并发布到局域网', detail: '启动共享后可按指定网卡复制直达下载链接；勾选「发布」并在「局域网共享」中开放本栏目后，获准访客登录后也能在共享列表一键进入下载页。' },
      { title: '网页浏览、筛选与打包下载', detail: '访客打开下载页可逐级浏览子目录、按关键词筛选文件名，单文件直接下载，整个文件夹支持流式打包 ZIP 下载。' },
    ],
    playbooks: [
      {
        title: '区分「本机文件共享管理」与「局域网快传」',
        badge: '选型指南',
        summary: '两者互补，按场景选用效率最高。',
        steps: [
          '长期/多人按目录挑着下载本机现成文件（只读，不复制文件体积）：用「本机文件共享管理」。',
          '双向互传、手机发文件给电脑、发送文字链接或需要取件密码：用「局域网快传」。',
        ],
      },
    ],
    permissions: [
      { key: '浏览与下载已发布共享', detail: '访问已勾选发布的只读共享列表、下载单文件或文件夹 ZIP（共享管理与范围修改仅限桌面主机）。' },
    ],
    storage: '共享登记保存在 configs/sharing/，文件直接从原始路径只读流式读取。',
    tips: [
      '下载文件夹 ZIP 为实时流式打包，不会在磁盘先生成巨大的临时压缩包占用空间。',
    ],
    related: ['transfer', 'lan-hosts'],
    keywords: ['文件共享', '下载', 'zip', '只读目录', '局域网共享'],
  },

};
