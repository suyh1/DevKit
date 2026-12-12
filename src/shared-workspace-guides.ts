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

export const sharedWorkspaceGuides: Record<WorkspaceModuleId, SharedWorkspaceGuide> = {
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

  git: {
    id: 'git',
    tagline: '可视化暂存、按块审阅差异、分支合并与逐仓库共享授权',
    summary: '管理本机已登记的 Git 仓库工作树，提供文件/差异块（Hunk）级暂存、提交与修改上次提交、带分支连线的提交图、分支合并冲突处理、贮藏（Stash）与远程推送预览。',
    scenarios: [
      '代码提交前逐行/逐块核对改动，只把相关修改加入暂存区，避免误提交调试代码。',
      '在提交图中直观查看分叉、合并与标签，并追溯单个文件的历史变更。',
      '局域网内只读共享某个仓库的提交历史给评审同事，或按仓库授予同步权限。',
    ],
    prerequisites: [
      '主机需已安装 Git CLI 且在系统 PATH 中可用（Windows / Linux / macOS 均支持）。',
      '推送/拉取私有远程仓库复用本机已配置的 Git 凭据管理器或 SSH 密钥。',
    ],
    steps: [
      { title: '登记或克隆仓库', detail: '在桌面端点击「登记仓库」选择本地已有 Git 目录，或点击「克隆仓库」填写远端地址与本地保存路径。' },
      { title: '审阅差异与精准暂存', detail: '在「改动」页选中文件查看行级差异；可按文件批量暂存，或在差异预览中按单个改动块（Hunk）暂存/取消暂存/放弃未暂存更改。' },
      { title: '提交与推送预览', detail: '打开「提交」窗口填写提交信息（支持暂存全部并提交、修改上次提交 --amend）；推送前先预览即将发往远端的提交列表与分支关系。' },
      { title: '分支、标签、合并与冲突处理', detail: '在「分支与同步」切换/新建/合并分支或管理标签；发生合并冲突时可在界面内查看冲突文件并处理，或使用「贮藏」暂存未完成改动。' },
    ],
    playbooks: [
      {
        title: '在共享网页开放只读代码评审',
        badge: '团队协作',
        summary: '新登记的仓库发布时默认仅共享提交历史，主机可按仓库、按访客独立放开工作区或同步权限。',
        steps: [
          '在「局域网共享」开启「Git 仓库管理」。',
          '回到 Git 仓库管理点击「仓库访问权限」，仅勾选需要共享的仓库及对应访客权限。',
          '评审同事登录共享网页即可查阅提交图、差异与单文件历史，且无法接触其他私有仓库。',
        ],
      },
    ],
    permissions: [
      { key: '查看提交历史', detail: '新发布仓库默认最低权限，仅浏览提交记录与差异。' },
      { key: '编辑工作区（暂存/提交）', detail: '允许暂存、提交、切换分支与贮藏操作。' },
      { key: '远程同步（拉取/推送）', detail: '允许 fetch / pull / push 等与远端交互的操作。' },
    ],
    storage: '仓库登记清单位于 configs/sharing/，代码和凭据均保留在原仓库目录与本机 Git 配置中。',
    tips: [
      '工作区与暂存区每页按 50 个文件分页展示，支持跨页勾选批量操作。',
      '可在工作台总览直接粘贴 `git status`、`git log`、`git merge topic` 等命令直达对应视图。',
    ],
    related: ['audit-release', 'projects', 'knowledge'],
    keywords: ['git', '暂存', 'hunk', '提交图', '分支', '合并', 'stash'],
  },

  'env-vault': {
    id: 'env-vault',
    tagline: '按项目与环境集中管理配置变量与密钥，支持掩码审计与版本回滚',
    summary: '替代在聊天软件里满天飞的 `.env` 文件。按项目和环境维护变量集，敏感密钥默认掩码隐藏，明文查看与导出单独鉴权并记入审计，同时保存历史版本供对比与一键回滚。',
    scenarios: [
      '新同事入职或切换联调环境，一键导出对应环境的 `.env` 或 JSON 配置（可选是否含明文密钥）。',
      '横向对比 dev / staging / prod 两份环境配置集，快速找出遗漏的键或不一致的参数值。',
      '误改线上配置后，通过版本历史查看历次修改并一键回滚到旧快照。',
    ],
    prerequisites: [
      '桌面端与共享网页均可使用；共享网页查看或导出明文敏感值必须单独授予「查看敏感值」权限。',
    ],
    steps: [
      { title: '新建配置集', detail: '点击「新建配置集」，填写名称、所属项目与环境（如 dev / test / staging / prod）。' },
      { title: '录入键值并标记敏感项', detail: '逐项添加 Key / Value / 备注，或直接批量粘贴 `.env` 文本导入；对密码、AK/SK、JWT Secret 勾选「敏感值」使其默认掩码显示。' },
      { title: '查看审计与历史回滚', detail: '需要查看某个密钥时点击「显隐」触发单键授权读取（自动记入操作审计）；点击「历史版本」可浏览最近 15 份快照并一键恢复。' },
      { title: '环境差异对照与导出', detail: '使用「差异对比」选择两份配置集核对新增/缺失/变更键；点击「导出 .env / JSON」按需决定是否包含明文敏感值。' },
    ],
    playbooks: [
      {
        title: '从现有 .env 文件批量迁入配置中心',
        badge: '快速上手',
        summary: '避免手动逐行输入，直接把项目里的 `.env` 粘贴导入后再将密钥项标为敏感。',
        steps: [
          '新建配置集后点击导入区域，粘贴现有 `.env` 内容（支持注释行与引号）。',
          '为包含 PASSWORD、SECRET、TOKEN、KEY 的条目勾选「敏感值」开关。',
          '保存后同事可按需在共享网页复制非敏感配置，有授权的成员可受审计地导出完整配置。',
        ],
        code: {
          label: '.env 示例',
          content: 'APP_ENV=staging\nAPI_PORT=8080\nDB_HOST=10.10.2.15\nDB_PASSWORD=change_me_secret',
        },
      },
    ],
    permissions: [
      { key: '查看非敏感配置', detail: '浏览配置集结构、键名、备注与非敏感明文值（敏感项始终掩码）。' },
      { key: '编辑配置集', detail: '允许新增、修改、删除配置集以及恢复历史版本（不能借更名绕过敏感值保护）。' },
      { key: '查看与导出敏感值', detail: '高敏权限，允许按需查看明文密钥或导出含密钥的文件，每次操作写入审计日志。' },
    ],
    storage: 'configs/ops-hub/env-vault.json（最多自动保留每个配置集最近 15 次变更历史）。',
    tips: [
      '「故障快照与复盘」采集环境配置时只记录配置键名，绝对不会把明文密钥带进快照或复盘报告。',
      '导出时默认关闭「包含明文密钥」，可先导出脱敏模板提交到仓库作为 `.env.example`。',
    ],
    related: ['projects', 'jar', 'audit-release', 'incident-blackbox'],
    keywords: ['env', '环境变量', '密钥', 'secret', '配置中心', '回滚'],
  },

  'project-todos': {
    id: 'project-todos',
    tagline: 'Todo+ 风格的纯文本任务清单，支持分组、验收子项、续做点与周期任务',
    summary: '像编辑代码一样高效管理开发与发版待办：用冒号分组、用 `☐` 写任务，支持多层验收子项、续做点、截止/回访日期、前置依赖、周期重复与局域网多人共享编辑。',
    scenarios: [
      '需求拆解与提测自查，把每条功能的验收条件写成可勾选子项，进度实时汇总。',
      '跨天开发记录「续做点」（做到哪、下次从哪接上），打开清单直接跳转到上次断点。',
      '团队共享迭代待办或值班巡检清单，支持导出 `.todo` 纯文本文件留档。',
    ],
    prerequisites: [
      '开箱即用；共享网页按「编辑清单」权限决定访客是只读导出还是协同勾选与编辑。',
    ],
    steps: [
      { title: '新建或导入清单', detail: '点击「新建清单」或导入本地 `.todo` / Markdown 复选框文件，可一键勾选发布到局域网。' },
      { title: '纯文本高效编排', detail: '在编辑模式使用分组标题（行尾加冒号）、任务行（`☐`）、多层子项和续做点；工具栏随光标提供快捷插入验收条件、标签与日期。' },
      { title: '阅读态勾选与大纲导航', detail: '切回阅读态直接点击复选框更新状态；右侧大纲可展开验收子项并定位原文，也能前后浏览所有续做点。' },
      { title: '归档与导出', detail: '已完成事项可一键归档保留历史，清单支持随时导出为标准 `.todo` 文件。' },
    ],
    playbooks: [
      {
        title: '需求开发与发版待办常用语法模板',
        badge: '语法速查',
        summary: '复制下方纯文本结构即可立刻获得分组、验收子项、标签与周期任务能力。',
        steps: [
          '新建一份清单并切到源码/编辑视图，粘贴下方模板。',
          '切回阅读视图后可直接点方框完成任务；完成带周期规则的任务会自动生成下一期。',
        ],
        code: {
          label: 'Todo+ 模板示例',
          content: '支付重构:\n  ☐ 补齐回调幂等校验 @后端 @高优\n    ☐ 重复回调返回 200 且不重复入账\n    ☐ 压测并发回调无死锁\n  ☐ 核对灰度监控告警 @发版前',
        },
      },
    ],
    permissions: [
      { key: '查看与导出清单', detail: '浏览已发布清单、查看进度与导出 `.todo` 文件。' },
      { key: '编辑与导入清单', detail: '允许新建、编辑、勾选任务状态、导入或删除已发布清单。' },
    ],
    storage: 'configs/planning/ 目录下的待办清单文件。',
    tips: [
      '支持全角与简写语法，并可写入工作台资源引用链接，直接关联具体服务或文档。',
    ],
    related: ['projects', 'knowledge', 'audit-release'],
    keywords: ['待办', 'todo', '清单', '任务', '验收', '续做点'],
  },

  'audit-release': {
    id: 'audit-release',
    tagline: '团队发布单核查清单、回滚预案与跨模块操作审计时间线',
    summary: '将发版流程标准化：在发布单中管理版本号、关联 Git Ref、逐项核查清单与回滚预案，同时在同一页面检索跨模块共享访问与运维操作审计日志。',
    scenarios: [
      '发版前逐项核对「数据库 DDL 变更、配置更新、服务重启、监控检查」，避免漏步。',
      '事后追溯某次配置修改、密钥查看、脚本执行或共享登录是由哪位访客在何时操作。',
      '发布异常时迅速翻看当前发布单登记的回滚步骤与关联模块。',
    ],
    prerequisites: [
      '桌面端与共享网页均可使用；审计日志自动聚合共享访问审计（sharing-audit.jsonl）与运维操作审计（ops-audit.jsonl）。',
    ],
    steps: [
      { title: '创建发布单', detail: '点击「新建发布单」，填写标题、版本号、所属项目、Git 分支/Tag、当前状态（草稿 / 待发布 / 已发布 / 已回滚）及回滚预案。' },
      { title: '维护核查清单', detail: '在弹窗内添加多条核查项并标明关联模块（如 nginx / jar / db-workbench），发版过程中在详情区直接勾选完成状态。' },
      { title: '实时检索审计时间线', detail: '切换到「操作审计」页签，按操作人、模块名、动作或关键词防抖搜索，快速回溯每一次编辑、执行、明文查看和发布记录。' },
    ],
    playbooks: [
      {
        title: '标准生产发版五步核查流',
        badge: '规范流程',
        summary: '将发布单与团队其他栏目串联，形成「变更前备份 → 执行发布 → 验证留痕」闭环。',
        steps: [
          '新建状态为「待发布」的发布单，列出配置核对、DDL 锁表评估、服务备份、健康检查四条核查项。',
          '在回滚预案写明上一版本备份包路径与配置恢复步骤。',
          '逐项在对应栏目执行并回来勾选，全部通过后将发布单改为「已发布」。',
        ],
      },
    ],
    permissions: [
      { key: '查看发布单与审计', detail: '浏览团队发布单记录及跨模块操作审计时间线。' },
      { key: '维护发布单', detail: '允许新建、编辑、勾选核查项、变更状态与删除发布单。' },
    ],
    storage: 'configs/ops-hub/releases.json 与 configs/ops-hub/ops-audit.jsonl（同时汇聚 configs/sharing/sharing-audit.jsonl）。',
    tips: [
      '所有敏感操作（环境变量明文查看/导出、运维脚本执行、Hosts 写入、进程终止）都会自动记录到此审计时间线。',
    ],
    related: ['git', 'env-vault', 'runbooks', 'incident-blackbox'],
    keywords: ['发布单', '审计', '核查清单', '回滚预案', 'audit'],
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

  mock: {
    id: 'mock',
    tagline: '局域网 HTTP 接口模拟服务、多场景匹配与共享数据集 CRUD',
    summary: '在局域网提供真实可调用的 HTTP Mock 地址。支持手写 JSON、按 Schema/内置业务模板自动生成多条中文测试数据、按请求参数动态切换不同场景，以及共享数据集的增删改查联调。',
    scenarios: [
      '后端接口尚未开发完成，前端先按约定 Schema 配置模拟接口并发起真实 HTTP 请求联调。',
      '同一接口按请求参数（如 `userId=0` 返回空、`amount>9999` 返回余额不足）切换多套响应场景。',
      '多个列表/详情/创建/编辑接口共享同一份项目数据集，实现有状态的完整页面联调。',
    ],
    prerequisites: [
      '发布接口后，客户端直接调用页面展示的局域网 HTTP 地址即可，无需额外配置。',
    ],
    steps: [
      { title: '新建或导入模拟接口', detail: '点击「新建接口」填写路径、方法与响应体，或从「HTTP 调试」直接导入接口定义与响应 Schema，也可以从「HTTP 代理与故障注入」一键转存真实抓包。' },
      { title: '配置自动生成或场景分支', detail: '可在「自动生成」选择订单/用户/商品模板每次动态生成 1–100 条数据；在「场景设置」按路径参数、Query、请求头或请求体字段配置命中条件、状态码和响应延迟。' },
      { title: '启用共享数据集（可选）', detail: '给同一项目的多个接口填相同项目名，启用项目数据集后即可用同一组内存/持久化记录联调增删改查。' },
      { title: '发布并观察调用记录', detail: '勾选发布后复制调用地址给前端/App 使用；在「调用与记录」查看每次请求的耗时与命中原因，支持一键带入「HTTP 调试」重放。' },
    ],
    playbooks: [
      {
        title: '一键把线上/测试真实接口冻结为离线 Mock',
        badge: '高效技巧',
        summary: '测试环境经常不稳定或下班关机时，用真实抓包快速生成本地替身。',
        steps: [
          '在「HTTP 代理与故障注入」走一遍正常业务流程。',
          '在「实时流量」中点选关键接口，点击右上角「一键转存 Mock」。',
          '回到「接口模拟服务」发布该接口，前端改指向 Mock 地址即可彻底摆脱后端依赖。',
        ],
      },
    ],
    permissions: [
      { key: '查看模拟接口与记录', detail: '浏览已配置接口、调用地址与近期请求命中记录。' },
      { key: '编辑与发布模拟接口', detail: '允许新建、修改、发布/撤下、轮换地址及管理项目数据集。' },
    ],
    storage: 'configs/collaboration/ 目录下的模拟接口与数据集文件。',
    tips: [
      '「接口模拟服务」是**直接替代后端**返回预设响应；如果你想保留真实后端、仅对其中个别请求做延迟/报错/字段改写，应使用「HTTP 代理与故障注入」。',
    ],
    related: ['http', 'traffic-proxy', 'projects'],
    keywords: ['mock', '接口模拟', '场景', '数据集', '联调'],
  },

  'traffic-proxy': {
    id: 'traffic-proxy',
    tagline: '可同时运行多个反向调试代理，支持实时抓包、混沌故障注入与一键转存 Mock/HAR',
    summary: '架设在客户端（前端 / 手机 App / 小程序 / cURL）与真实后端之间的轻量级 HTTP(S) 反向代理：透明记录每条请求与响应（每个代理最多保留最近 200 条），可按路径正则和概率注入弱网延迟、随机 5xx、限速、TCP 断流或热改写 JSON 字段，并支持一键复制 cURL、导出 HAR 或转存为 Mock。',
    scenarios: [
      '前后端联调排查：确认前端究竟发了什么 Header/Body、后端究竟返回了什么原始报文，不再互相猜。',
      '极端异常与弱网测试：无需改后端代码，10 秒模拟接口 3 秒慢响应、偶发 503、中途断流或余额为 0 的 JSON 返回。',
      '多人/手机联调：监听 0.0.0.0 后手机直连代理端口，并在局域网共享页面里让前端、后端、测试同时围观实时流量。',
    ],
    prerequisites: [
      '这是**反向代理**（直接把请求发给代理地址，路径保持不变），**无需**修改系统代理，也**无需**安装 HTTPS 根证书（上游本身可以是 HTTPS，代理会自动忽略自签名证书校验并转发）。',
      '上游服务必须能被运行 DevKit 的主机网络访问到。',
    ],
    steps: [
      { title: '填写上游与监听参数', detail: '打开「代理管理」，选择已有代理或「新增代理」，填写名称和「上游目标地址」（如 http://127.0.0.1:8080 或 https://test-api.example.com）；本机用选「仅本机 (127.0.0.1)」，手机/测试机要连选「局域网开放 (0.0.0.0)」；默认代理使用 18080，新增代理的端口默认填 0，由系统分配空闲端口。' },
      { title: '保存并启动代理', detail: '保存后，在主页下拉选择对应代理，点击「启动代理」。可同时启动多个代理，切换下拉框即可查看对应的流量和规则。点击「复制地址」获取联调接入地址（如 http://127.0.0.1:18080 或 http://192.168.x.x:18080）。' },
      { title: '将业务流量接入代理（见下方两大通用方案）', detail: '按你的项目架构选择「方案一（精准代理单个后端，保留热更新）」或「方案二（零改代码套在开发服务器外层，一次接管全部微服务）」。' },
      { title: '筛选联调请求', detail: '在「实时流量」输入多个条件（如 POST /orders 500），或粘贴抓包 ID、上游返回的请求 ID 或 Trace ID。可以同时按状态码范围筛选，并用请求时间区分重复调用。选中记录后默认显示响应正文，切换到「请求」可查看请求正文。' },
      { title: '和同事核对同一批请求', detail: '点击请求旁的星标加入当前代理的「标记列表」。共享访客选择同一个代理即可看到请求、标记者和标记时间。也可以在详情复制抓包 ID，让同事粘贴到筛选框精确定位。' },
      { title: '注入混沌故障', detail: '切到「混沌故障规则」新增延迟、状态码、限速、断流或 JSON 改写规则，保存后立即生效。' },
      { title: '复用抓包结果', detail: '在抓包详情右上角可一键「复制 cURL」给后端复现、「导出 HAR」送入「HAR 请求耗时分析」，或点击「一键转存 Mock」直接固化到「接口模拟服务」。' },
    ],
    playbooks: [
      {
        title: '方案一：精准代理单个后端服务（推荐 · 保留 HMR 热更新、抓包纯净）',
        badge: '通用推荐',
        summary: '适合 Vite / Webpack / Next / Umi / Nginx 本地代理或单后端项目：只把目标后端转发经过 DevKit 代理，开发服务器热更新（HMR）完全不受影响，实时流量里也全是干净的业务接口（不会混入静态 JS/CSS）。',
        steps: [
          '在 DevKit 中将「上游目标地址」设为该微服务的真实地址（如 http://10.10.2.75:9001），「监听网卡」选 127.0.0.1，「代理端口」18080，保存并启动代理。',
          '在本地前端开发配置中，仅把该接口前缀的转发 target 临时改为 http://127.0.0.1:18080（若是直连型前端/App，则把 .env 的 API_BASE_URL 临时指向 http://127.0.0.1:18080 或局域网代理地址）。',
          '浏览器继续访问原来的本地开发地址，所有命中该前缀的请求都会透明经过 DevKit 代理。联调结束后还原这一行配置即可。',
        ],
        code: {
          label: '各框架通用配置示例（以端口 18080 为例）',
          content:
            '// 1) Vite (vite.config.ts)\n' +
            'server: {\n' +
            '  proxy: {\n' +
            '    "/api": { target: "http://127.0.0.1:18080", changeOrigin: true }\n' +
            '  }\n' +
            '}\n\n' +
            '// 2) Webpack / Vue CLI (devServer.proxy)\n' +
            'devServer: {\n' +
            '  proxy: [{ context: ["/api"], target: "http://127.0.0.1:18080", changeOrigin: true }]\n' +
            '}\n\n' +
            '// 3) 直连环境变量 (.env.development) 或 App/小程序测试环境\n' +
            'VITE_API_BASE_URL=http://127.0.0.1:18080   # 手机真机请改为 http://<本机局域网IP>:18080\n\n' +
            '// 4) 本地 Nginx\n' +
            'location /api/ { proxy_pass http://127.0.0.1:18080; }',
        },
      },
      {
        title: '方案二：零改代码套在本地前端开发服务器外层（一次接管多微服务转发）',
        badge: '零改代码',
        summary: '适合前端配置了十几个不同后端微服务代理（如 /api、/order、/pay、/auth 各指向不同 IP 端口），又不想逐个修改前端配置文件的场景。',
        steps: [
          '先正常启动本地前端开发服务器，记下控制台实际监听的地址与端口（注意：若前端绑定的是局域网 IP 如 http://192.168.1.20:5173 而非 127.0.0.1，上游地址必须填实际绑定的那个 IP）。',
          '在 DevKit 中将「上游目标地址」填为前端开发服务器地址（如 http://192.168.1.20:5173），端口保持 18080，保存并启动代理。',
          '浏览器改访问代理地址（如 http://127.0.0.1:18080/你的页面路径）。此时页面发出的全部微服务请求都会先经过 DevKit 代理，再交给前端开发服务器分发到各自后端。',
          '在「实时流量」顶部搜索框输入 /api 或目标前缀过滤掉静态 JS/CSS 文件，即可专注观察业务接口；注意此模式下浏览器直连的是 HTTP 反向代理，前端热更新（HMR WebSocket）不会生效，修改代码后手动刷新页面即可。',
        ],
        code: {
          label: '流量链路示意',
          content:
            '浏览器打开 http://127.0.0.1:18080/页面路径\n' +
            '   └─▶ DevKit 代理 (:18080) [统一抓包 + 按路径注入故障]\n' +
            '         └─▶ 本地前端 Dev Server (:5173 / :19011)\n' +
            '               ├─ /api        ─▶ 后端 A\n' +
            '               ├─ /order      ─▶ 后端 B\n' +
            '               └─ /payment    ─▶ 后端 C',
        },
      },
      {
        title: '五种混沌故障注入速查',
        badge: '故障演练',
        summary: '每条规则按「匹配路径（支持正则或前缀，* 匹配全部）+ 触发概率 (0–100%)」命中，命中的响应头会附带 x-devkit-chaos 标记。',
        steps: [
          '延迟抖动 (delay)：注入 0–30000ms 固定延迟 + 0–15000ms 随机抖动，用于测试 Loading 态、超时取消与防重复提交。',
          '指定状态码 (status)：不请求上游直接返回 200–599（如 503 / 429 / 500）及自定义响应体，用于测试全局错误提示与重试降级。',
          '弱网限速 (throttle)：按 1–10000 KB/s 分片限速下发响应，用于测试慢网加载与骨架屏体验。',
          'TCP Reset 断流 (reset)：直接销毁底层 Socket 模拟网络闪断，用于测试前端断网兜底。',
          '热改写 JSON 响应字段 (patch-json)：拿到真实后端 JSON 后把你填写的补丁对象浅合并覆盖，无需后端造数据即可测特殊状态。',
        ],
        code: {
          label: '热改写 JSON 补丁示例',
          content: '{"code": 500, "balance": 0, "maintenance": true, "message": "模拟系统维护中"}',
        },
      },
    ],
    permissions: [
      { key: '查看流量与规则', detail: '允许共享网页访客查看实时流量、标记列表和请求响应详情，或复制 cURL 与导出 HAR。' },
      { key: '编辑配置、混沌规则与抓包标记', detail: '允许新增和编辑代理、管理混沌故障规则、添加或取消共享标记及一键转存 Mock。' },
      { key: '启停代理与清空记录', detail: '允许启动/停止主机代理监听端口以及清空实时流量记录。' },
    ],
    storage: 'configs/traffic-proxy/state.json 保存各代理的配置与混沌规则。每个代理保留最近 200 条实时请求，最多另标记 200 条。清空实时流量会保留标记；抓包与标记均存于共享主机内存，主机端 DevKit 进程重启后清空。',
    tips: [
      '代理转发上游请求时会自动移除 accept-encoding 头以便获取明文 JSON 进行查看与热改写；若上游返回非 JSON 正文，patch-json 会安全透传不会报错。',
      '在「混沌故障规则」中把触发概率设为 20–30%，可逼真模拟生产环境偶发抖动与间歇性失败。',
    ],
    related: ['mock', 'http', 'logs', 'incident-blackbox'],
    keywords: ['代理', '抓包', '混沌', '故障注入', '弱网', '限速', 'har', 'vite', 'webpack', '反向代理', '流量时光机'],
  },

  'protocol-lab': {
    id: 'protocol-lab',
    tagline: '统一调试 WebSocket、SSE、TCP 客户端/服务端、UDP 与本机串口，内置二进制帧解码与自动应答',
    summary: '针对非 HTTP 实时长连接与硬件/工业协议的一站式调试工作台：保存连接端点，收发 UTF-8 或 HEX 报文，使用声明式 JSON 位域模板实时解析二进制帧，并配置规则引擎实现 TCP/UDP/串口自动应答 Mock。',
    scenarios: [
      '联调 WebSocket 推送、大模型/日志 SSE 事件流，实时观察帧内容与时间线。',
      '调试工业/物联网/私有 TCP、UDP 或本机 RS-232/RS-485 串口协议（如 Modbus RTU），自动拆解字段并校验 CRC。',
      '硬件设备尚未到位时，用 TCP 模拟服务端 + 自动应答规则充当设备模拟器供业务系统联调。',
    ],
    prerequisites: [
      'WebSocket / SSE / TCP / UDP 四平台开箱即用。',
      '请按运行主机安装串口驱动插件（Windows x64 / Linux amd64 / Linux ARM64 / macOS ARM64）；Linux 使用串口需将当前用户加入 dialout 组。',
    ],
    steps: [
      { title: '登记协议端点', detail: '点击「新增端点」，选择协议类型（WebSocket / SSE / TCP 客户端 / TCP 模拟服务端 / UDP / 本机串口），填写地址、端口或串口号与波特率。' },
      { title: '（可选）绑定二进制帧模板或自动应答规则', detail: '在「二进制位域模板」中配置内置 Modbus RTU 或自定义 JSON 字段偏移模板；在「自动应答 Mock」按文本/HEX 匹配规则配置收到后自动回发的内容。' },
      { title: '建立连接与收发报文', detail: '点击「连接/监听」，在下方输入 UTF-8 文本或空格分隔的十六进制字节（HEX 模式）发送，右侧实时滚动显示收发方向、时间戳、原始字节和位域解码结果。' },
    ],
    playbooks: [
      {
        title: '自定义二进制帧位域解码模板',
        badge: '二进制协议',
        summary: '无需写代码，直接用 JSON 描述帧头、长度、大/小端整型与载荷字段，实时自动解析收到的每一帧。',
        steps: [
          '点击顶部「位域模板」新建模板，填入字段列表（支持 u8 / u16be / u16le / u32be / i16be / bytes / ascii）。',
          '在端点编辑弹窗中关联该模板，连接后每帧都会自动展开结构化字段值。',
        ],
        code: {
          label: '自定义二进制帧模板 JSON',
          content:
            '[\n' +
            '  { "name": "magic", "type": "u16be" },\n' +
            '  { "name": "cmd", "type": "u8" },\n' +
            '  { "name": "length", "type": "u16be" },\n' +
            '  { "name": "payload", "type": "ascii", "length": 8 }\n' +
            ']',
        },
      },
    ],
    permissions: [
      { key: '查看端点与收发帧', detail: '浏览已登记端点、模板及当前活跃会话的实时收发日志。' },
      { key: '编辑端点与模板', detail: '允许新增、修改、删除端点、二进制位域模板与自动应答规则。' },
      { key: '建立连接与发送报文', detail: '允许在共享主机上发起真实网络连接/监听或向远端发送数据帧。' },
    ],
    storage: 'configs/protocol-lab/state.json 保存端点、位域模板与自动应答规则；实时收发帧仅保留在内存（单会话自动限额滚动）。',
    tips: [
      '可在工作台总览直接粘贴 `ws://127.0.0.1:8080/ws` 或 `udp://...` 快速进入本栏目。',
      '如果只需离线解析一段已有的二进制报文/文件（ELF/PE/PNG/Modbus），可使用编码与解析分类中的「二进制结构解析」。',
    ],
    related: ['lan-hosts', 'traffic-proxy', 'logs'],
    keywords: ['websocket', 'ws', 'sse', 'tcp', 'udp', '串口', 'modbus', 'hex', '协议工坊'],
  },

  'db-workbench': {
    id: 'db-workbench',
    tagline: '集中管理 Redis、SQLite、MySQL、PostgreSQL 连接，默认只读安全查询',
    summary: '在工作台内直接浏览 Redis 前缀 Key 与值、查看关系型数据库表结构与索引、执行分页查询并收藏常用 SQL/命令；默认强只读拦截，写操作需连接配置与共享权限双重放行。',
    scenarios: [
      '排障时快速核对数据库字段、索引或 Redis 缓存内容，无需在每台机器另装重型数据库客户端。',
      '团队共享只读查库能力：连接密码始终留在共享主机，访客仅能执行只读查询，彻底避免误删表或外泄密码。',
      '沉淀高频排障 SQL 和 Redis 命令到「查询收藏」，全队复用。',
    ],
    prerequisites: [
      'SQLite 与 Redis 使用 Node.js 24 原生能力与内置 RESP 客户端，零外部依赖开箱即用。',
      'MySQL / PostgreSQL 复用主机已安装的 `mysql` / `psql` 命令行客户端（未安装时会给出明确提示）。',
    ],
    steps: [
      { title: '新增连接档案并测试', detail: '点击「新建连接」，选择引擎（Redis / SQLite / MySQL / PostgreSQL），填写地址、端口、库名或文件路径与凭据，点「测试连接」验证连通性。' },
      { title: '浏览结构或 Key', detail: '选中连接后左侧展开表清单（点击表可查看列类型与索引）或 Redis 前缀 Key 列表（短值就地展开，长 JSON 值可在独立面板完整查看和复制）。' },
      { title: '执行查询与收藏', detail: '在查询区编写 SQL 或 Redis 命令运行，结果自动分页展示并标注来源连接；常用排障语句可一键加入收藏。' },
    ],
    playbooks: [
      {
        title: '为团队开放安全的只读查库权限',
        badge: '安全实践',
        summary: '连接级「只读保护」与共享级「写操作权限」双重把关，确保查库不误改数据。',
        steps: [
          '登记生产/测试库连接时保持勾选「默认只读模式」。',
          '在「局域网共享 → 数据库与缓存工作台」只勾选「执行只读查询」，不勾选「允许写操作」。',
          '后端词法级只读校验会安全放行含 REPLACE() 函数或字符串内带关键字的 SELECT，同时严格拦截 INSERT / UPDATE / DELETE / DDL 及写 PRAGMA，PostgreSQL 自动启用 READ ONLY 事务。',
        ],
      },
    ],
    permissions: [
      { key: '查看连接清单与收藏', detail: '查看不含明文密码的连接摘要与收藏查询。' },
      { key: '管理连接档案', detail: '允许新增、编辑、测试、移除数据库连接与收藏。' },
      { key: '执行只读查询', detail: '允许查看表结构、浏览 Key 及执行只读 SQL/Redis 读命令。' },
      { key: '允许写操作', detail: '高危权限，仅在连接自身取消只读且显式授予此权限时才放行写语句。' },
    ],
    storage: 'configs/db-workbench/state.json。连接密码以明文存于主机配置及配置备份，浏览器接口隐藏密码。',
    tips: [
      '切换或移除连接档案时会自动清空上一个连接的查询结果，防止看混不同环境的数据。',
    ],
    related: ['env-vault', 'projects', 'logs'],
    keywords: ['数据库', 'redis', 'sqlite', 'mysql', 'postgresql', 'sql', '查库', '缓存'],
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

  containers: {
    id: 'containers',
    tagline: 'Docker / Podman 容器状态观测、Compose YAML 编辑备份与受控启停重建',
    summary: '集中登记本机 Docker / Podman Compose 项目目录，安全编辑并自动备份编排 YAML，实时查看容器运行状态与限量日志，并按授权执行 up / stop / restart / pull 操作。',
    scenarios: [
      '本地或测试机维护多套中间件 Compose（MySQL / Redis / MinIO / RabbitMQ），无需反复 cd 切目录敲命令。',
      '修改 `compose.yml` 前自动留存备份，保存失败或误改可快速恢复。',
      '局域网共享给同事查看容器健康状态与实时日志，控制启停权限独立授予。',
    ],
    prerequisites: [
      'Windows 需 Docker Desktop 或 Podman，Linux 需 docker / podman CLI，macOS 需 Docker / OrbStack / Podman；未安装时仍可正常登记和编辑 Compose YAML。',
    ],
    steps: [
      { title: '登记 Compose 项目', detail: '点击「登记项目」，填写项目名、Compose 目录绝对路径与相对文件名（如 compose.yml，严禁路径穿越）。' },
      { title: '编辑与备份编排文件', detail: '在详情区编辑并保存 YAML。覆盖已有文件时，主机在 DevKit 配置目录保留原文件备份，可从详情选择「恢复上次备份」。读取失败可就地重试。' },
      { title: '查看容器与限量日志', detail: '实时列出当前项目/本机的容器状态与端口映射，点击任意容器可拉取最近 N 行日志排查启动报错。' },
      { title: '执行编排动作', detail: '具备运行控制权限时可执行启动重建（up -d）、停止（stop）、重启（restart）或拉取最新镜像（pull）。' },
    ],
    playbooks: [
      {
        title: '同一目录管理多环境 Compose 文件',
        badge: '实用技巧',
        summary: '在同一项目目录下分别登记基础编排与测试/覆盖编排，互不干扰。',
        steps: [
          '分别登记 compose.yml 与 compose.prod.yml 两条项目记录，显式指定各自的相对文件名。',
          '编辑并保存其中任意一份时，系统严格写入指定文件并单独备份，不会覆盖同目录其他 YAML。',
        ],
      },
    ],
    permissions: [
      { key: '查看容器与日志', detail: '查看已登记项目、Compose YAML、容器列表与限量日志。' },
      { key: '编辑项目与 YAML', detail: '允许登记/移除项目与保存 Compose 编排文件。' },
      { key: '执行容器操作', detail: '允许启动、停止、重启与拉取镜像。' },
    ],
    storage: 'configs/containers/projects.json 保存项目登记，编排文件保留在项目原目录内。',
    tips: [
      '兼容 Docker NDJSON 与 Podman JSON 数组输出，Windows / Linux / macOS 四平台通用。',
    ],
    related: ['logs', 'incident-blackbox', 'fleet-radar'],
    keywords: ['docker', 'podman', 'compose', '容器', 'yaml'],
  },

  'cron-jobs': {
    id: 'cron-jobs',
    tagline: '跨平台定时脚本调度、未来触发时间预览、历史留痕与四平台系统调度导出',
    summary: '统一管理定时备份、巡检、清理脚本，支持五字段或带秒的六字段 Cron，并预览未来 6 次触发，支持立即手动触发、运行中随时停止、超时保护与执行日志留痕，并可一键导出四平台原生系统调度配置。',
    scenarios: [
      '开发/测试主机定时执行数据库备份、日志归档、接口巡检脚本并留存每次退出码与输出。',
      '不确定 Cron 表达式是否写对时，先预览未来触发时间，再生成系统级调度配置交给运维部署。',
    ],
    prerequisites: [
      'Windows 通过 PowerShell（自动 UTF-8 + GB18030 防乱码）执行，Linux / macOS 通过 `/bin/sh -c` 执行。',
      'DevKit 内置调度器在应用或独立 Node 服务运行期间生效；若需脱离 DevKit 长期托管，请使用「导出系统调度片段」。',
    ],
    steps: [
      { title: '新建定时任务', detail: '点击「新建任务」，填写任务名称、五字段 Cron 表达式（分 时 日 月 周）、时区、执行命令、工作目录与超时秒数。' },
      { title: '预览触发时间与试跑', detail: '点击预览确认未来 6 次执行时刻无误；保存后先点「立即运行」验证退出码与输出内容（支持运行中点「停止」中止）。' },
      { title: '开启自动调度与查阅历史', detail: '打开任务启用开关进入后台定时调度；下方「执行历史」保留最近 200 次触发方式、耗时、退出码和日志输出。' },
      { title: '导出四平台原生调度片段', detail: '点击「系统调度片段」一键获取 Linux Crontab、systemd timer、Windows schtasks 与 macOS LaunchAgent plist 配置。' },
    ],
    playbooks: [
      {
        title: '把验证通过的脚本平滑迁移到操作系统原生定时任务',
        badge: '四平台导出',
        summary: '先在 DevKit 里调试好命令、路径和超时，再一键导出给生产主机托管。',
        steps: [
          '在 DevKit 中多次手动触发验证命令退出码为 0 且中文输出正常。',
          '点击「系统调度片段」，按目标机系统复制对应 Crontab / systemd / schtasks / LaunchAgent 模板即可落地。',
        ],
        code: {
          label: '常用五字段 Cron 速查',
          content: '*/15 * * * *    # 每 15 分钟执行一次\n0 3 * * *       # 每天凌晨 03:00 执行\n30 9 * * 1-5    # 工作日每天 09:30 执行',
        },
      },
    ],
    permissions: [
      { key: '查看任务与历史', detail: '浏览定时任务列表、触发预览、执行历史与系统调度片段。' },
      { key: '编辑任务配置', detail: '允许新增、修改、删除任务（不可绕过控制权限启停运行态任务）。' },
      { key: '启停与手动触发', detail: '允许开启/暂停定时调度、立即运行或中止正在执行的任务。' },
    ],
    storage: 'configs/cron-jobs/state.json（任务定义与最近 200 条执行历史）。',
    tips: [
      '应用重启后会自动将过期时间推进到下一次未来触发时刻，不会补跑停机期间积压的旧任务风暴。',
    ],
    related: ['runbooks', 'logs', 'audit-release'],
    keywords: ['cron', '定时任务', '调度', 'crontab', 'schtasks', 'launchd', 'systemd'],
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

  'incident-blackbox': {
    id: 'incident-blackbox',
    tagline: '一键并发采集多模块脱敏现场快照，支持时间线校准、协作批注与沉淀复盘',
    summary: '服务发生故障时往往需要立刻重启恢复，但重启后会丢失第一现场。本栏目可一键并发冻结日志片段、应用服务状态、监控告警、容器状态、监听端口与配置键摘要（绝不采集明文密钥），供事后从容复盘并一键沉淀到知识库。',
    scenarios: [
      '测试或生产出现 502/卡顿/OOM，先点一下「采集故障快照」留住现场，再放心重启服务止血。',
      '多人围绕同一份快照在统一时间线上添加排障批注，明确各时间点的根因线索。',
      '复盘结束后一键生成结构化 Markdown 复盘报告或直接写入「团队知识库」。',
    ],
    prerequisites: [
      '桌面端与共享网页均可浏览与批注；执行新快照采集需「采集快照」权限。',
    ],
    steps: [
      { title: '一键冻结故障现场', detail: '点击「采集故障快照」，填写事件标题、严重级别（P1–P4）与备注，后端并发采集当前服务状态、监控异常、容器状态、监听端口、审计事件与脱敏日志。' },
      { title: '浏览多维现场与统一时间线', detail: '点开快照即可在统一时间线按先后顺序回看各模块事件，并切换查看服务、容器、端口、监控和配置键快照。' },
      { title: '团队批注与沉淀知识库', detail: '团队成员在时间线下方追加定位结论与改进项；完成后点击「导出 Markdown」或「沉淀到知识库」直接归档。' },
    ],
    playbooks: [
      {
        title: '故障应急「先留证、再止血、后复盘」标准闭环',
        badge: '应急规范',
        summary: '把平均排障定位时间从数小时缩短到几分钟，同时避免重启抹掉证据。',
        steps: [
          '监控报警或用户反馈异常后，先在本栏目点「采集故障快照」（约 1–2 秒完成）。',
          '立即去「服务管理」或「容器与 Compose 管理」重启恢复业务。',
          '业务恢复后在快照内慢慢核对端口、日志与变更审计，补充批注并一键沉淀复盘文档。',
        ],
      },
    ],
    permissions: [
      { key: '查看快照与复盘', detail: '浏览历史故障快照、时间线与导出 Markdown 复盘报告。' },
      { key: '编辑复盘与批注', detail: '允许修改事件结论、添加团队批注、删除快照及沉淀到知识库。' },
      { key: '采集现场快照', detail: '允许在主机上触发并发采集操作。' },
    ],
    storage: 'configs/incident-blackbox/index.json 及各快照文件。采集日志自动脱敏，环境变量采集仅保留键名。',
    tips: [
      '结合「发布单与操作审计中心」一起查看，可迅速判断故障前几分钟是否有人动过配置或重启过服务。',
    ],
    related: ['logs', 'monitor', 'jar', 'containers', 'knowledge'],
    keywords: ['故障', '快照', '复盘', '黑匣子', '时间线', 'incident', 'postmortem'],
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

  'fleet-radar': {
    id: 'fleet-radar',
    tagline: '并发采集多机环境基线指纹，横向矩阵标红 OS/运行时/时钟偏移与目录哈希漂移',
    summary: '专治「我本地好好的，怎么到了测试/预发机就报错」：并发采集本机、已登记 SSH 远程主机或离线导出的 JSON 基线，以横向对比矩阵标红内核/glibc、Node/Java/Python 版本、磁盘水位、主机时钟偏移、关键环境变量哈希与配置目录文件哈希漂移。',
    scenarios: [
      '上线前一次性巡检多台集群节点的运行时版本、glibc 兼容性和配置文件是否完全一致。',
      '内网隔离机无法直连 SSH 时，在目标机导出本机基线 JSON，拷贝回来点「导入离线基线对比」完成离线验收。',
      '快速排查集群中是否存在某台机器 NTP 时钟漂移导致签名/JWT/分布式锁异常。',
    ],
    prerequisites: [
      '本机扫描四平台开箱即用；远程扫描复用「远程主机与终端」中已验证指纹的 SSH 连接；完全隔离主机支持导入离线 JSON 基线。',
    ],
    steps: [
      { title: '创建巡检方案', detail: '点击「新建方案」，填写方案名，选择要纳入比对的主机（本机 + 远程 SSH 主机），并配置需要核对的环境变量名清单与关键目录/文件路径。' },
      { title: '执行并发扫描', detail: '点击「开始扫描」，系统并发采集各主机 OS/内核、运行时版本、时钟偏移、磁盘使用率以及指定环境变量和目录的 SHA-256 指纹（不采集敏感明文值）。' },
      { title: '在漂移矩阵定位差异', detail: '选择基准主机（默认首台），矩阵自动标红与基准不一致的条目；可勾选「仅看漂移项」快速聚焦问题机器。' },
      { title: '离线基线导入与导出验收报告', detail: '无网络连通时可「导出本机基线」并在另一端「导入离线基线对比」；确认结果后一键导出 Markdown 或 CSV 验收报告。' },
    ],
    playbooks: [
      {
        title: '空气隔离内网机的离线环境验收流程',
        badge: '离线比对',
        summary: '不需要开放 SSH，也能精确对比两台隔离机器的系统与配置漂移。',
        steps: [
          '在基准机与目标机分别打开「多机环境基线比对」，点击顶部「导出本机基线」获得 JSON 文件。',
          '在任意一台装有 DevKit 的电脑上点击「导入离线基线对比」，载入目标机基线 JSON。',
          '查看标红的运行时、时区、时钟与配置指纹差异，并导出验收报告归档。',
        ],
      },
    ],
    permissions: [
      { key: '查看方案与对比结果', detail: '查看已保存方案、最近巡检矩阵与导出报告。' },
      { key: '编辑巡检方案', detail: '允许新增、修改、删除巡检方案与检查项清单。' },
      { key: '执行扫描与导入基线', detail: '允许触发本机/SSH 远程基线采集及导入离线基线。' },
    ],
    storage: 'configs/fleet-radar/state.json（仅保存指纹哈希与版本摘要，不保存环境变量明文）。',
    tips: [
      '对比关键配置目录（如 `/etc/nginx/conf.d` 或应用 `config/`）时，任何单字节变动都会立刻在目录哈希行标红。',
    ],
    related: ['lan-hosts', 'containers', 'incident-blackbox'],
    keywords: ['多机', '基线', '漂移', '环境对比', '巡检', '时钟偏移', '漂移雷达'],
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

  relay: {
    id: 'relay',
    tagline: '基于跳板机 A 一键配置网段路由、WireGuard 隧道、双主机原 IP 互通或单服务转发',
    summary: '解决跨网段、内网隔离环境下访问目标服务或双机互访的痛点：只需填写跳板机 A 的 IPv4 即可自动发现可达网段，支持网段路由/WireGuard 一键接入（失败自动回滚、用完一键撤回）、原 IP 双向互通以及单服务 TCP 转发（SSH/HTTP CONNECT/SOCKS5）。',
    scenarios: [
      '办公机无法直连机房业务网段，通过同时能连两侧的跳板机 A 一键打通，继续用原内网 IP 访问所有服务。',
      '两台分处不同网段的机器 B 和 C 需要以原 IP 互相访问，自动检测路由并生成部署方案。',
      '只需临时访问某个单一端口（如数据库或 FTP），使用「服务转发」模式快速探测可用通道并建立入口。',
    ],
    prerequisites: [
      '一键部署网段路由或 WireGuard 隧道需在桌面端操作并具备对应系统网络配置权限；远程跳板机 A 复用「远程主机与终端」中已确认指纹的 SSH 档案。',
    ],
    steps: [
      { title: '选择互联模式', detail: '顶部切换「网段互联」（默认，用原 IP 访问整段内网）、「原 IP 双向互通」（B↔C 经 A 双向路由）或「服务转发」（单端口转发）。' },
      { title: '读取跳板机 A 的网段与能力', detail: '填写 A 的 IPv4 点击「读取 A 的网段」，DevKit 自动识别本机接口或通过已信任的 SSH 档案读取 A 的直连网段与路由表。' },
      { title: '一键部署或导出手工配置', detail: '核对网段无误后在桌面点击「一键接入」自动配置直连路由或 WireGuard 隧道（失败自动回滚）；也可导出配置手工部署。' },
      { title: '验证与用后还原', detail: '用原 IP 和端口测试服务连通性；使用完毕点击「取消部署」完整恢复原有网络设置。' },
    ],
    playbooks: [
      {
        title: '在总览用一句话快速带入拓扑参数',
        badge: '快捷入口',
        summary: '支持直接从工作台总览输入拓扑地址直达对应模式并自动预填。',
        steps: [
          '输入 `A=192.0.2.1` 或 `跨网路由 192.0.2.1`：直接进入网段互联并预填跳板机 A。',
          '输入 `A=192.0.2.1 B=192.0.2.2 C=192.0.2.6`：直接进入双主机方案并带入三台设备地址。',
          '输入 `跨网转发 10.0.1.8:3306`：直接进入服务转发并预填目标地址和端口。',
        ],
      },
    ],
    permissions: [
      { key: '查看方案与规则', detail: '浏览网段说明、双主机方案与服务规则。' },
      { key: '维护规则', detail: '允许新建、编辑已停止的转发规则，配合检测权限读取 A 的网段。' },
      { key: '检测与启停转发', detail: '允许检测路径、启停服务转发（使用远程 SSH 档案另需「远程主机与终端」SSH 权限；一键接入/取消部署仅限桌面端）。' },
    ],
    storage: 'configs/collaboration/ 保存路由方案与服务规则（WireGuard 私钥等敏感项独立隔离）。',
    tips: [
      '「网段互联」在退出或取消部署后会严格回滚本次新增的路由与隧道，不会破坏宿主机原有网络。',
    ],
    related: ['lan-hosts', 'net-diag', 'projects'],
    keywords: ['跨网', '路由', 'wireguard', '隧道', '跳板机', '端口转发', '跨网互联'],
  },

  'dev-docs': {
    id: 'dev-docs',
    tagline: '按文件夹整理开发文档，可安装 Linux 命令手册离线检索 424 个命令',
    summary: '离线可用的开发文档空间，可以添加「Linux 命令大全」（23 篇分类文档、424 个命令与子命令、1,253 条中文实战示例），同时支持按文件夹自建、编辑、修订和全文检索个人/团队技术文档。',
    scenarios: [
      '内网/离线开发时忘掉 `tar`、`ss`、`journalctl`、`rsync`、`awk` 等命令参数，秒搜中文说明与实战例子。',
      '按项目或技术栈建文件夹沉淀常用脚本手册、接口规范和开发环境搭建笔记。',
    ],
    prerequisites: [
      '请在主机启用「团队知识库与开发文档」。需要命令示例时，再安装「Linux 命令手册」。安装后可离线使用，桌面与共享网页共用主机文档。',
    ],
    steps: [
      { title: '快速检索命令或文档', detail: '在左侧搜索框输入命令名（如 `df -h`）、参数（如 `-tulpn`）或中文用途（如「查看端口」「压缩排除目录」），点击结果直达高亮位置。' },
      { title: '使用本文目录与章节分享', detail: '右侧「本文目录」可快速跳转到具体命令章节，并可复制章节直达链接分享给同事。' },
      { title: '新建目录与编写文档', detail: '点击新建文件夹或新建文档，使用独立 Markdown 编辑器编写内容，自动支持历史版本查看与恢复。' },
    ],
    playbooks: [
      {
        title: '在总览直接输入常用 Linux 命令直达手册',
        badge: '快捷查询',
        summary: '不用先找栏目，在总览框粘贴命令即可匹配进入。',
        steps: [
          '在工作台总览输入「Linux 命令大全」或直接输入 `journalctl -b`、`ls -la`、`df -h` 等命令。',
          '回车打开「开发文档管理」，系统自动带入全文搜索并定位到对应章节。',
        ],
      },
    ],
    permissions: [
      { key: '查阅文档与命令手册', detail: '阅读可选的 Linux 命令大全、自建开发文档与历史版本。' },
      { key: '编辑开发文档', detail: '允许新建文件夹、编写、修改、恢复历史版本与删除自建文档。' },
    ],
    storage: 'configs/planning/ 目录下的开发文档存储（只读命令手册由独立插件提供）。',
    tips: [
      '手册中的示例适配主流发行版，部分专用工具（如 `jq`、`tcpdump`）在目标机需按发行版自行安装。',
    ],
    related: ['knowledge', 'runbooks', 'lan-hosts'],
    keywords: ['文档', 'linux', '命令大全', '手册', 'markdown'],
  },

  knowledge: {
    id: 'knowledge',
    tagline: '团队共享 Markdown 知识库，支持模板、草稿恢复、跨栏目资源引用与历史版本',
    summary: '按目录、项目与标签沉淀团队部署手册、故障复盘与交接文档；提供专注的独立 Markdown 写作页、本地草稿防丢恢复、批量插入应用服务/Nginx/主机等工作台资源链接，以及历史版本对比与恢复。',
    scenarios: [
      '编写系统部署手册时，直接把「服务管理」「Nginx 配置」「远程主机与终端」里的真实实例做成可点击引用插进文档。',
      '接收「故障快照与复盘」一键生成的事件复盘文档，持续沉淀团队排障资产。',
      '通过章节分享链接直接把某一段排障步骤发给同事，在局域网浏览器打开即定位到该标题。',
    ],
    prerequisites: [
      '桌面端与共享网页共用主机上的同一份知识库；写作草稿自动保存在各自本地防意外丢失。',
    ],
    steps: [
      { title: '选用模板或新建文档', detail: '点击「新建文档」，可从空白开始或直接套用「部署手册」「故障排障」「项目交接」内置模板，并设置目录、关联项目和标签。' },
      { title: '插入工作台资源链接', detail: '在写作页点击「插入资源」，按栏目筛选并批量勾选具体的项目、应用服务、Nginx 实例或主机，保存后点击链接即可直达对应实例（反向也可从实例详情查到引用它的手册）。' },
      { title: '全文检索与版本恢复', detail: '通过目录、项目/标签筛选或正文搜索快速找文档；误改时打开「历史版本」预览并一键恢复。' },
    ],
    playbooks: [
      {
        title: '把部署步骤与真实运维实例双向打通',
        badge: '核心亮点',
        summary: '文档不再是死文字，而是可直接跳转操作的活手册。',
        steps: [
          '在部署文档中使用「插入资源」引用对应的 Nginx 实例、应用服务和远程主机。',
          '新人阅读手册时直接点击文中的实例链接即可跳到对应管理页查看日志或重启。',
          '平时在服务详情页也能反向看到「引用此实例的文档」，修改服务前先看手册避免踩坑。',
        ],
      },
    ],
    permissions: [
      { key: '阅读知识库', detail: '阅读全部文档、查看历史版本、全文搜索并按自身权限打开文中的资源链接。' },
      { key: '编辑知识库', detail: '允许新建目录、撰写与修订文档、恢复历史版本及删除文档。' },
    ],
    storage: 'configs/planning/ 目录下的知识库文档与版本快照。',
    tips: [
      '按项目或标签筛选时可就地展开筛选条，窄屏阅读时点击「本文目录」选择章节会自动收起目录并聚焦到对应标题。',
    ],
    related: ['incident-blackbox', 'dev-docs', 'jar', 'nginx', 'projects'],
    keywords: ['知识库', '文档', '复盘', '部署手册', '交接', 'markdown'],
  },

  runbooks: {
    id: 'runbooks',
    tagline: '沉淀参数化运维脚本模板，通过 {{参数}} 表单动态生成命令并标注风险等级执行',
    summary: '把散落在记事本和聊天记录里的常用排查/巡检命令整理成带参数表单的标准手册：支持 `{{参数}}` 占位符必填校验、低/中/高三级风险标识（高风险二次确认）、授权后直接在共享主机执行（自动处理 Windows UTF-8/GBK 中文编码防乱码），并自动记入审计日志。',
    scenarios: [
      '将常用查日志、查端口、清理缓存、探活检查等命令参数化，避免手敲出错或漏参数。',
      '给值班同学或测试开放有限的排障脚本执行权，点击填表即可执行并查看标准输出。',
    ],
    prerequisites: [
      'Windows 使用 PowerShell 执行（自动配置 UTF-8 管道编码并兼容 GB18030 原生控制台输出，无中文乱码）；Linux / macOS 使用 `/bin/sh -c` 执行。',
    ],
    steps: [
      { title: '新建手册模板', detail: '点击「新建手册模板」，填写名称、分类、风险等级（低 / 中 / 高）与命令模板，使用 `{{参数名}}` 标记动态参数并定义参数标签、默认值与是否必填。' },
      { title: '填表预览最终命令', detail: '在右侧表单填写参数值，下方实时渲染「生成的最终命令」，可先「复制命令」手动贴到其他终端。' },
      { title: '在共享主机执行', detail: '核对最终命令无误后点击「在共享主机执行」（高风险模板自动弹出二次确认），实时查看退出码、耗时与输出（内置 30 秒超时与进程树清理防僵尸进程）。' },
    ],
    playbooks: [
      {
        title: '编写跨团队复用的参数化排障模板',
        badge: '模板示例',
        summary: '用清晰的 {{参数}} 与默认值约束输入，既安全又省事。',
        steps: [
          '新建模板，风险等级设为「低风险」，添加参数 `service`（服务名）和 `port`（端口，默认 8080）。',
          '命令模板填入下方示例；团队成员只需填两个框就能一键执行，每次执行结果自动写入审计。',
        ],
        code: {
          label: '参数化模板示例（Windows PowerShell / Linux Shell）',
          content:
            '# Windows 示例：检查端口连通与输出中文摘要\n' +
            'echo "检查服务 {{service}} 端口 {{port}}"; Test-NetConnection -ComputerName 127.0.0.1 -Port {{port}}\n\n' +
            '# Linux / macOS 示例：查看进程与最近日志\n' +
            'echo "检查服务 {{service}} 端口 {{port}}" && ss -lntp | grep ":{{port}} "',
        },
      },
    ],
    permissions: [
      { key: '查看手册与复制命令', detail: '浏览模板清单、填表预览并复制最终命令。' },
      { key: '编辑脚本模板', detail: '允许新增、修改与删除运维手册模板。' },
      { key: '在主机执行脚本', detail: '高敏权限，允许在共享主机上真实执行渲染后的命令，每次执行写入审计日志。' },
    ],
    storage: 'configs/ops-hub/runbooks.json（执行记录写入 ops-audit.jsonl）。',
    tips: [
      '必填参数为空时后端会直接拦截拒绝执行；高风险模板执行前请务必核对「生成的最终命令」。',
    ],
    related: ['cron-jobs', 'audit-release', 'lan-hosts', 'dev-docs'],
    keywords: ['运维脚本', 'runbook', '参数化', '手册', '命令模板', '排障'],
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

  'project-archive': {
    id:'project-archive', tagline:'按项目和排除范围生成归档',
    summary:'选择共享主机或远程主机上的代码项目，预览排除项并合并打包或为每个项目生成独立压缩包。',
    scenarios:['将六个前端项目合成一个归档，递归排除依赖。','只排除各项目根层的构建产物，并保存为可重复执行的规则。'],
    prerequisites:['网页访客使用管理员已授权的来源目录。SSH/SFTP 档案需要已确认的主机指纹。'],
    steps:[{title:'新建规则',detail:'新规则的来源为空。在左侧填写规则名称。点「选择目录」，在弹窗中打开授权文件夹，进入项目目录后点「选择此文件夹」。'},{title:'配置规则',detail:'选择子项目、格式及排除项，按需选择此规则的成品保存目录。新规则默认保留点目录。'},{title:'查看成品',detail:'执行后在同页查看保存位置或下载成品。整体打包直接保存压缩包；分别打包新建一层文件夹，里面的压缩包以项目名命名。压缩包或文件夹名称中的时间采用发起打包时的本地时区。'}],
    playbooks:[{title:'复用六项目规则',summary:'在规则中保存选择、排除深度和格式。',steps:['勾选六个项目并保存命名规则。','下次点运行；加密任务需输入本次密码。']}],
    permissions:[{key:'create',detail:'创建打包、预览和管理自己的规则。'},{key:'download',detail:'下载所属任务的成品。'}],
    storage:'规则随主机配置保存，临时成品保留 24 小时。', tips:['分卷 ZIP 须收齐所有卷并从 .zip 打开。'],
    related:['file-shares','lan-hosts'],keywords:['源码','分卷','加密 ZIP'],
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

  whiteboard: {
    id: 'whiteboard',
    tagline: '多人局域网实时同步的截图与空白画布标注白板，支持导出 PNG',
    summary: '贴一张界面截图或新建一块空白画布，多台设备在局域网内同步圈选、画箭头、手绘、打文字标注，支持拖动分界线对照原图与标注，并一键导出合成后的 PNG 图片。',
    scenarios: [
      'UI 走查与前端缺陷评审：直接粘贴页面截图，产品、设计和开发在各自浏览器里同屏圈出修改点。',
      '架构讨论或接口时序讲解：新建横屏空白画板，边聊边画草图并导出 PNG 贴进知识库或发版文档。',
    ],
    prerequisites: [
      '桌面端与共享网页通过局域网实时同步标注，接收方无需安装插件。',
    ],
    steps: [
      { title: '粘贴截图或新建空白画板', detail: '直接 Ctrl/Cmd+V 粘贴剪贴板截图、拖入本地图片，或选择横屏/方形/竖屏规格创建空白画板。' },
      { title: '多人协同标注', detail: '选择画笔、矩形框、箭头、文字等工具在画布标注；点击「邀请设备」把白板共享给局域网同事共同绘制。' },
      { title: '原图对照与导出 PNG', detail: '截图白板支持拖动分界线（或键盘方向键）实时对照原图与标注效果；完成后点击「导出 PNG」保存含全部标注的成品图。' },
    ],
    playbooks: [
      {
        title: '高效做一次 3 分钟的远程界面走查',
        badge: '协作技巧',
        summary: '不用反复发截图打马赛克来回传，一张同步白板解决所有标注。',
        steps: [
          '截图后在白板空库直接粘贴创建画板，点「邀请设备」发给设计/后端。',
          '双方各自用不同颜色圈出问题并写清文字说明。',
          '走查完毕一键导出 PNG，直接粘进「待办清单」或「团队知识库」留档。',
        ],
      },
    ],
    permissions: [
      { key: '查看与导出白板', detail: '查看画板列表、实时看到他人标注及导出 PNG。' },
      { key: '创建与协同标注', detail: '允许新建画板、绘制/文字标注、重命名、清除标注与删除画板。' },
    ],
    storage: 'configs/collaboration/ 保存画板底图与标注图层数据。',
    tips: [
      '若需要验证页面截图对色盲/低视力用户的可读性或像素级对比两张设计稿差异，可配合颜色与设计分类中的「色盲与视觉无障碍模拟」与「截图像素对比」。',
    ],
    related: ['transfer', 'knowledge', 'project-todos'],
    keywords: ['白板', '截图', '标注', '画布', '协作', 'png'],
  },
};
