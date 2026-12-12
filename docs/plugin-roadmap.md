# 官方插件拆分路线图

以 3.5.0 为基线，2026-12-12 建立。这里跟踪候选和实施证据。实际可下载版本见[官方插件目录](../README.zh-CN.md#官方插件)和[独立发布页](https://github.com/suyh1/DevKit-Plugins/releases/tag/official-plugins)。第三方安装暂不开放。

## 继续开发

截至 2026-12-12，阶段 1–3、插件库切换与阶段 4 的 09 已完成开发和本地验证。**下一步从 10「Java 与 JVM 诊断」开始**，10–15 仍为候选。先复核线程栈、GC、Maven 文本分析与 JAR 文件检查的边界。JAR 与 ZIP 目录对比共用归档读取逻辑，保留通用 ZIP 检查、服务管理和宿主的图表、文件与导出流程。确认边界后再把 10 标为实施中。

- 主仓库 [DevKit](https://github.com/suyh1/DevKit) 的 `main` 负责宿主接口、工具入口、任务状态、总览匹配、安装与回归。在线列表以已验证的远端目录为准，离线列表以用户选定的文件夹为准。新增插件应在两个来源各测一次，并检查另一个来源不会多出未收录的卡片。
- 独立仓库 [DevKit-Plugins](https://github.com/suyh1/DevKit-Plugins) 的 `main` 负责插件实现、依赖、测试、分类、双语功能说明和独立发布。两仓库本地为同级目录。先读[开发手册](https://github.com/suyh1/DevKit-Plugins/blob/main/docs/development.md)，按需复用工具接口 3，在插件仓库验证并发布，再由主程序接入已签名的目录。不要把插件实现复制回主仓库。
- 已发行的 DevKit 3.5.0 支持单包导入。离线智能搜索、接口 3 的工具插件和双来源管理需要后续主程序版本。发布前继续以“已验证”跟踪。

## 进度与维护

- [x] 阶段 1 · 分类与发现。签名目录、桌面端、命令行、两个仓库的中英文 README 和预发布正文使用同一组元数据。新条目按宿主支持的接口接入。
- [x] 阶段 2 · 离线智能搜索（01）。迁出模型、索引、推理引擎和 Worker，验证精简包与热切换。
- [x] 阶段 3 · 文件与图形（02–08）。宿主管理文件、任务、预览与导出，7 个独立插件提供 11 个工具的计算能力。
- [x] 插件管理补充 · 在线库与离线文件夹库共用一套界面，支持离线批量安装和命令行。此项属于宿主，不占用候选编号。
- [ ] 阶段 4 · 专项开发能力（09–15）。09 已验证，10–15 待复核。先做只读或纯计算工具，最后处理服务端共享依赖。
- [ ] 阶段 5 · 共享栏目（16–30）。先验证数据所有权、授权与任务生命周期，再逐项迁移。
- [ ] 阶段 6 · 协议、驱动与深度集成（31–38）。按平台验证安装、占用保护与回退。

勾选表示开发和本地验收完成。只有插件和对应主程序均已发行时才标记“已发布”。

每项保留固定编号。状态依次为候选、实施中、已验证、已发布。候选可经复核改为保留或暂缓并记录原因。实施时在同一变更中更新表格和下方证据，写明测试命令、对应插件版本及主程序最低版本。插件发布与主程序发版分别记录。全部子项通过验收后再勾选阶段。

3.5.0 已有 Mermaid 绘图、待办清单和远程托管 Node.js 三项能力，共五个包。SSH 按目标机选择 Windows x64、Linux x64 或 Linux ARM64。macOS 目标机使用已有 Node.js。首轮以 15–20 项实用能力为评估点，复核下载量、体积和新用户操作成本，再决定后续范围。

## 候选清单

P1 优先考虑可独立分发的资源和工具，P2 需要共享服务契约，P3 需要平台或会话隔离。用户按用途查找，技术类型单独描述。跨分类的依赖只安装一次。

| 编号 | 优先级 | 候选插件 | 用途分类 | 迁移边界与专项验收 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 01 | P1 | 离线智能搜索 | 智能增强 | 普通搜索、直接命中和内容识别常驻，按需加载本地语义模型 | 已验证 |
| 02 | P1 | Excel 工作簿工具 | 数据处理 | 工作表、公式缓存和导出，保留 CSV 和文件入口 | 已验证 |
| 03 | P1 | Parquet 查看器 | 数据处理 | 列式解析、分批预览和导出 | 已验证 |
| 04 | P1 | SQLite 离线查看器 | 数据库 | 只读打开文件，区分在线数据库连接 | 已验证 |
| 05 | P1 | SVG 工具 | 图形与设计 | 优化和预览，保留通用图标渲染 | 已验证 |
| 06 | P1 | 图片处理工具箱 | 图形与设计 | 压缩、截图像素比较和站点图标共用编解码 | 已验证 |
| 07 | P1 | 字体工具 | 图形与设计 | 字形预览与解析，保留系统字体显示 | 已验证 |
| 08 | P1 | 地理与坐标 | 数据处理 | 坐标转换与地理文件识别 | 已验证 |
| 09 | P1 | 前端代码格式化 | 开发工具 | 提取 Prettier，保留基础文本和 JSON 操作 | 已验证 |
| 10 | P1 | Java 与 JVM 诊断 | 开发工具 | 线程栈、GC、JAR、Maven 共用诊断入口 | 候选 |
| 11 | P1 | 前端性能分析 | 开发工具 | Source Map、CPU 火焰图、构建体积 | 候选 |
| 12 | P1 | Protobuf | 开发工具 | 描述文件与消息编解码 | 候选 |
| 13 | P1 | Mock 数据生成 | 数据处理 | 前后端共用 Faker，与 24 协调 | 候选 |
| 14 | P1 | Linux 命令手册 | 文档与协作 | 内置资料与用户文档分离，保留自建内容 | 候选 |
| 15 | P1 | 代码项目打包 | 开发工具 | 文件选择、忽略规则、导出，保留通用压缩能力 | 候选 |
| 16 | P2 | 团队知识库 | 文档与协作 | 权限、附件、修订恢复 | 候选 |
| 17 | P2 | 开发文档 | 文档与协作 | 文档目录、版本、检索和 14 的挂载 | 候选 |
| 18 | P2 | 白板 | 文档与协作 | 协作同步、断线和未保存画布 | 候选 |
| 19 | P2 | Git 工作台 | 开发工具 | 仓库操作和凭据边界，保留项目引用 | 候选 |
| 20 | P2 | 数据库与缓存 | 数据库 | 连接、驱动、查询与写入确认 | 候选 |
| 21 | P2 | 容器与 Compose | 运维与部署 | 主机授权、日志和运行状态 | 候选 |
| 22 | P2 | 定时任务 | 运维与部署 | 调度恢复、重复执行保护 | 候选 |
| 23 | P2 | 运维脚本库 | 运维与部署 | 执行权限、取消和审计 | 候选 |
| 24 | P2 | Mock 接口 | 网络与通信 | 端口、规则和 13 的可用性 | 候选 |
| 25 | P2 | HTTP 代理与故障注入 | 网络与通信 | 代理生命周期、证书和规则恢复 | 候选 |
| 26 | P2 | 网络协议调试 | 网络与通信 | 活跃连接、收发记录和 33 的可选依赖 | 候选 |
| 27 | P2 | 多机基线 | 安全与审计 | 跨主机授权、快照比较 | 候选 |
| 28 | P2 | 故障复盘 | 运维与部署 | 事件记录、日志引用和导出 | 候选 |
| 29 | P2 | 发布单 | 运维与部署 | 审批、执行状态和回滚 | 候选 |
| 30 | P2 | 环境密钥 | 安全与审计 | 仅迁移管理界面和业务，底层凭据保护常驻 | 候选 |
| 31 | P3 | VNC | 网络与通信 | 远程桌面会话隔离和断开 | 候选 |
| 32 | P3 | RDP | 网络与通信 | 系统客户端探测与平台降级 | 候选 |
| 33 | P3 | 串口驱动 | 运行时与驱动 | 终端与协议调试共享，核对四平台原生二进制 | 候选 |
| 34 | P3 | FTP 与 FTPS | 网络与通信 | 传输队列、证书与断点恢复 | 候选 |
| 35 | P3 | Telnet | 网络与通信 | 登录与终端生命周期 | 候选 |
| 36 | P3 | 跨网隧道 | 网络与通信 | 端口转发和连接清理 | 候选 |
| 37 | P3 | 高级终端 | 运维与部署 | 保留基础 SSH，隔离扩展会话 | 候选 |
| 38 | P3 | 专业 SQL 分析 | 数据库 | 与 20 协作，保留基础 SQL 工具 | 候选 |

## 保留在主程序

总览、导航、基础文本和数据工具、项目中心、HTTP 调试、服务管理、Nginx、日志中心、监控、基础 SSH 和 SFTP、快传、认证授权、配置、审计底层及插件管理。后续可按开发、数据和运维场景推荐组合，默认由用户选择安装。

## 每项验收

- 独立仓库可单独构建、测试、签名和发布。通用包使用 `名称-版本.devkit-plugin`，平台包使用 `名称-平台-版本.devkit-plugin`，版本从 1.0.0 开始。同版内容不可替换。
- 未安装时保留基础操作与合适的引导。检查桌面和窄屏、首末项键盘操作、真实输入、总览匹配及浏览器授权。安装、启用、停用、更新和卸载在当前会话生效，保留数据与草稿，保护运行中的任务。
- 在线和离线均验证签名、接口、文件与摘要。损坏、冲突、断网或缺依赖时可回退和重试。只允许宿主支持的官方接口。
- 四种桌面目标与独立服务分别检查产物、依赖和平台提示。记录实测体积与测试覆盖，区分本地验证、云端验证和已发行状态。

## 实施记录

- 2026-12-12 · 基线为 [DevKit 3.5.0](https://github.com/suyh1/DevKit/releases/tag/3.5.0)。独立服务 ZIP 为 26,786,294 字节，其中搜索相关资源压缩后约 20.2 MB。该数字只用于确定优先级，实际缩减量以重新打包为准。
- 2026-12-12 · 阶段 1 已验证。[插件仓库的分类与构建变更](https://github.com/suyh1/DevKit-Plugins/commit/d6417fa)已通过[独立发布工作流](https://github.com/suyh1/DevKit-Plugins/actions/runs/48973573374)。签名目录有 4 个非空分类、6 个包。新增接口 2 的搜索提供方可被发现，其他新能力仍需宿主提供相应接口。测试覆盖签名发现、未知接口拒绝、离线导入和缓存丢失后的管理。桌面与窄屏分别检查 1、6、320 条记录的筛选、首末项和键盘操作。
- 2026-12-12 · 阶段 2 已验证。[task-search 1.0.0](https://github.com/suyh1/DevKit-Plugins/tree/main/plugins/task-search) 已发布，20,199,300 字节。主程序最低版本待下次发版确定，要求支持插件接口 2。正式版 3.5.0 继续使用内置搜索。Windows x64 本地试打独立服务 ZIP 约 6.62 MB，比基线小约 75%。四种桌面安装包的体积待正式构建复核。
- 搜索验收使用 `node scripts/evaluate-task-search.mjs --core` 和 `node scripts/evaluate-task-search.mjs`。62 条输入中基础版命中 48 条，启用插件后命中 50 条，两者均正确拒绝 12 条。另运行 `node scripts/smoke-desktop.mjs --search-only` 验证热切换，运行 `node scripts/check-project-server.mjs --with-plugins` 验证实际 ZIP 安装和访客授权。
- 2026-12-12 · 阶段 3 已验证。[插件实现](https://github.com/suyh1/DevKit-Plugins/commit/d98758e)通过[独立构建与发布](https://github.com/suyh1/DevKit-Plugins/actions/runs/48976172498)。02–08 依次对应 excel、parquet、sqlite-viewer、svg-optimizer、image-tools、font-inspector、geography，均为 1.0.0，使用桌面工具接口 3。主程序最低版本待下次发版确定，正式版 3.5.0 继续使用内置功能。
- [官方插件功能指南](https://github.com/suyh1/DevKit-Plugins/blob/main/docs/plugins.zh-CN.md)按分类列出入口、输入和结果。新增或修改插件时同步维护插件仓库的 plugin.json，构建自动生成双语指南和 README，流水线检查并回写。阶段 3 完成时有 6 个分类，11 项插件，13 个包。
- 桌面侧栏新增「官方插件」独立页面。使用 `node scripts/smoke-desktop.mjs` 分别带 `--search-only`、`--tool-plugins-only`、`--geography-only` 和 `--analysis-only` 验证宽窄屏筛选、首末项、真实离线包导入、原任务恢复、启停、卸载、图片与图标导出。使用 `node --test server/official-plugins.check.mjs` 验证在线与离线安装和工具入口绑定。独立服务 ZIP 本地试打约 6.63 MB，已验证解压运行和访客权限。桌面安装包体积待正式构建复核。
- 2026-12-12 · [阶段 3 主程序接入](https://github.com/suyh1/DevKit/commit/b017909)已推送。插件管理补充已完成，详见[离线安装与共享说明](workspace-sharing.md#从离线文件夹安装)和[独立插件指南](https://github.com/suyh1/DevKit-Plugins/blob/main/docs/plugins.zh-CN.md#从文件夹离线安装)。`devkit plugin folder "./plugins"` 设置文件夹，`devkit plugin offline` 查看离线库，`devkit plugin install excel --offline` 仅从该库安装。单包“离线导入”保留。
- 回归使用 `node --test server/official-plugins.check.mjs server/desktop-plugin-cli.check.mjs` 验证两库独立、目录持久化、签名、安装前重新校验、版本选择、禁止降级和停用状态保持。`node scripts/smoke-desktop.mjs --offline-plugins-only` 在 1360 和 390 像素宽度分别验证空文件夹、两个真实插件包、510 个损坏包、分类与搜索、键盘操作、单装与批量、启停卸载、目录断开重试和切换来源。桌面回归的在线目录由签名清单模拟，离线操作不发出目录或包的下载请求。另用真实在线库读取 13 个包并在隔离目录安装 Excel 1.0.0。[双语指南更新](https://github.com/suyh1/DevKit-Plugins/commit/9890343)已通过[独立构建和发布](https://github.com/suyh1/DevKit-Plugins/actions/runs/48979306926)，未更改插件版本。`node scripts/check-project-server.mjs --with-plugins` 检查解压后的独立服务命令与访问权限。

### 阶段 4 · 09 前端代码格式化

- 2026-12-12 · [code-format 1.0.0](https://github.com/suyh1/DevKit-Plugins/commit/93274d9bc76251dc903baa60085a5a72f436f95c) 已通过[独立构建、签名和发布](https://github.com/suyh1/DevKit-Plugins/actions/runs/48980317683)。[通用包](https://github.com/suyh1/DevKit-Plugins/releases/download/official-plugins/code-format-1.0.0.devkit-plugin) 为 500,700 字节，要求主程序支持工具接口 3 及前端代码格式化入口。主程序最低版本待下次发版确定，已发行的 3.5.0 继续使用内置功能。
- 插件仓库运行 `npm test`、`npm run build`、`npm run verify`、`npm run docs:update` 和 `npm run test:docs`。验证 JS / JSX、TS / TSX、CSS、SCSS 和 HTML，覆盖缩进、引号、内嵌脚本与样式、语法错误及 200,000 字符边界。旧包摘要不变。签名目录包含 7 个分类、12 项插件、14 个包。主程序 README 从签名目录统计 8 个工具插件和 12 个工具入口。
- 宿主运行 `npm test`、`npm run build`、`npm run test:release`、`npm run docs:update`、`npm run test:docs` 和 `node scripts/evaluate-task-search.mjs --core`。宿主保留基础文本、JSON、源码编辑、结果查看、复制及导出。总览按源码、文件扩展名或格式化请求选中语言。`node --test server/official-plugins.check.mjs server/desktop-plugin-cli.check.mjs` 检查工具绑定、签名和来源隔离。另用真实在线库及离线文件夹分别安装并校验 1.0.0。
- Windows x64 运行 `node scripts/smoke-desktop.mjs --tool-plugins-only` 和 `node scripts/smoke-desktop.mjs --offline-plugins-only`。验证总览导入、安装后返回、保留源码和设置、复制与导出、窄屏报错重试、启停及卸载。离线库在 1360 和 390 像素下检查空目录、3 个真实包和 509 个损坏包、分类筛选、首末项和批量安装。
- Windows x64 运行 `node scripts/smoke-desktop.mjs --workbench-only --without-sharing-settings`，通过 114 个工具的界面回归，覆盖前端代码格式化、基础文本与 JSON 工作流、桌面保存与取消。
- 本地检查四种目标的桌面打包目录。主程序已移除 Prettier 依赖和原有 6 个解析与排版脚本（构建后共 1,817,317 字节，未压缩）。运行 `node scripts/package-project-server.mjs` 和 `node scripts/check-project-server.mjs --with-plugins`，试打独立服务 ZIP 约 6.64 MB，解压运行后确认主机安装插件不会向共享访客开放格式化脚本。四种桌面安装包体积待正式构建复核。
