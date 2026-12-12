# 官方插件拆分路线图

以 3.5.0 为基线，2026-12-12 建立。这里跟踪候选和实施证据。实际可下载版本见[官方插件目录](../README.zh-CN.md#官方插件)和[独立发布页](https://github.com/suyh1/DevKit-Plugins/releases/tag/plugin-catalog)。第三方安装暂不开放。

## 继续开发

截至 2026-12-12，01–38 均已随 [DevKit 3.6.0](https://github.com/suyh1/DevKit/releases/tag/3.6.0) 开放使用。当前 38 项官方插件包含原有的 Mermaid、待办清单和远程托管 Node.js。多个栏目共用同一插件，平台驱动分包。

- 主仓库 [DevKit](https://github.com/suyh1/DevKit) 的 `main` 负责宿主接口、运行时注册、任务状态、总览匹配、安装与回归。在线列表以已验证的远端目录为准，离线列表以用户选定的文件夹为准。新增插件应在两个来源各测一次，并检查另一个来源不会多出未收录的卡片。
- 独立仓库 [DevKit-Plugins](https://github.com/suyh1/DevKit-Plugins) 的 `main` 负责插件实现、入口声明、依赖、测试、分类、双语功能说明和独立发布。两仓库本地为同级目录。先读[开发手册](https://github.com/suyh1/DevKit-Plugins/blob/main/docs/development.md)，按需复用工具接口 3 和工作区、资源及驱动接口 4，在插件仓库验证并发布，再由主程序接入已签名的目录。不要把插件实现复制回主仓库。
- DevKit 3.5.0 支持单包导入。01–38 的插件入口、接口 2–4、分类下载与双来源管理从 [DevKit 3.6.0](releases/3.6.0.md) 开始提供。

## 工作台如何显示插件功能

插件通过清单中的 `contributes` 声明工具、共享栏目、协议和扩展功能。主机校验已安装的包，按当前平台和启用状态建立注册表。缺少入口声明的旧包不再加载，升级插件后可继续使用原有业务数据。在线、离线和局域网目录只用于发现和管理插件。工作台无需为尚未安装的包预留按钮或栏目。

- 侧栏、总览、工具库、搜索和共享设置都按当前注册表展示。旧版收藏、置顶、排序、工作区和资源链接不能新增入口。插件启停后，当前会话同步更新。
- 一个插件可提供多个入口。例如，`documents` 同时注册「团队知识库」和「开发文档管理」，`mock-data` 同时提供本机的「批量 Mock 数据」与共享的「接口模拟服务」。停用任一个插件时，宿主会撤销它提供的所有入口并卸载对应页面，已保存的数据保留。
- 插件也可以只扩展现有栏目。未启用相应协议、驱动或扩展时，不注册对应操作，保留基础 SSH、SFTP 等已注册的功能。网页再按主机开放范围与访客授权筛选。

## 进度与维护

- [x] 阶段 1 · 分类与发现。签名目录、桌面端、命令行、两个仓库的中英文 README 和预发布正文使用同一组元数据。新条目按宿主支持的接口接入。
- [x] 阶段 2 · 离线智能搜索（01）。迁出模型、索引、推理引擎和 Worker，验证精简包与热切换。
- [x] 阶段 3 · 文件与图形（02–08）。宿主管理文件、任务、预览与导出，7 个独立插件提供 11 个工具的计算能力。
- [x] 插件管理补充 · 在线库与离线文件夹库共用一套界面，支持一键分类下载、递归扫描、离线批量安装和命令行。此项属于宿主，不占用候选编号。
- [x] 阶段 4 · 专项开发能力（09–15）。工具、只读手册、Mock 生成与项目打包按需安装。
- [x] 阶段 5 · 共享栏目（16–30）。工作区组件独立发布，宿主管理数据、授权和长期任务。
- [x] 阶段 6 · 协议、驱动与深度集成（31–38）。按平台和会话隔离驱动，保留基础终端与 SQL 能力。

勾选表示开发和本地验收完成。只有插件和对应主程序均已发行时才标记“已发布”。

每项保留固定编号。状态依次为候选、实施中、已验证、已发布。候选可经复核改为保留或暂缓并记录原因。实施时在同一变更中更新表格和下方证据，写明测试命令、对应插件版本及主程序最低版本。插件发布与主程序发版分别记录。全部子项通过验收后再勾选阶段。

3.5.0 已有 Mermaid 绘图、待办清单和远程托管 Node.js 三项能力，共五个包。SSH 按目标机选择 Windows x64、Linux x64 或 Linux ARM64。macOS 目标机使用已有 Node.js。本轮已扩展到全部规划项。后续结合发行后的下载量与安装反馈评估常用组合。

## 实施清单

P1 优先考虑可独立分发的资源和工具，P2 需要共享服务契约，P3 需要平台或会话隔离。用户按用途查找，技术类型单独描述。跨分类的依赖只安装一次。

| 编号 | 优先级 | 功能 | 用途分类 | 迁移边界与专项验收 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 01 | P1 | 离线智能搜索 | 智能增强 | 普通搜索、直接命中和内容识别常驻，按需加载本地语义模型 | 已发布 |
| 02 | P1 | Excel 工作簿工具 | 数据处理 | 工作表、公式缓存和导出，保留 CSV 和文件入口 | 已发布 |
| 03 | P1 | Parquet 查看器 | 数据处理 | 列式解析、分批预览和导出 | 已发布 |
| 04 | P1 | SQLite 离线查看器 | 数据库 | 只读打开文件，区分在线数据库连接 | 已发布 |
| 05 | P1 | SVG 工具 | 图形与设计 | 优化和预览，保留通用图标渲染 | 已发布 |
| 06 | P1 | 图片处理工具箱 | 图形与设计 | 压缩、截图像素比较和站点图标共用编解码 | 已发布 |
| 07 | P1 | 字体工具 | 图形与设计 | 字形预览与解析，保留系统字体显示 | 已发布 |
| 08 | P1 | 地理与坐标 | 数据处理 | 坐标转换与地理文件识别 | 已发布 |
| 09 | P1 | 前端代码格式化 | 开发工具 | 提取 Prettier，保留基础文本和 JSON 操作 | 已发布 |
| 10 | P1 | Java 与 JVM 诊断 | 开发工具 | 线程栈、GC、JAR、Maven 共用诊断入口 | 已发布 |
| 11 | P1 | 前端性能分析 | 开发工具 | Source Map、CPU 火焰图、构建体积 | 已发布 |
| 12 | P1 | Protobuf | 开发工具 | 描述文件与消息编解码 | 已发布 |
| 13 | P1 | Mock 数据生成 | 数据处理 | 前后端共用 Faker，与 24 协调 | 已发布 |
| 14 | P1 | Linux 命令手册 | 文档与协作 | 内置资料与用户文档分离，保留自建内容 | 已发布 |
| 15 | P1 | 代码项目打包 | 开发工具 | 文件选择、忽略规则、导出，保留通用压缩能力 | 已发布 |
| 16 | P2 | 团队知识库 | 文档与协作 | 权限、附件、修订恢复 | 已发布 |
| 17 | P2 | 开发文档 | 文档与协作 | 文档目录、版本、检索和 14 的挂载 | 已发布 |
| 18 | P2 | 白板 | 文档与协作 | 协作同步、断线和未保存画布 | 已发布 |
| 19 | P2 | Git 工作台 | 开发工具 | 仓库操作和凭据边界，保留项目引用 | 已发布 |
| 20 | P2 | 数据库与缓存 | 数据库 | 连接、驱动、查询与写入确认 | 已发布 |
| 21 | P2 | 容器与 Compose | 运维与部署 | 主机授权、日志和运行状态 | 已发布 |
| 22 | P2 | 定时任务 | 运维与部署 | 调度恢复、重复执行保护 | 已发布 |
| 23 | P2 | 运维脚本库 | 运维与部署 | 执行权限、取消和审计 | 已发布 |
| 24 | P2 | Mock 接口 | 网络与通信 | 端口、规则和 13 的可用性 | 已发布 |
| 25 | P2 | HTTP 代理与故障注入 | 网络与通信 | 代理生命周期、证书和规则恢复 | 已发布 |
| 26 | P2 | 网络协议调试 | 网络与通信 | 活跃连接、收发记录和 33 的可选依赖 | 已发布 |
| 27 | P2 | 多机基线 | 安全与审计 | 跨主机授权、快照比较 | 已发布 |
| 28 | P2 | 故障复盘 | 运维与部署 | 事件记录、日志引用和导出 | 已发布 |
| 29 | P2 | 发布单 | 运维与部署 | 审批、执行状态和回滚 | 已发布 |
| 30 | P2 | 环境密钥 | 安全与审计 | 仅迁移管理界面和业务，底层凭据保护常驻 | 已发布 |
| 31 | P3 | VNC | 网络与通信 | 远程桌面会话隔离和断开 | 已发布 |
| 32 | P3 | RDP | 网络与通信 | 系统客户端探测与平台降级 | 已发布 |
| 33 | P3 | 串口驱动 | 运行时与驱动 | 终端与协议调试共享，核对四平台原生二进制 | 已发布 |
| 34 | P3 | FTP 与 FTPS | 网络与通信 | 传输队列、证书与断点恢复 | 已发布 |
| 35 | P3 | Telnet | 网络与通信 | 登录与终端生命周期 | 已发布 |
| 36 | P3 | 跨网隧道 | 网络与通信 | 端口转发和连接清理 | 已发布 |
| 37 | P3 | 高级终端 | 运维与部署 | 保留基础 SSH，隔离扩展会话 | 已发布 |
| 38 | P3 | 专业 SQL 分析 | 数据库 | 与 20 协作，保留基础 SQL 工具 | 已发布 |

## 保留在主程序

总览、导航、基础文本和数据工具、项目中心、HTTP 调试、服务管理、Nginx、日志中心、监控、基础 SSH 和 SFTP、快传、认证授权、配置、审计底层及插件管理。后续可按开发、数据和运维场景推荐组合，默认由用户选择安装。

## 每项验收

- 独立仓库可单独构建、测试、签名和发布。通用包使用 `名称-版本.devkit-plugin`，平台包使用 `名称-平台-版本.devkit-plugin`，版本从 1.0.0 开始。同版内容不可替换。
- 用全新安装和带旧偏好的配置分别验证。未注册时，目录、搜索、推荐、共享设置和标签都应隐藏相关入口。启用后用真实输入检查对应工具、栏目和操作，停用或卸载后复测旧链接和已打开标签，再次启用时验证数据和草稿。检查桌面和窄屏、首末项键盘操作、访客授权和运行中任务保护。
- 在线和离线均验证签名、接口、文件与摘要。损坏、冲突、断网或缺依赖时可回退和重试。只允许宿主支持的官方接口。
- 四种桌面目标与独立服务分别检查产物、依赖和平台提示。记录实测体积与测试覆盖，区分本地验证、云端验证和已发行状态。

## 实施记录

### DevKit 3.6.0 正式发行

2026-12-12 · [主程序 3.6.0](https://github.com/suyh1/DevKit/releases/tag/3.6.0) 已发布，沿用现有的[官方插件目录](https://github.com/suyh1/DevKit-Plugins/releases/tag/plugin-catalog)。升级后请在提供服务的主机上安装相应插件。已有定时任务在启用插件后从下一次计划时间继续，错过的任务不会补跑。

[五个产物的构建与验证](https://github.com/suyh1/DevKit/actions/runs/48991423465)和[标签发布](https://github.com/suyh1/DevKit/actions/runs/48991657087)使用[同一提交](https://github.com/suyh1/DevKit/commit/c9a5092ea2b2c57f63b616c5d12a7827dba89042)。从收到标签到发布用时 147 秒。五个附件的大小和 SHA-256 与发行清单一致。内置插件目录与线上签名目录一致，43 个包均与已发布的摘要匹配，本次没有重发插件。

| 发行文件 | 3.5.0（字节） | 3.6.0（字节） | 缩减 |
| --- | ---: | ---: | ---: |
| Windows x64 | 197,133,102 | 173,601,414 | 11.9% |
| Linux amd64 | 170,868,684 | 146,522,840 | 14.2% |
| Linux ARM64 | 170,938,918 | 146,604,052 | 14.2% |
| macOS Apple Silicon | 162,157,119 | 137,778,927 | 15.0% |
| Node.js 24 独立服务 | 26,786,294 | 5,395,556 | 79.9% |

### 分阶段验证记录

- 2026-12-12 · 基线为 [DevKit 3.5.0](https://github.com/suyh1/DevKit/releases/tag/3.5.0)。独立服务 ZIP 为 26,786,294 字节，其中搜索相关资源压缩后约 20.2 MB。正式发行文件的大小对比见上表。
- 2026-12-12 · 阶段 1 已验证。[插件仓库的分类与构建变更](https://github.com/suyh1/DevKit-Plugins/commit/d6417fa)已通过[独立发布工作流](https://github.com/suyh1/DevKit-Plugins/actions/runs/48973573374)。签名目录有 4 个非空分类、6 个包。新增接口 2 的搜索提供方可被发现，其他新能力仍需宿主提供相应接口。测试覆盖签名发现、未知接口拒绝、离线导入和缓存丢失后的管理。桌面与窄屏分别检查 1、6、320 条记录的筛选、首末项和键盘操作。
- 2026-12-12 · 阶段 2 已验证。[task-search 1.0.0](https://github.com/suyh1/DevKit-Plugins/tree/main/plugins/task-search) 已发布，20,199,300 字节。主程序最低版本为 3.6.0，要求支持插件接口 2。正式版 3.5.0 继续使用内置搜索。Windows x64 本地试打独立服务 ZIP 约 6.62 MB，比基线小约 75%。
- 搜索验收使用 `node scripts/evaluate-task-search.mjs --core` 和 `node scripts/evaluate-task-search.mjs`。62 条输入中基础版命中 48 条，启用插件后命中 50 条，两者均正确拒绝 12 条。另运行 `node scripts/smoke-desktop.mjs --search-only` 验证热切换，运行 `node scripts/check-project-server.mjs --with-plugins` 验证实际 ZIP 安装和访客授权。
- 2026-12-12 · 阶段 3 已验证。[插件实现](https://github.com/suyh1/DevKit-Plugins/commit/d98758e)通过[独立构建与发布](https://github.com/suyh1/DevKit-Plugins/actions/runs/48976172498)。02–08 依次对应 excel、parquet、sqlite-viewer、svg-optimizer、image-tools、font-inspector、geography，均为 1.0.0，使用桌面工具接口 3。主程序最低版本为 3.6.0，正式版 3.5.0 继续使用内置功能。
- [官方插件功能指南](https://github.com/suyh1/DevKit-Plugins/blob/main/docs/plugins.zh-CN.md)按分类列出入口、输入和结果。新增或修改插件时同步维护插件仓库的 plugin.json，构建自动生成双语指南和 README，流水线检查并回写。阶段 3 完成时有 6 个分类，11 项插件，13 个包。
- 桌面侧栏新增「官方插件」独立页面。使用 `node scripts/smoke-desktop.mjs` 分别带 `--search-only`、`--tool-plugins-only`、`--geography-only` 和 `--analysis-only` 验证宽窄屏筛选、首末项、真实离线包导入、原任务恢复、启停、卸载、图片与图标导出。使用 `node --test server/official-plugins.check.mjs` 验证在线与离线安装和工具入口绑定。独立服务 ZIP 本地试打约 6.63 MB，已验证解压运行和访客权限。
- 2026-12-12 · [阶段 3 主程序接入](https://github.com/suyh1/DevKit/commit/b017909)已推送。插件管理补充已完成，详见[离线安装与共享说明](workspace-sharing.md#从离线文件夹安装)和[独立插件指南](https://github.com/suyh1/DevKit-Plugins/blob/main/docs/plugins.zh-CN.md#从文件夹离线安装)。`devkit plugin folder "./plugins"` 设置文件夹，`devkit plugin offline` 查看离线库，`devkit plugin install excel --offline` 仅从该库安装。单包“离线导入”保留。
- 回归使用 `node --test server/official-plugins.check.mjs server/desktop-plugin-cli.check.mjs` 验证两库独立、目录持久化、签名、安装前重新校验、版本选择、禁止降级和停用状态保持。`node scripts/smoke-desktop.mjs --offline-plugins-only` 在 1360 和 390 像素宽度分别验证空文件夹、两个真实插件包、510 个损坏包、分类与搜索、键盘操作、单装与批量、启停卸载、目录断开重试和切换来源。桌面回归的在线目录由签名清单模拟，离线操作不发出目录或包的下载请求。另用真实在线库读取 13 个包并在隔离目录安装 Excel 1.0.0。[双语指南更新](https://github.com/suyh1/DevKit-Plugins/commit/9890343)已通过[独立构建和发布](https://github.com/suyh1/DevKit-Plugins/actions/runs/48979306926)，未更改插件版本。`node scripts/check-project-server.mjs --with-plugins` 检查解压后的独立服务命令与访问权限。

### 阶段 4 · 09 前端代码格式化

- 2026-12-12 · [code-format 1.0.0](https://github.com/suyh1/DevKit-Plugins/commit/93274d9bc76251dc903baa60085a5a72f436f95c) 已通过[独立构建、签名和发布](https://github.com/suyh1/DevKit-Plugins/actions/runs/48980317683)。当时的通用包 为 500,700 字节，要求主程序支持工具接口 3 及前端代码格式化入口。主程序最低版本为 3.6.0，已发行的 3.5.0 继续使用内置功能。
- 插件仓库运行 `npm test`、`npm run build`、`npm run verify`、`npm run docs:update` 和 `npm run test:docs`。验证 JS / JSX、TS / TSX、CSS、SCSS 和 HTML，覆盖缩进、引号、内嵌脚本与样式、语法错误及 200,000 字符边界。旧包摘要不变。签名目录包含 7 个分类、12 项插件、14 个包。主程序 README 从签名目录统计 8 个工具插件和 12 个工具入口。
- 宿主运行 `npm test`、`npm run build`、`npm run test:release`、`npm run docs:update`、`npm run test:docs` 和 `node scripts/evaluate-task-search.mjs --core`。宿主保留基础文本、JSON、源码编辑、结果查看、复制及导出。总览按源码、文件扩展名或格式化请求选中语言。`node --test server/official-plugins.check.mjs server/desktop-plugin-cli.check.mjs` 检查工具绑定、签名和来源隔离。另用真实在线库及离线文件夹分别安装并校验 1.0.0。
- Windows x64 运行 `node scripts/smoke-desktop.mjs --tool-plugins-only` 和 `node scripts/smoke-desktop.mjs --offline-plugins-only`。验证总览导入、源码和设置保留、复制与导出、窄屏报错重试、启停及卸载。离线库在 1360 和 390 像素下检查空目录、3 个真实包和 509 个损坏包、分类筛选、首末项和批量安装。
- Windows x64 运行 `node scripts/smoke-desktop.mjs --workbench-only --without-sharing-settings`，通过 114 个工具的界面回归，覆盖前端代码格式化、基础文本与 JSON 工作流、桌面保存与取消。
- 本地检查四种目标的桌面打包目录。主程序已移除 Prettier 依赖和原有 6 个解析与排版脚本（构建后共 1,817,317 字节，未压缩）。运行 `node scripts/package-project-server.mjs` 和 `node scripts/check-project-server.mjs --with-plugins`，试打独立服务 ZIP 约 6.64 MB，解压运行后确认主机安装插件不会向共享访客开放格式化脚本。

### 阶段 4–6 · 10–38

2026-12-12 完成接入。[首批发布](https://github.com/suyh1/DevKit-Plugins/actions/runs/48985560703)、[工作区模块兼容修复](https://github.com/suyh1/DevKit-Plugins/actions/runs/48986182060)、[文档与 Git 筛选修复](https://github.com/suyh1/DevKit-Plugins/actions/runs/48987094412)和[全量元数据更新](https://github.com/suyh1/DevKit-Plugins/actions/runs/48987425760)均由插件仓库独立构建并签名。下表列出本次宿主验证的版本，主程序最低版本为 3.6.0。已发行的 3.5.0 保持内置行为，不能直接使用新增接口。

| 编号 | 插件及版本 | 宿主与插件分工 |
| --- | --- | --- |
| 10–12 | `java-diagnostics`、`frontend-performance`、`protobuf` 1.0.1 | 接口 3 在 Worker 中处理诊断、映射和编解码。主程序负责选择文件、读取通用 ZIP 目录、展示和导出。 |
| 13、24 | `mock-data` 1.0.1 | 桌面生成和 HTTP Mock 服务复用同一套规则与数据生成器，安装一次。服务运行中保护插件。 |
| 14–15 | `linux-manual`、`project-archive` 1.0.1 | 接口 4 提供只读手册、项目打包界面与归档服务。自建文档、访问授权和通用压缩功能独立保留。 |
| 16–17、19 | `documents`、`git` 1.0.3 | 两个文档栏目复用编辑器，存储与授权分开。Git 工作台保留筛选外的已选数量，批量动作明确作用范围。 |
| 18、20–23 | `whiteboard`、`db-workbench`、`containers`、`cron-jobs`、`runbooks` 1.0.2 | 接口 4 工作区组件处理交互和业务流程。主机保管配置、连接和执行状态。停用定时任务会暂停调度，恢复后从下次计划时间继续，不补跑。 |
| 25–30 | `traffic-proxy`、`protocol-lab`、`fleet-radar`、`incident-blackbox`、`audit-release`、`env-vault` 1.0.2 | 界面和前端流程独立分发。共享服务按启用状态与访客授权开放，跨栏目操作另查目标插件。 |
| 31–32、36–37 | `remote-desktop`、`relay`、`terminal-tools` 1.0.2 | VNC 与网页远程桌面共用客户端插件。主程序负责系统 RDP 客户端、会话生命周期和隧道进程。高级终端增添缓冲区查找和文本导出，基础 SSH、SFTP 保留。 |
| 33–35 | `serial-driver` 四种目标包、`file-transfer`、`telnet` 1.0.1 | 原生串口驱动按本机选择，在子进程运行，供终端和协议调试共用。FTP/FTPS 和 Telnet 协议实现独立分发。 |
| 38 | `sql-analysis` 1.0.1 | 接口 3 提供 MyBatis、执行计划、方言和 DDL 分析。基础 SQL 格式化仍可直接使用。 |

宿主保留共享栏目的后端管理器、数据、凭据、权限、进程控制及审计。按请求和长任务分别保护正在使用的插件。桌面端和独立服务读取同一格式的签名目录，均不依赖插件仓库检出目录。工作区 UI 1.0.0 不兼容，宿主拒绝加载，需更新到修复版本。

### 分类下载与离线安装

- 当前签名目录有 10 个分类、38 项插件、43 个包，共 148,711,017 字节。13 个桌面工具插件覆盖 25 个工具入口。使用 **官方插件 → 在线安装 → 下载全部插件** 创建按用途分组的 `DevKit-Plugins` 文件夹，附带全平台包与官方签名清单。可复用已校验的文件，切换来源和安装均由用户决定。
- 包内 `plugin.json` 含分类、名称、平台、接口及双语使用说明。分类来自摘要匹配的签名清单，未签名的包不能通过自报元数据获取执行权限。离线库递归读取混放的包和清单，跳过目录链接，同一插件只显示最高兼容版本。Windows x64 实测可直接打开 40 个包，另 3 个串口驱动仅适用于其他平台。
- 两个仓库分别运行 `npm run docs:update` 和 `npm run test:docs`。插件仓库运行 `npm test`、`npm run build` 和 `npm run verify`，验证目标包、内外元数据、摘要及双语目录。主仓库运行 `npm test`、`npm run build`、`npm run test:http`、`npm run test:ops`、`npm run test:release` 和 `node scripts/evaluate-task-search.mjs --core`。
- 在主仓库设置 `DEVKIT_TEST_PLUGINS=1`、`DEVKIT_LIVE_CATALOG=1`，运行 `node --test server/plugin-delivery.check.mjs server/plugin-download.check.mjs server/offline-plugins.check.mjs server/official-plugins.check.mjs server/workspace-plugins.check.mjs server/workspace-lease.check.mjs`。检查真实在线下载、断网安装、混放、重复版本、损坏重试、路径替换、访问控制、运行中保护和停用后的恢复。
- Windows x64 使用 `node scripts/smoke-desktop.mjs` 分别运行 `--tool-plugins-only`、`--workspace-plugins-only`、`--workspace-pages-only`、`--dev-docs-only`、`--git-only`、`--archive-only`、`--vnc-only`、`--collaboration-only` 和 `--offline-plugins-only`。覆盖 28 个共享栏目、1,000 个 Git 文件、5,000 个归档目录、认证失败重试和宽窄屏输入恢复。
- Windows x64 本地逐一检查四种目标的桌面打包目录和适配的驱动。用 `node scripts/package-project-server.mjs` 试打独立服务 ZIP 约 5.38 MB，较 3.5.0 基线缩减约 80%。用 `node scripts/check-project-server.mjs --with-plugins` 验证解压运行与权限。实体串口设备和发布后真实使用量需另行核实。

### 分类下载目录与分批发布

在 [DevKit-Plugins](https://github.com/suyh1/DevKit-Plugins/commit/cf0086a) 引入新版分发流程。保留原 `official-plugins` 发布页、已下载的包及旧版主程序使用的签名清单。新入口提供带分类导航的双语下载页和独立的最新版签名索引。在插件仓库执行 `npm run release:prepare` 生成批次记录与分类文档。工作流按变更批次创建有版本的 Release，同一插件的多个平台包一起发布。已发布的文件沿用原下载地址，未修改的插件无需重复上传。发布前校验全部引用的文件，发布后复查新旧主程序的下载与离线安装。主程序只接受固定官方仓库原地址和 `plugins-YYYYMMDD-12位摘要` 批次的精确文件地址。

[目录发布工作流](https://github.com/suyh1/DevKit-Plugins/actions/runs/48988909487)通过。新旧签名索引校验均覆盖现有 43 个包，首次迁移未重复上传插件。通过发布模拟测试验证批次首次上传、补传重试和重复执行。桌面离线库在 1360 与 390 像素下通过整库下载、重试、直接使用、重新归类与安装检查。

### 配置备份与插件迁移

- [x] 已验证。[迁移插件数据](project-center.md#迁移插件数据)沿用 configs ZIP。桌面与按授权下载的共享备份增加插件 ID、版本和启停状态。主机校验清单，只从官方目录取得插件名称和安装目标。配置内的凭据需妥善保管。安装包、已设置的离线库和本机插件状态独立管理。
- 恢复前可展开版本、兼容性与启停差异。缺失或未知插件不阻止数据恢复，备份中的标记不会改变目标主机插件状态。已在目标主机启用的服务和定时任务可能按新配置运行。恢复后可从“配置文件”查看尚未补齐的插件并进入在线库或离线库。独立服务在原恢复命令后加 `--preview` 可先核对差异。
- 验证使用 `npm run test:projects`、`npm run test:http`、`npm test`，并设置 `DEVKIT_TEST_PLUGINS=1` 验证文档历史、待办、Mock 和任务计划的实际 ZIP 往返，以及旧备份、无效清单、嵌套路径和中断重试。Windows 上运行 `node scripts/smoke-desktop.mjs --messages-only` 和 `--config-restart-only`，检查桌面及窄屏、首末项、草稿保护、自动重启和恢复后按插件定位两种来源。
- 用实际打包的独立服务 ZIP（5,393,865 字节）分别在有插件和无插件的环境中下载授权配置备份，在无插件目录预览并恢复，确认没有写入插件安装目录。

### 局域网离线插件库

- [x] 主程序支持[通过局域网共享插件库](workspace-sharing.md#通过局域网共享插件库)。存放离线库的主机按需开放只读 HTTP 端口。接收端按类别查看、筛选和安装，独立验证签名、平台与包摘要。共享和安装不改变插件打包格式与发布流程。配置恢复后的差异清单也可转到局域网安装。
- 使用 `node --test server/offline-plugins.check.mjs server/plugin-library-http.check.mjs server/desktop-plugin-cli.check.mjs` 检查双目录、跨平台包、断线及异常库。使用 `node scripts/smoke-desktop.mjs --offline-plugins-only` 检查宽窄屏共享、连接、按需安装与停止。测试只绑定本机回环地址。
