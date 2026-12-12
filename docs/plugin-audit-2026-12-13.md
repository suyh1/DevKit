# DevKit 3.6.2 插件化后项目审查与问题清单

审查日期为 2026 年 12 月 13 日。范围包括 DevKit 主程序、独立共享服务、共享网页及官方插件仓库。本次记录 **27 项功能问题和 4 项回归测试缺陷**，另列 2 项尚未造成当前发行包故障的检查缺口。下列复现、影响、建议和固定提交链接保留自原审查。各项标题下的“修复状态”和“验证结果”记录本轮修复，适用于两个仓库同步后的源码。

**原审查的首要风险是定时任务。** 修复前，用户停用插件后，离线升级或重新导入同一包都可能重新开启调度。即使再暂停单个任务，写盘失败时界面也可能显示“已暂停”。两项问题分别出在插件启停状态和任务自身状态，本轮分别修复并联合验收。这两项复现只观察状态和计时器，没有执行计划命令。

## 本轮修复与复验

两仓均从远端 `main` 开始。宿主基线为 [97f35cb](https://github.com/suyh1/DevKit/tree/97f35cb4c452b53d36c1fef874ee731af4c3dae5)，插件基线为 [14b0deb](https://github.com/suyh1/DevKit-Plugins/tree/14b0debbdedcc0a4f31a36e16a06e1570c2dea96)。按 P1 的 9 项、P2 的 17 项、P3 的 1 项复核，另修复 4 项测试缺陷并补齐 2 项检查。33 项均已修复并有回归验证。以下结果在 Linux x64、Node.js 24.22.1、Electron 45.0.0 及隔离配置中取得。套件与定向复测有重叠，分开报告。

| 验证层次 | 本轮结果 |
| --- | --- |
| 宿主 | `npm run build` 和 `npm test -- --maxWorkers=2 --testTimeout=30000` 通过，40 个文件共 696 项。文档回归 8 项、Java 17 编译样例 4 组、Debian 打包测试 11 项、独立服务 ZIP 解压启动和迁移验证通过 |
| 服务与联调 | 启用签名包、真实在线库、跨仓 Electron、JDK、Nginx、TLS 的 Node 联合检查共 339 项，332 项通过，0 项失败。跳过 5 项 Windows 或 macOS 专项及外部数据库、Compose 各 1 项。另以签名包复跑 `test:ops` 45 项及 `test:projects` 40 项，均通过 |
| 插件 | `npm test` 的类型检查、80 项 Node 测试和 90 项 Vitest 通过，`npm run test:docs` 通过。构建 43 个包，`npm run test:host` 与 `npm run verify -- --development` 通过 |
| 跨仓 | 两仓的自动联调均启用 15 个插件。宿主 `xvfb-run -a npm run dev:plugins -- --smoke --changed` 验证 12 个工作区和 2 个工具在 1360、390 像素下的挂载或执行及布局。另一个插件 remote-desktop 仅改类型声明，联调核对 VNC 和 RDP 注册 |
| 真实界面 | `scripts/smoke-desktop.mjs` 使用现有签名包验证兼容性，`scripts/smoke-portal.mjs` 通过本机回环测试共享访问。工作台检查覆盖 114 个工具界面。新插件行为另以源码开发包、组件及服务测试复验，详见各项 |
| 发布边界 | 现有 43 个原版包单独通过严格 `npm run verify`。14 个开发包的摘要发生变化，原版本锁按预期拒绝将其作为正式包发布。未升版、更新发布记录、签名或发布。插件 CI 对普通源码推送执行开发校验，正式发布仍须通过版本和摘要锁定检查 |

旧签名包不会因源码修复自动更新。旧安装缺失签名证明且无法由现有目录核实时，需要重新导入可信包。旧编辑器仅上报“有改动”时，宿主能拦截管理页变更，外部强制替换后无法还原从未交给宿主的内容。请先保存这类编辑。旧环境配置客户端按下标恢复会被拒绝，需更新客户端并重新加载历史。

扩展检查时发现部分 Linux 内核没有提供 `/proc/<pid>/task/<pid>/children`。宿主在该文件不存在时用 `ps` 核实 Nginx 工作进程和父进程，真实 Nginx 启动、重载、恢复与停止测试通过。

本轮使用本机回环和临时文件，跨平台迁移采用目录夹具。未在 Windows、macOS 真机上复跑，未连接实体串口、生产 SSH 目标、外部数据库或真实 Compose 引擎。下文的[原始执行记录](#checks)保留修复前的失败现场和当时环境，不代表本轮结果。

### 复跑本轮重点检查

两个仓库分别使用 Node.js 24 和 `npm ci --ignore-scripts` 安装锁定依赖。宿主执行 `npm rebuild electron`，按[联调指南](plugin-development.md)准备 Electron 和 Xvfb。以下命令从宿主根目录运行。显式列出插件目录可复测已提交的源码。

```sh
(cd ../DevKit-Plugins && npm test && npm run build && npm run verify -- --development && npm run test:host)
npm run build && npm test -- --maxWorkers=2 --testTimeout=30000
DEVKIT_TEST_PLUGINS=1 npm run test:ops
DEVKIT_TEST_PLUGINS=1 npm run test:projects
DEVKIT_TEST_PLUGINS=1 DEVKIT_LIVE_CATALOG=1 node --test server/plugin-download.check.mjs server/official-plugins.check.mjs server/offline-plugins.check.mjs
DEVKIT_TEST_CROSS_REPO=1 DEVKIT_TEST_CROSS_REPO_UI=1 xvfb-run -a npm run test:dev-plugins
xvfb-run -a npm run dev:plugins -- --smoke audit-release containers cron-jobs db-workbench env-vault fleet-radar git incident-blackbox project-archive protobuf protocol-lab remote-desktop runbooks sqlite-viewer traffic-proxy
DEVKIT_PORTAL_LOOPBACK=1 xvfb-run -a node scripts/smoke-portal.mjs --plugins-only
for scope in shared-flows api features offline-plugins tool-plugins workspace-plugins; do
  xvfb-run -a node scripts/smoke-desktop.mjs --"${scope}"-only || exit 1
done
```

## 修复顺序与索引

优先级按最坏的已知影响、触发条件和恢复成本评定。P1 涉及非预期调度、服务不可用、数据错写、错误输出或难以恢复的编辑内容。P2 涉及特定操作路径、目标选择、安装恢复或局部草稿丢失。P3 涉及可逆的默认值问题。测试缺陷单列，不计入功能问题。

| 建议顺序 | 负责模块 | 可直接跳转的问题 | 首轮验收目标 |
| --- | --- | --- | --- |
| P1 | 插件安装、调度、独立服务 | [01 更新后恢复调度](#issue-01) · [02 暂停未落盘](#issue-02) · [03 服务无法启动](#issue-03) | 明确停用后不会自行恢复，单个可选栏目故障不影响其他服务 |
| P1 | 共享页、插件工作区 | [04 断网丢稿](#issue-04) · [05 热更新丢稿](#issue-05) · [09 异常基线中断工作台](#issue-09) | 会话内保留草稿，单个面板出错不关闭其他栏目 |
| P1 | 环境配置、SQLite | [06 恢复错版](#issue-06) · [07 同名变量错写](#issue-07) · [08 数据错列](#issue-08) | 恢复、保存、预览和导出的实际内容与用户选定的内容一致 |
| P2 | 插件管理与交付 | [10 本机安装不可见](#issue-10) · [11 批量中断](#issue-11) · [12 修复无效](#issue-12) · [13 清单换版](#issue-13) · [14 版本改变](#issue-14) · [15 旧包失效](#issue-15) | 无网络也能查找和修复，失败后保留可用版本 |
| P2 | 配置迁移 | [16 备份漏项](#issue-16) · [17 驱动重复](#issue-17) | 一项安装有且只有一条可解释的核对结果 |
| P2 | 门户、总览、编辑器 | [18 慢网空白](#issue-18) · [19 重放输入](#issue-19) · [20 环境配置丢稿](#issue-20) · [21 Git 丢稿](#issue-21) | 慢网可访问，明确取消的内容不重现，未取消的内容能继续编辑 |
| P2 | 数据库、协议、巡检、工具 | [22 失败项被写入](#issue-22) · [23 发送目标变化](#issue-23) · [24 执行其他方案](#issue-24) · [25 告警降级](#issue-25) · [26 兼容性漏报](#issue-26) | 操作只作用于所选对象，异常不会被正常结果覆盖 |
| P3 | 协议调试 | [27 删除后重现](#issue-27) | 明确清空后仍为空 |
| 并行修复 | 自动化回归 | [28 故障注入失效](#issue-28) · [29 过期断言](#issue-29) · [30 过早读取导出文件](#issue-30) · [31 过早读取剪贴板](#issue-31) · [检查缺口](#gaps) | 故障到达目标组件，测试等本次操作完成再断言 |

**仍使用修复前版本时的建议**

- 有启用计划的主机先核对计划和插件两层状态，保留原配置备份。需要保持停调时，暂缓在该主机执行离线覆盖或同版重新导入。写盘异常时不要把界面的“已暂停”当作重启后仍会停调的凭据。
- 在共享页长时间编辑时分段保存。更新、停用插件之前先保存相关窗口的内容。恢复环境配置前协调其他编辑者暂停写入，重新打开历史并核对具体值。敏感内容只在授权位置核对。
- 包含虚拟生成列或后加默认列的 SQLite 表，导出前使用 SQLite 自身的查询核验表头与数据。已有异常基线先备份再处理，避免直接改动正式配置。

## 审查基线与证据

- 主仓库 [DevKit `a3d076d`](https://github.com/suyh1/DevKit/tree/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143)，插件仓库 [DevKit-Plugins `15df007`](https://github.com/suyh1/DevKit-Plugins/tree/15df007bd8a9ce723f79f07a7939e41d57fc37f2)。下文代码链接固定到这两个提交，`plugins/` 开头的路径属于插件仓库，检查缺口中的 `tsconfig.json` 和测试文件也来自该仓库。审查覆盖跨模块操作和代码抽查，未对每行代码做历史归因。部分问题可能早于插件化。
- 预期依据包括 [3.6.2 更新说明](releases/3.6.2.md)、[`docs/workspace-sharing.md:67`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/docs/workspace-sharing.md#L67) · [`docs/workspace-sharing.md:117-119`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/docs/workspace-sharing.md#L117-L119) · [`docs/workspace-sharing.md:149`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/docs/workspace-sharing.md#L149)。重点核对更新保持停用、按权限显示、切换保留草稿和同身份恢复。正常停用后隐藏入口符合设计。第 05 项关注关闭前能否处理未保存内容。
- 逐项标出验证层次。Electron 表示实际渲染并操作界面，服务端表示直接通过管理器或独立服务复现，签名组件表示加载已交付的插件代码。模拟响应、模拟签名源、虚拟端点和纯函数对照只证明所列条件下的行为。第 05、20、21 项分别由热替换、激活重读、视图卸载触发，修复其中一条路径仍需验证另外两条。
- [执行记录与覆盖边界](#checks)列出构建、自动化和实际界面检查。涉及故障的步骤只应在隔离配置和测试数据上操作。文中“验收”是修复后的通过条件。

## P1　优先修复的 9 项功能问题

<a id="issue-01"></a>

### 01　定时任务插件更新或重复导入后自行恢复调度

- **修复状态**　已修复。安装在写入锁内重读本机启停偏好，同版、升级和修复均保留停用。桌面先预览再确认调度，命令行首次安装或无可信偏好时默认停用，需显式启用。
- **验证结果**　`server/offline-plugins.check.mjs`、插件命令测试及 `--offline-plugins-only` 通过。覆盖在线、单包、文件夹、局域网、旧版缺声明、取消、同版重导及恢复配置，未确认时没有新增计划执行记录。

**复现与影响（真实签名清单、模拟旧安装记录、同版实包）**　用 3.6.1 标签的签名清单构造 `cron-jobs` 1.0.2 的停用记录，保留一条已启用、未来才触发的计划。由 3.6.2 实际读取，从离线文件夹更新至 1.1.0，暂停计数由 1 变 0。另测 1.1.0 真包，停用后从“离线导入”再次选择同一包，插件直接启用，暂停计数也由 1 变 0。对照组用 CLI `update` 更新旧包，暂停计数仍为 1。未运行旧版应用，未执行计划命令。

- **原因**　旧包缺少 `contributes`，无法解析成 `installed`。保留停用偏好却依赖 `updating`、修复或已识别的离线升级。同版单文件导入也没有走文件夹和局域网的同版保护。界面单包导入时尚不知道 ID，批量仅对 `available` 弹出调度确认。调度器观察到启用就恢复计时。
- **修改方法**　在锁内分别读取上次明确的启停选择和包兼容性。更新、修复及同版导入保持停用。桌面先解析并校验所选文件，预览计划影响，只有用户明确确认启用才改变状态。提交前复核摘要和当前状态。
- **验收**　对在线、单包、离线文件夹、局域网、命令行分别测首次安装、停用同版、旧版升级、取消和恢复备份。未确认时计数不变，明确启用后只从下次计划开始。

**代码位置**　[`server/official-plugins.mjs:146-153`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/official-plugins.mjs#L146-L153) · [`server/official-plugins.mjs:281-309`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/official-plugins.mjs#L281-L309) · [`server/official-plugins.mjs:320-325`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/official-plugins.mjs#L320-L325) · [`src/OfficialPluginManager.tsx:182-201`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/OfficialPluginManager.tsx#L182-L201) · [`src/OfficialPluginManager.tsx:226-244`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/OfficialPluginManager.tsx#L226-L244) · [`electron/main.cjs:689-695`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/main.cjs#L689-L695) · [`server/cron-manager.mjs:198-226`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/cron-manager.mjs#L198-L226)

<a id="issue-02"></a>

### 02　暂停计划写盘失败，界面仍显示“已暂停”

- **修复状态**　已修复。把候选任务和历史串行写入临时文件，原子替换成功后再发布状态。失败时明确提示临时停调，保留可重试的执行历史。
- **验证结果**　`server/cron-persistence.check.mjs` 的 5 项和插件 `tests/cron-jobs.test.mjs` 通过。注入创建、替换失败，核对提示、重试、重开、下次调度及历史不重复。

**复现与影响（服务端）**　保存一个已启用的远期任务。在隔离配置中模拟状态文件无法替换，执行暂停。响应显示 `enabled=false`，恢复原文件并重建管理器后却为 `true`。另用空目录占住测试用的 `state.json` 文件位置，新建任务时接口仍返回一条记录。移去占位目录后重开，记录数为零。

- **原因**　`persist()` 将吞掉异常后的 Promise 同时作为队列尾和本次请求结果。新增、删除、切换启停先改内存，调用方无法区分提交成功和失败。
- **修改方法**　将本次写入结果和保证后续可继续执行的队列尾分开。串行生成候选状态，成功落盘后再发布。暂停持久化失败时保持临时停调，明确提示尚未保存和重启风险，允许重试。执行历史写入异常也要可见。
- **验收**　分别注入创建、替换文件失败。检查告警、重试后磁盘内容、重开后的启停状态和执行历史。第一次失败不能阻塞后续保存。

**代码位置**　[`server/cron-manager.mjs:190-196`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/cron-manager.mjs#L190-L196) · [`server/cron-manager.mjs:390-410`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/cron-manager.mjs#L390-L410) · [`plugins/cron-jobs/src/CronJobsWorkspace.tsx:73-92`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/cron-jobs/src/CronJobsWorkspace.tsx#L73-L92) · [`plugins/cron-jobs/src/CronJobsWorkspace.tsx:159`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/cron-jobs/src/CronJobsWorkspace.tsx#L159)

<a id="issue-03"></a>

### 03　未安装插件遗留的损坏配置导致独立共享服务无法启动

- **修复状态**　已修复。独立服务按插件启用状态及授权加载可选模块，共用正在进行的初始化。异常限定在对应栏目，保留原配置，允许修复后重试。
- **验证结果**　`server/workspace-sharing.check.mjs` 通过。独立进程在未安装、停用、已启用且配置损坏时均可访问项目中心。修复后并发重试只初始化一次调度器。

**复现与影响（独立服务）**　未安装任何插件，保留项目中心和定时任务两项共享设置。令测试目录的 `cron-jobs/state.json` 为不完整 JSON，启动 `node server/start.mjs` 后进程以 1 退出，项目中心也无法访问。单独关闭定时任务共享后同一目录可以启动。

- **原因**　独立服务按共享设置创建管理器，定时任务先解析磁盘数据，随后才检查插件是否可用。初始化共用一个异常处理分支，单个栏目出错就关闭所有服务。桌面端多数管理器已有独立异常处理。
- **修改方法**　分离核心服务和可选栏目初始化。依赖缺失时等待启用，按需创建管理器。单个栏目初始化失败时保留原文件，报告受影响栏目和路径，提供重新加载。共享权限和启停状态仍由宿主管理。
- **验收**　交叉验证缺失、停用、已启用及损坏配置。项目中心均能访问，修复配置后仅重试该栏目，调度器只创建一次。

**代码位置**　[`server/start.mjs:101-142`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/start.mjs#L101-L142) · [`server/start.mjs:161-165`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/start.mjs#L161-L165) · [`server/cron-manager.mjs:177-205`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/cron-manager.mjs#L177-L205) · [`electron/main.cjs:450-465`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/main.cjs#L450-L465)

<a id="issue-04"></a>

### 04　一次插件轮询失败就关闭共享编辑器并丢失草稿

- **修复状态**　已修复。轮询遇到网络异常或 503 时保留最近一次成功的界面并限制写入。401 锁定会话，同身份、同权限重登才恢复。访客变化、撤权和确实停用时清理相应内容。
- **验证结果**　`src/plugin-session.test.ts` 与 Electron 门户 `--plugins-only` 通过。核对 503 后恢复、真实 401、同身份重登、切换访客、停用以及链接、输入和焦点。

**复现与影响（Electron、回环共享页）**　同时开放项目中心和定时任务。在共享页新建任务并填入 `draft-42`，让下一次 `/api/official-plugins` 返回 503。地址从 `#cron-jobs` 变成 `#projects`，编辑器消失。下一次 200 恢复栏目，草稿没有回来。只开放调度时，模拟 401 还会显示无可访问栏目，未弹出重新登录框。

- **原因**　每轮从空插件表开始。异常后仍提交空表，401 也直接走到提交逻辑。门户据此判定栏目不可用、改写地址并卸载组件。插件请求没有通知已有的会话失效处理器。
- **修改方法**　保留最近一次成功快照。断网或 5xx 时标记失联，暂停需主机确认的操作并保留本会话草稿。已登录时收到 401 应锁定内容、触发重新登录。身份或权限变化时隔离旧草稿，成功快照明确撤销栏目时才移除入口。
- **验收**　模拟 200→503→200、401 后同身份重新登录、换访客、真正停用。分别核对输入、链接、访问范围及焦点，防止旧内容跨账号显示。

**代码位置**　[`src/official-plugins.ts:52-87`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/official-plugins.ts#L52-L87) · [`src/SharedPortal.tsx:371-394`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/SharedPortal.tsx#L371-L394) · [`src/SharedPortal.tsx:400-459`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/SharedPortal.tsx#L400-L459) · [`src/PluginWorkspaces.tsx:55-76`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/PluginWorkspaces.tsx#L55-L76) · [`server/project-host.mjs:174-184`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/project-host.mjs#L174-L184)

<a id="issue-05"></a>

### 05　停用或热更新插件时，部分编辑器没有草稿保护

- **修复状态**　已修复。插件管理变更前检查全部相关栏目，支持保存、保留、放弃或取消。新 SDK 在内存中按身份、工作区、资源和草稿格式隔离内容，热替换后按权限恢复。
- **验证结果**　`tests/workspace-draft.test.mjs`、工作区组件和 `scripts/dev-plugins.check.mjs` 跨仓 Electron 测试通过，覆盖多栏目、取消、保存失败、外部停用后恢复及撤权。旧包只上报改动标志时的恢复边界见上文。

**复现与影响（签名组件、模拟版本切换）**　在故障快照与复盘修改根因，或在团队环境配置中修改配置集名称。两个组件都拦截了模拟的 `beforeunload` 事件，但没有阻止插件替换事件。模拟版本变化重新挂载后，未保存内容恢复成旧值，确认次数为零。

- **原因**　管理器发送 `devkit-plugin-before-remove`，本次检查的插件中只有待办监听该事件。`useBeforeUnload` 只处理离开窗口。工作区按插件摘要重新挂载，宿主只为待办和打包专门保存恢复对象。单文件导入还没有预先识别旧组件。
- **修改方法**　为插件提供统一的未保存状态和恢复接口，以会话、栏目、资源和版本标识草稿。桌面主动变更前用 DevKit 确认框提供保存、放弃、取消。外部更新无法预先确认时保留可恢复的本会话草稿，敏感内容避免明文落盘。
- **验收**　从编辑区、插件管理和命令行分别触发停用、更新、卸载。取消时组件仍在，恢复后可继续编辑。覆盖同一插件多个栏目、外部撤权和换账号。

**代码位置**　[`src/OfficialPluginManager.tsx:179-181`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/OfficialPluginManager.tsx#L179-L181) · [`src/OfficialPluginManager.tsx:230-244`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/OfficialPluginManager.tsx#L230-L244) · [`src/Confirmation.tsx:20-26`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/Confirmation.tsx#L20-L26) · [`src/PluginWorkspaces.tsx:38-76`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/PluginWorkspaces.tsx#L38-L76) · [`plugins/project-todos/src/TodoLists.tsx:52-57`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/project-todos/src/TodoLists.tsx#L52-L57) · [`plugins/incident-blackbox/src/IncidentBlackboxWorkspace.tsx:49-82`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/incident-blackbox/src/IncidentBlackboxWorkspace.tsx#L49-L82)

<a id="issue-06"></a>

### 06　环境配置的历史恢复会选错版本

- **修复状态**　已修复。历史操作携带不可变修订标识和显示时的配置版本，在写队列内再次核对。过期、已淘汰或只有旧下标的请求返回冲突。
- **验证结果**　`server/env-vault.check.mjs` 和 `tests/env-vault.test.mjs` 通过。双写入者、超过 15 条历史、旧请求和审计版本均已核对。开发包界面验证并发写入后拒绝旧选择，刷新后恢复选定值。

**复现与影响（服务端、双人编辑顺序）**　甲依次保存 `PORT=8000`、`8001`，打开历史，第一行是 8000。乙再保存 8002。甲在原列表点击第一行恢复，操作成功，实际恢复为 8001。

- **原因**　界面传的是数组下标。每次保存把新快照插到最前面，服务端执行恢复时再用旧下标读取当前数组。同一行已经代表不同内容。
- **修改方法**　为每个快照分配不可变 ID，恢复时同时校验配置集和当前版本，在同一写队列中完成检查与保存。历史过期或基线变化时提示刷新，禁止用新的同位置记录替代。
- **验收**　两窗口交叉保存并恢复，核对值和审计记录中的版本。超过 15 条造成淘汰时明确返回冲突，旧客户端提交过时下标也不能恢复错版。

**代码位置**　[`plugins/env-vault/src/EnvVaultWorkspace.tsx:133-155`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/env-vault/src/EnvVaultWorkspace.tsx#L133-L155) · [`server/ops-hub.mjs:251-259`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/ops-hub.mjs#L251-L259) · [`server/ops-hub.mjs:290-327`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/ops-hub.mjs#L290-L327)

<a id="issue-07"></a>

### 07　两个同名敏感变量在第二次保存时变成同一个值

- **修复状态**　已修复。保存、导入和导出统一按去除首尾空白的键检查重复，标明冲突行。旧记录的掩码按稳定条目标识还原，避免复用同名密钥。
- **验证结果**　环境配置服务和组件测试通过。覆盖历史重复项、顺序变化、空白、敏感和普通项混用、原样保存与导出拒绝，验证原值不变且报错不泄漏内容。

**复现与影响（服务端）**　在同一配置集中添加两个同名变量，标为敏感并使用测试值 A、B。首次保存后读回为 A、B。按界面收到的掩码数据原样再次保存，再读变成 A、A。JSON 导出也只能留下一个同名字段。

- **原因**　界面允许重复名称，服务端对掩码值使用按名称查找的第一条旧记录。导出时 `Object.fromEntries` 又合并重复键，形成不同的取值规则。
- **修改方法**　前后端都按去除首尾空白后的名称校验唯一性，标明冲突行。对已有重复记录保留原值，按稳定条目标识迁移或要求用户明确处理后再保存、导出。
- **验收**　覆盖同名、仅空白不同、敏感与普通混合、原样保存、排序和导出。失败不改变原记录，不在错误消息或日志中显示敏感值。

**代码位置**　[`plugins/env-vault/src/EnvVaultWorkspace.tsx:252-278`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/env-vault/src/EnvVaultWorkspace.tsx#L252-L278) · [`server/ops-hub.mjs:242-267`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/ops-hub.mjs#L242-L267) · [`server/ops-hub.mjs:281-288`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/ops-hub.mjs#L281-L288)

<a id="issue-08"></a>

### 08　SQLite 查看和导出会把值放进错误的列

- **修复状态**　已修复。改用离线 SQLite 引擎执行查询，预览、筛选、分页和导出沿用查询结果的列顺序与值。限制输入和结果规模。
- **验证结果**　`plugins/sqlite-viewer/tool.test.ts` 对照 SQLite 查询，覆盖虚拟和存储生成列、追加默认列、NULL、无行号表、整数精度、分页和筛选。Electron 用开发包核对预览与实际 CSV 的五列表头及整行数据，均通过。

**复现与影响（签名工具、SQLite 对照）**　执行 `CREATE TABLE t(id INTEGER PRIMARY KEY, price INTEGER, gross INTEGER AS (price * 2) VIRTUAL, name TEXT)`，插入 `price=42, name='widget'`，再执行 `ALTER TABLE t ADD COLUMN flag INTEGER DEFAULT 3`。SQLite 查询为 `1,42,84,widget,3`，插件数据行为 `1,42,widget,,`。用户可能把错误结果保存为 CSV。

- **原因**　解析器用声明顺序映射物理记录，未区分不占记录位置的虚拟列，也将追加列前已有行的缺失字段当作空值。展示和导出共用同一结果。
- **修改方法**　优先使用只读 SQLite 查询结果。保留自有解析器时区分逻辑列、存储列及默认值。对无法可靠计算的表达式明确标为不支持，禁止静默错位导出。
- **验收**　以 SQLite 的 `SELECT *` 作为对照，覆盖虚拟列、存储生成列、追加默认列、真实 NULL、无行号表。核对预览、筛选、分页与导出。

**代码位置**　[`plugins/sqlite-viewer/tool.ts:116-130`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/sqlite-viewer/tool.ts#L116-L130) · [`plugins/sqlite-viewer/tool.ts:322-340`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/sqlite-viewer/tool.ts#L322-L340) · [`src/analysis/FileWorkbench.tsx:617-620`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/analysis/FileWorkbench.tsx#L617-L620)

<a id="issue-09"></a>

### 09　导入结构不匹配的离线基线会中断整个工作台

- **修复状态**　已修复。巡检基线在界面和服务两端校验嵌套结构。损坏历史可跳过或删除，单个工作区渲染异常由独立错误边界处理并可重试。
- **验证结果**　`server/fleet-radar.check.mjs`、基线与工作区组件测试通过。有效基线可对比，错误字段和嵌套类型被拦截。跨仓 Electron 注入单个面板异常，其他栏目可继续使用。

**复现与影响（Electron、签名插件）**　在多机环境基线比对中导入可解析的 JSON，其中 Node 版本以带 `version` 的对象表示。点击开始离线对比，桌面出现“工作台显示中断”。对比数据先写入历史，新打开栏目时还可能再次触发。

- **原因**　插件只解析 JSON，服务端只检查存在 `metrics`，矩阵保留对象并写盘。表格将其作为 React 子节点，渲染抛错。插件加载器只捕获加载阶段异常，桌面仅有应用级错误边界。
- **修改方法**　导入前校验版本和字段类型，给出错误字段和允许格式。失败不写历史，读取存量异常记录时允许跳过并移除。为每个插件面板设置独立错误边界和重试入口，保留其他栏目的状态。
- **验收**　正确基线能对比。缺字段、嵌套对象、错误类型必须在本栏目提示。重新打开含异常历史的栏目时能恢复，其他未保存编辑不受影响。

**代码位置**　[`plugins/fleet-radar/src/FleetRadarWorkspace.tsx:247-255`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/fleet-radar/src/FleetRadarWorkspace.tsx#L247-L255) · [`plugins/fleet-radar/src/FleetRadarWorkspace.tsx:299-314`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/fleet-radar/src/FleetRadarWorkspace.tsx#L299-L314) · [`server/fleet-radar.mjs:240-268`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/fleet-radar.mjs#L240-L268) · [`src/WorkspacePlugin.tsx:36-60`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/WorkspacePlugin.tsx#L36-L60) · [`src/main.tsx:7-21`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/main.tsx#L7-L21)

## P2　特定操作和数据条件下的 17 项功能问题

<a id="issue-10"></a>

### 10　没有在线缓存时，已导入插件在管理页找不到

- **修复状态**　已修复。“本机已安装”独立于在线结果。按本地标记补列已下架、旧契约或损坏记录，无法验证的条目只供核对，不注册代码。桌面与 CLI 分开说明本机版本、启停偏好和在线可核对范围。
- **验证结果**　商店、命令行、配置备份及离线库界面检查通过。覆盖无缓存、单包、断开局域网、下架、忘记来源和损坏标记。仅剩无关目录条目时仍列出本机旧版及未知状态。

**复现与影响（Electron、签名包）**　全新配置下让在线目录暂时不可用，单文件导入 `cron-jobs` 和 `fleet-radar`。快照显示两项已启用，选择“已安装”却显示零张卡片。未设置离线文件夹、没有连接局域网库时，桌面缺少直接停用和卸载入口，CLI 仍可管理。

- **原因**　管理器先按来源筛掉条目，再对该来源做已安装筛选。在线列表依赖缓存清单，其他两页只展示当次扫描结果。导入后的定位逻辑无法找到不属于当前来源的行。
- **修改方法**　增加独立的“本机已安装”视图，从本机安装记录列出启用、停用、损坏及待升级项目。启停与卸载只依赖本机。导入完成后直接定位到该行，三种安装来源继续保留各自范围。
- **验收**　覆盖首次断网、忘记文件夹、局域网断开、远端下架和仅导入一个包。确认状态、版本和可执行操作可见，筛选或重进后仍能找到。

**代码位置**　[`server/official-plugins.mjs:170-185`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/official-plugins.mjs#L170-L185) · [`src/OfficialPluginManager.tsx:27-49`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/OfficialPluginManager.tsx#L27-L49) · [`src/OfficialPluginManager.tsx:283-292`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/OfficialPluginManager.tsx#L283-L292) · [`src/OfflinePluginLibrary.tsx:50-70`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/OfflinePluginLibrary.tsx#L50-L70) · [`src/LanPluginLibrary.tsx:26-36`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/LanPluginLibrary.tsx#L26-L36)

<a id="issue-11"></a>

### 11　离开插件管理页会静默中止剩余批量安装

- **修复状态**　已修复。将批次和逐包结果保留在当前宿主会话中，冻结选中范围并串行执行，返回页面可查看汇总和仅重试失败项。
- **验证结果**　`src/plugin-install-queue.test.ts` 和离线库 Electron 测试通过。覆盖首末项期间离页、改变筛选及局域网中断，成功、失败总数与原选择一致。

**复现与影响（Electron、模拟安装接口）**　在 40 项离线库勾选 3 项，每项模拟耗时 520 毫秒。显示第 1 项安装中时点返回，2 秒后仅发出 1 次安装请求。重进页面已选为 0，没有说明另外两项尚未执行。

- **原因**　页面切换递增 `visit.current`，安装循环发现访问序号变化就退出，完成汇总也跳过。重置筛选状态时连同选中项一起清空。
- **修改方法**　将批次和进度交给独立于页面的队列，重新进入可以查看。若离开需要中止，先用 DevKit 明示剩余数量并确认，保留成功、失败和未开始项，重试仅处理未完成项。
- **验收**　在第一项和最后一项期间点返回、切侧栏、断开局域网。每个选中包都有最终结果，汇总数量等于原选择数，筛选变化不会增加任务。

**代码位置**　[`src/OfficialPluginManager.tsx:55-60`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/OfficialPluginManager.tsx#L55-L60) · [`src/OfficialPluginManager.tsx:85-92`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/OfficialPluginManager.tsx#L85-L92) · [`src/OfficialPluginManager.tsx:185-224`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/OfficialPluginManager.tsx#L185-L224) · [`src/OfficialPluginManager.tsx:265`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/OfficialPluginManager.tsx#L265)

<a id="issue-12"></a>

### 12　入口文件损坏后，重新导入原包仍无法修复

- **修复状态**　已修复。新安装记录逐文件大小和摘要，读取时校验。修复时重新解压到独立目录，校验通过再替换，处理使用中的文件和失败回退。旧安装重新导入后补齐摘要。
- **验证结果**　`server/official-plugins.check.mjs` 和 `--tool-plugins-only` 通过。核对缺失、截断、等长损坏、占用和重试。实际截断 Excel 入口后重装、核对字节并打开工作簿。

**复现与影响（签名包、文件故障模拟）**　在测试目录导入 Excel 1.1.0，将解包后的 `tool.js` 从 932,886 字节截短到 1 字节。`has()` 仍为真，再次导入同一官方包返回成功，文件仍为 1 字节。这里验证的是解包后的文件损坏。

- **原因**　下载包校验通过后，`checkFiles()` 对入口只检查常规文件和非空，随后核对清单。已有目录因此被视为完好，`activate()` 跳过重新解包。
- **修改方法**　安装时记录已验证文件的长度和摘要。文件变化时复核，必要时撤销注册并提示修复。显式重装应在暂存目录完整校验后替换，替换失败保留可回退版本及停用偏好。
- **验收**　覆盖非空截断、同长度内容损坏、缺文件、占用中重装和修复重试。核对重装后摘要，并实际打开工作簿样例。

**代码位置**　[`server/official-plugins.mjs:26-55`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/official-plugins.mjs#L26-L55) · [`server/official-plugins.mjs:276-306`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/official-plugins.mjs#L276-L306) · [`server/official-plugins.mjs:320-325`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/official-plugins.mjs#L320-L325)

<a id="issue-13"></a>

### 13　内置清单换版后，原本兼容的离线安装失去验证依据

- **修复状态**　已修复。在线、单包、文件夹和局域网安装均保存原始签名目录，用它核实安装来源，再检查当前宿主契约。
- **验证结果**　商店和离线库服务测试通过。更换内置目录并清除缓存后，兼容旧包保持原选择，缺声明或签名不符的包不能加载。

**复现与影响（两份真实签名清单）**　用主仓库提交 `d3619d5` 对应的内置清单单包导入 `documents` 1.1.0。保持同一安装目录，换用当前收录 1.1.1 的清单，旧版被标为不兼容，团队知识库和开发文档均消失。这是两份目录切换实验，未把中间提交当作正式发行版。

- **原因**　命中内置清单时没有把该签名清单保存为安装证明。新版内置摘要不同，旧标记又缺少 `proof`，即使实现仍符合当前接口也无法验证。离线目录索引优先取内置记录，同样可能缺失证明。
- **修改方法**　为所有来源保存可验证的签名清单，可按摘要去重。重启时同时核实历史签名、包摘要和当前宿主契约。无法证明兼容时保留数据并给出修复入口。
- **验收**　用旧内置目录分别做单包导入和文件夹安装，清除在线缓存，换新版目录。兼容包保留原状态，缺入口声明或签名不通过的包仍不得加载。

**代码位置**　[`server/official-plugins.mjs:146-168`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/official-plugins.mjs#L146-L168) · [`server/official-plugins.mjs:306-309`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/official-plugins.mjs#L306-L309) · [`server/official-plugins.mjs:320-325`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/official-plugins.mjs#L320-L325) · [`server/offline-plugins.mjs:129-142`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/offline-plugins.mjs#L129-L142)

<a id="issue-14"></a>

### 14　在线安装的实际版本可能不同于点击时的版本

- **修复状态**　已修复。点击时固定标识、版本和摘要，刷新后及替换前在锁内重核目录与本机状态。目标变化要求重新选择，结果按实际安装版本显示。
- **验证结果**　签名目录夹具覆盖换版、下架及另一窗口改变本机安装，旧选择均不能覆盖当前安装。CLI 回归确认在线库缺项不会被报成已是最新或未安装。

**复现与影响（模拟在线目录、测试签名）**　列表显示 1.1.1，用户选定后让目录更新为 1.1.2。按桌面实际调用顺序刷新并安装，最终装入 1.1.2。新包能通过签名，用户没有机会核对版本变化。

- **原因**　在线操作只传插件 ID。主进程重新检查后直接选取最新条目，校验的是刷新后的版本是否仍在线。离线和局域网已经传递期望摘要。
- **修改方法**　在线安装与更新也传入选定版本和摘要。刷新或取得安装锁后发现不同，展示新版本并返回选择界面。成功反馈应包含实际安装版本。
- **验收**　模拟目录刚好更新、条目下架、本机被另一窗口更新。只允许提交用户选定且仍有效的版本，失败后原安装保持可用。

**代码位置**　[`src/OfficialPluginManager.tsx:198-201`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/OfficialPluginManager.tsx#L198-L201) · [`src/OfficialPluginManager.tsx:242-258`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/OfficialPluginManager.tsx#L242-L258) · [`electron/main.cjs:688-692`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/main.cjs#L688-L692) · [`server/official-plugins.mjs:340-353`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/official-plugins.mjs#L340-L353)

<a id="issue-15"></a>

### 15　下载全部插件中途失败，旧离线包可能也不能再用

- **修复状态**　已修复。替换顶层清单前先保存原版完整签名目录。离线扫描按包摘要匹配历史证明，重试复用已核验文件。
- **验证结果**　`server/plugin-download.check.mjs` 通过。注入中途失败，用新配置离线复扫并安装旧包，再重试。启用 `DEVKIT_LIVE_CATALOG=1` 完成真实整库下载与复扫。

**复现与影响（模拟下载、测试签名）**　接收端内置 1.1.0，离线库含 1.1.1 及对应清单，首次扫描正常。在原位置下载 1.1.2，模拟包下载失败。旧包还在，同机另一个没有旧缓存的隔离接收端重新扫描却报校验失败。

- **原因**　下载器先覆盖根目录清单，再并发下载包。单项失败只记录错误，未保留上一份清单。旧包的摘要在新清单和接收端内置目录中均不存在。
- **修改方法**　先保留上一份签名清单并在独立目录暂存新版。整批成功再切换，或确保部分成功时每个保留包仍有匹配的原始签名清单。不要自行拼接签名内容。
- **验收**　断网、单包失败和中途退出后，用全新离线配置扫描并实际安装旧包。重试应复用已验证文件，成功后能选中最新可用版。

**代码位置**　[`server/plugin-download.mjs:42-75`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/plugin-download.mjs#L42-L75) · [`server/offline-plugins.mjs:129-178`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/offline-plugins.mjs#L129-L178)

<a id="issue-16"></a>

### 16　升级后立即备份会漏掉待更新插件

- **修复状态**　已修复。备份记录已安装但不兼容的条目，保留签名能证明的旧版本及可读的启停偏好，无法确认的字段置为未知并附警告。恢复清单仅供核对。
- **验证结果**　`server/config-restore.check.mjs` 和 `server/config-plugin-cli.check.mjs` 通过。对照旧契约、缺入口、下架、无法解析标记、真正空白及签名包迁移，预览、恢复和再次备份均不激活代码。

**复现与影响（旧版签名清单、模拟安装标记、备份预览）**　使用 3.6.1 标签内的签名清单构造已停用的定时任务插件 1.0.2 安装记录。由 3.6.2 读取，未升级插件就首次导出。预览中插件清单为空，计划配置仍在，迁移人看不到原有插件或停用意图。

- **原因**　旧契约解析失败后，只对可运行包填 `installedVersion`。备份逻辑排除所有缺版本或状态不属于启用、停用的记录。恢复页于是显示未记录安装项。
- **修改方法**　备份清单分别记录已知安装事实、兼容状态和最后启停意图。从可验证的历史签名取版本，无法确定时显式提示清单不完整。恢复仍只核对差异，不根据备份激活插件。
- **验收**　覆盖旧版、文件丢失、标记无法解析和纯空白配置。前几种必须列出待核对项或警告，真正没有插件时才显示空清单。

**代码位置**　[`server/official-plugins.mjs:156-182`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/official-plugins.mjs#L156-L182) · [`server/config-archive.mjs:88-97`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/config-archive.mjs#L88-L97) · [`src/ConfigPluginReview.tsx:29-40`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/ConfigPluginReview.tsx#L29-L40)

<a id="issue-17"></a>

### 17　跨平台二次备份会给同一串口驱动两种结论

- **修复状态**　已修复。备份和核对按一个串口驱动合并跨平台记录，优先本机驱动并保留来源。异平台旧标记不覆盖本机选择，SSH 目标仍按独立标识区分。
- **验证结果**　配置迁移与 `server/plugin-recovery.check.mjs` 通过。用四个平台的目录夹具循环迁移回 Windows，调换旧清单重复记录顺序，每次只产生一个串口结论并保留三个 SSH 目标。

**复现与影响（模拟源平台、Windows 恢复）**　将含已启用 Linux ARM64 串口驱动 1.1.0 的备份恢复到已停用 Windows x64 同版驱动的环境，随后再次导出并预览。同一本机驱动出现“启停不同”和“一致”两条记录。

- **原因**　导出按原包 ID 合并上次恢复记录和本机安装。核对阶段却按本机平台把多个串口包映射到一个目标，两个阶段使用了不同的身份规则。
- **修改方法**　串口驱动按同一个逻辑能力合并，当前已安装状态优先，另外保留来源平台供追溯。SSH 运行时按远程目标区分，不能一起折叠。
- **验收**　在 Windows x64、Linux amd64、Linux ARM64、macOS Apple Silicon 的目录夹具间循环迁移，每次对同一本机驱动只生成一项结论。三个 SSH 目标包仍可同时列出。

**代码位置**　[`server/config-archive.mjs:88-97`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/config-archive.mjs#L88-L97) · [`shared/plugin-recovery.mjs:3-24`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/shared/plugin-recovery.mjs#L3-L24) · [`src/ConfigPluginReview.tsx:33-50`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/ConfigPluginReview.tsx#L33-L50)

<a id="issue-18"></a>

### 18　慢网下持续收到成功响应，插件栏目仍显示为零

- **修复状态**　已修复。同一会话只保留一个在途轮询，合并等待中的刷新，15 秒超时后可重试。切换会话时取消旧请求，首次加载有等待提示。
- **验证结果**　`src/plugin-session.test.ts` 在可控时钟下验证 3.5 秒、10 秒、超时、迟到响应及访客变化。门户 Electron 用延迟 3.5 秒的深链接打开真实栏目，均通过。

**复现与影响（Electron、延迟响应）**　共享页只开放定时任务，将每次插件状态请求的响应延迟固定为 3.5 秒。一次约 13 秒的测试中共观察到 6 次请求、5 次成功返回，仍显示“当前访客无可访问栏目”。快速响应时能正常打开。

- **原因**　每 3 秒启动新请求并增加 `sequence`，旧请求完成时发现序号过期而直接丢弃。延迟持续超过间隔时，每一个成功结果都可能被下一轮作废。
- **修改方法**　同一会话只保留一个在途请求，完成后再调度下一次，合并手动刷新。登录身份变化使用独立的会话序号，确保前一访客的响应无法提交。首屏提供加载和超时重试。
- **验收**　固定延迟 3.5 秒、10 秒及乱序返回时，首个有效结果都能显示。等待中退出、重登或切换访客时验证旧记录无法回流。

**代码位置**　[`src/official-plugins.ts:51-84`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/official-plugins.ts#L51-L84) · [`src/SharedPortal.tsx:287-292`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/SharedPortal.tsx#L287-L292) · [`src/SharedPortal.tsx:424-434`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/SharedPortal.tsx#L424-L434)

<a id="issue-19"></a>

### 19　总览已取消的输入在插件重新启用后再次弹出

- **修复状态**　已修复。每次总览操作生成独立输入，栏目处理后由宿主标为已消费。取消、停启或重挂载不会再次传入，相同内容再次点击可重新打开。
- **验证结果**　总览输入、插件会话及跨仓联调通过。覆盖定时表达式、环境文件、协议地址、取消及重新激活。总览核心匹配评估无错误目标、漏报或误报。

**复现与影响（Electron、桌面）**　总览粘贴 `0 9 * * *`，选择定时任务调度中心，取消新建。停用再启用插件，从侧栏正常进入，表单再次弹出并带有上一次的表达式。

- **原因**　宿主把总览输入留在 `workspaceSeed`。通用面板没有收到消费回调，只有组件内的 `useRef` 记录已处理输入。插件重新挂载后这个记录丢失。
- **修改方法**　每次显式带入都分配一次性标识。目标完成接收或用户取消后，按标识清理对应输入。不要因同一段文字曾使用过就拦截下一次主动提交。
- **验收**　覆盖确认、取消、启停和版本切换。仅再次从总览点击时才能重开。对 `.env` 及协议地址执行同样回归，确认旧文本不会重新出现。

**代码位置**　[`src/App.tsx:210-224`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/App.tsx#L210-L224) · [`src/App.tsx:491-492`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/App.tsx#L491-L492) · [`src/PluginWorkspaces.tsx:67-76`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/PluginWorkspaces.tsx#L67-L76) · [`src/useInputSeed.ts:5-10`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/useInputSeed.ts#L5-L10) · [`plugins/cron-jobs/src/CronJobsWorkspace.tsx:46`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/cron-jobs/src/CronJobsWorkspace.tsx#L46)

<a id="issue-20"></a>

### 20　切换栏目后，未保存的环境配置被旧数据覆盖

- **修复状态**　已修复。将环境配置的已保存版本和编辑草稿分开，按资源保留新建及已有草稿。刷新时告知外部变更，明确重新加载才覆盖编辑，撤权时清理。
- **验证结果**　`tests/env-vault.test.mjs` 与开发包界面检查通过。分别验证新建、已有、切换、手动刷新、其他窗口保存、显式重载与权限变化。

**复现与影响（签名组件、模拟读取）**　编辑已有配置集，把名称从 `original` 改成 `unsaved`。切到其他栏目再返回，读取完成后名称回到 `original`，过程中没有放弃草稿的确认。无需停用或更新插件。

- **原因**　每次激活都会重读配置，刷新返回新的 `current` 对象，副作用无条件用它重置草稿。手动刷新会检查 `allowSwitch`，自动刷新没有走这条保护路径。
- **修改方法**　分开维护已保存基线和本地草稿。后台刷新只自动更新未修改的数据。发现远端变更时提示比较、保留或重新载入，保留用户的选择位置。
- **验收**　已有配置和新建配置各测一次。离开返回、手动刷新、其他访客并发保存和权限收回时，分别核对草稿与可访问范围。

**代码位置**　[`plugins/env-vault/src/EnvVaultWorkspace.tsx:38-50`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/env-vault/src/EnvVaultWorkspace.tsx#L38-L50) · [`plugins/env-vault/src/EnvVaultWorkspace.tsx:69-82`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/env-vault/src/EnvVaultWorkspace.tsx#L69-L82) · [`plugins/env-vault/src/EnvVaultWorkspace.tsx:183`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/env-vault/src/EnvVaultWorkspace.tsx#L183)

<a id="issue-21"></a>

### 21　Git 提交说明在查看文件并切换栏目后丢失

- **修复状态**　已修复。Git 说明按仓库、分支、普通或修改上次提交模式隔离，并校验修改目标。提交成功或明确丢弃后释放，失败可继续编辑。
- **验证结果**　`tests/git-drafts.test.mjs`、`--git-only` 和开发包临时 Git 仓库检查通过。覆盖换仓、分支、查看文件、两种提交模式、失败及停用恢复，保留说明前后暂存树一致。

**复现与影响（Electron、桌面与共享页）**　暂存一个文件，打开提交，填写 `review-draft`。点击“已暂存 1 个文件 · 查看文件”后直接重开，说明还在。再点查看文件，切到项目中心后回到原仓库、原分支，打开提交，说明变为空。桌面用临时 Git 仓库验证，共享页用模拟仓库验证。

- **原因**　普通提交说明按分支存在 `RepositoryView` 内部。上层 `GitWorkspace` 在 `active=false` 时返回空，导致整个仓库视图被卸载。宿主保留外层工作区也保不住这里的状态。
- **修改方法**　将草稿上移到不会因切换栏目而卸载的会话层，按仓库、分支和提交模式区分。提交成功、用户明确丢弃或会话切换时清理，切换仓库后不能套用其他仓库的草稿。
- **验收**　比较直接重开、切换栏目、切换分支、切换仓库和提交失败。普通提交和修改上次提交分别验证，暂存区不应因保留说明发生变化。

**代码位置**　[`src/WorkspacePane.tsx:4-10`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/WorkspacePane.tsx#L4-L10) · [`plugins/git/src/GitWorkspace.tsx:317-326`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/git/src/GitWorkspace.tsx#L317-L326) · [`plugins/git/src/GitWorkspace.tsx:623-655`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/git/src/GitWorkspace.tsx#L623-L655) · [`plugins/git/src/GitWorkspace.tsx:852-855`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/git/src/GitWorkspace.tsx#L852-L855) · [`plugins/git/src/GitWorkspace.tsx:977-992`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/git/src/GitWorkspace.tsx#L977-L992)

<a id="issue-22"></a>

### 22　数据库查询保存失败后，下一次成功保存会把失败项也写入

- **修复状态**　已修复。数据库连接和查询、容器项目、协议端点和模板、巡检方案在队列中构造候选副本，文件替换成功后才发布。
- **验证结果**　`server/workspace-persistence.check.mjs` 的 6 项及巡检服务测试通过。注入创建和替换失败，检查新增、改名、删除后即时读取、下次无关保存及重开，含回环 TCP 和自动回复。

**复现与影响（服务端）**　模拟工作台数据目录临时不可写或不可用。保存名为 `first` 的查询返回 `ENOENT`，立即读取却已有一项。恢复目录后只保存 `second`，重开后两项都存在。用户依据失败提示重试时可能产生重复记录。

- **原因**　查询和连接的写操作直接修改共享内存对象，然后等待原子写文件。写入失败不会回滚内存。下一次成功保存会把未提交的变更一并序列化。
- **修改方法**　以最后成功状态为基线串行构造候选副本，持久化成功后再替换可见状态。对删除和覆盖同样处理。检查容器、协议端点、基线方案中相同的先改内存再保存写法，分别补测。
- **验收**　对新增、改名、删除注入写入和替换失败，分别核对即时读取、下一次无关保存及重开结果。失败操作不得改变可见数据。

**代码位置**　[`server/db-workbench.mjs:233-235`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/db-workbench.mjs#L233-L235) · [`server/db-workbench.mjs:294-321`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/db-workbench.mjs#L294-L321) · [`server/containers-manager.mjs:180-195`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/containers-manager.mjs#L180-L195) · [`server/protocol-lab.mjs:478-495`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/protocol-lab.mjs#L478-L495)

<a id="issue-23"></a>

### 23　停用串口驱动后，发送框保留旧内容却换了目标

- **修复状态**　已修复。发送内容按端点和模式隔离，目标消失时清空选择并禁用发送。主动删除需核对草稿，断线、切换和重新接入驱动都不自动改投。
- **验证结果**　`tests/protocol-lab.test.mjs` 挂载真实组件并记录模拟传输。串口 HEX 与 Socket 文本切换、断线重连、驱动停启、删除、撤权均通过，写入标识和内容一致。

**复现与影响（签名组件、模拟端点）**　选中未连接的串口 A，输入 `draft for A`，另有已连接的 WebSocket B。停用串口驱动后返回，当前端点变成 B，原文还在，发送按钮从禁用变为可点。恢复驱动后又跳回 A。没有自动发送，测试也没有实际发送数据。

- **原因**　端点过滤后选中项缺失时回退到 `visible[0]`。`payloadText`、`sendMode` 属于整个组件，发送请求却使用新的 `current.id`。接收帧已经按端点区分，发送草稿没有。
- **修改方法**　发送内容和编码模式按端点 ID 保存。原目标不可用时冻结对应草稿，明确显示目标变化，等待用户选择有效端点后再允许发送。
- **验收**　手动切换、停用再启用驱动、删除端点、断线重连。确认每次可提交的端点、预览与草稿归属一致，未选择目标时按钮不可用。

**代码位置**　[`plugins/protocol-lab/src/ProtocolLabWorkspace.tsx:41-49`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/protocol-lab/src/ProtocolLabWorkspace.tsx#L41-L49) · [`plugins/protocol-lab/src/ProtocolLabWorkspace.tsx:76-79`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/protocol-lab/src/ProtocolLabWorkspace.tsx#L76-L79) · [`plugins/protocol-lab/src/ProtocolLabWorkspace.tsx:168-174`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/protocol-lab/src/ProtocolLabWorkspace.tsx#L168-L174) · [`plugins/protocol-lab/src/ProtocolLabWorkspace.tsx:275-286`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/protocol-lab/src/ProtocolLabWorkspace.tsx#L275-L286)

<a id="issue-24"></a>

### 24　巡检方案已被删除时，仍会执行另一套方案

- **修复状态**　已修复。巡检和报告按明确标识及方案版本执行，服务端重核。失效时提示重新选择，不回退到列表第一项。
- **验证结果**　巡检服务和 `tests/fleet-radar.test.mjs` 通过。并发删除、同名替换和第 21 次写入淘汰旧报告后，原操作均被拒绝，没有误采集或下载其他报告。

**复现与影响（服务端、虚拟目标）**　创建 A、B 两个方案，甲停留在 A 的详情，乙移除 A。甲仍按 A 的 ID 发起对比，响应中的 `profileName` 和 `profileId` 都属于 B。验证使用不存在的测试目标，未连接实际主机。

- **原因**　查找指定 ID 失败后使用 `state.profiles[0]`。导出本机基线和导出报告也存在类似回退。方案或报告在另一窗口被删除、历史淘汰后，过期选择会指向其他数据。
- **修改方法**　区分未传标识和显式标识失效。提供了 ID 就必须精确匹配，失效时停止操作并提示刷新重选。提交前核对方案版本，导出文件名和内容关联同一记录。
- **验收**　两窗口删除选中方案、替换同名方案、淘汰第 21 条历史后发起原操作。应明确失败，不采集其他方案、不下载错误报告。

**代码位置**　[`server/fleet-radar.mjs:213-219`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/fleet-radar.mjs#L213-L219) · [`server/fleet-radar.mjs:271-281`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/fleet-radar.mjs#L271-L281) · [`plugins/fleet-radar/src/FleetRadarWorkspace.tsx:94-130`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/fleet-radar/src/FleetRadarWorkspace.tsx#L94-L130)

<a id="issue-25"></a>

### 25　相同巡检数据只因排列顺序不同就改变告警级别

- **修复状态**　已修复。按最高严重度聚合各主机差异，保留主机与原因，界面、CSV 和 Markdown 使用同一判定。
- **验证结果**　`server/fleet-radar.check.mjs` 以固定基准遍历其余主机顺序，验证 85% 边界、不可达、缺失和文件句柄过低。分类和导出结果均符合预期。

**复现与影响（纯函数对照）**　固定第一台为基准，根分区使用率依次为 30%、91%、40% 时，`buildDriftMatrix` 返回 `drift`。交换后两台得到 30%、40%、91%，结果变成 `warn`。超过 85% 的主机始终存在。

- **原因**　每个维度只使用一个可覆盖的状态。后续机器只要和基准不同就能把已有告警写成普通差异。环境指纹及文件散列的缺失与差异也使用逐项覆盖。
- **修改方法**　逐台计算状态，再按明确的严重度合并，保留触发原因和主机。无法测量或不可达要与一致区分。导出的报告和页面使用同一聚合结果。
- **验收**　固定基准后对其余主机全排列，断言告警、缺失、差异分类不随顺序变化。覆盖 85% 边界、不可达及低文件句柄上限。

**代码位置**　[`server/fleet-radar.mjs:51-99`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/fleet-radar.mjs#L51-L99) · [`plugins/fleet-radar/src/FleetRadarWorkspace.tsx:21-26`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/fleet-radar/src/FleetRadarWorkspace.tsx#L21-L26)

<a id="issue-26"></a>

### 26　Protobuf 兼容性报告漏掉映射键类型和必填规则变化

- **修复状态**　已修复。比较完整映射键值、普通字段、重复规则和必填性，按消息全名和字段号输出差异。
- **验证结果**　`plugins/protobuf/tool.test.ts` 的 7 项及开发包工具示例通过。覆盖改键、改值、映射与普通字段互换、可选与必填双向变化、相同定义及实际编解码。

**复现与影响（签名工具、编解码对照）**　将 `proto3` 消息 `T` 中的 `map<string,string> data = 1;` 改为 `map<int32,string> data = 1;`，报告只剩表头。用旧结构编码包含字符串键 `id` 的样例，新结构解码失败。另测 `proto2` 的同号字段由 `optional string` 改成 `required string`，同样无差异行。

- **原因**　按字段号找到新字段后只比较名称、值类型和 `repeated`。映射的 `keyType` 与 `required` 语义均未参与判断。显示字段定义时也没有完整呈现映射结构。
- **修改方法**　对字段生成完整结构描述，比较 map 标识、键和值类型、字段规则及必填状态，分别显示变化和兼容影响。保留无变化样例作为对照。
- **验收**　使用上述两对定义，报告必须定位消息和字段号。增加 map 与普通字段互换、仅改值类型和完全相同定义，双向编解码核对结论。

**代码位置**　[`plugins/protobuf/tool.ts:25-47`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/protobuf/tool.ts#L25-L47)

## P3　默认值恢复问题

<a id="issue-27"></a>

### 27　删除最后一个帧模板后，重开又出现默认模板

- **修复状态**　已修复。仅在未保存模板字段时初始化默认模板，空数组按已删除处理，非法字段报错。删除时同步解除端点关联。
- **验证结果**　`server/config-restore.check.mjs` 验证全新目录、删除至零、重开、ZIP 导出恢复、缺字段和错误类型。空列表保持为空，旧关联未恢复。

**复现与影响（服务端）**　在网络与串口协议调试的“管理帧模板”中删除最后一条。删除响应为 `specs=[]`，磁盘也保存了空列表。重新创建管理器后，默认 Modbus 模板再次出现。

- **原因**　初始化先放入默认模板，读取时又要求 `parsed.specs.length` 为真。用户明确保存的空数组与首次使用没有配置被混为一类。
- **修改方法**　只在没有配置或字段缺失时提供默认值。合法空数组按原值恢复。若产品要求始终提供内置模板，需要同时调整删除入口和服务端约束。
- **验收**　删除到零项、重开、导出再恢复配置后仍为空。首次打开全新数据目录仍能看到默认模板，已取消关联的端点不被重新关联。

**代码位置**　[`server/protocol-lab.mjs:81-103`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/protocol-lab.mjs#L81-L103) · [`server/protocol-lab.mjs:510-515`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/protocol-lab.mjs#L510-L515) · [`plugins/protocol-lab/src/ProtocolLabWorkspace.tsx:216-223`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/protocol-lab/src/ProtocolLabWorkspace.tsx#L216-L223)

## 回归测试缺陷

<a id="issue-28"></a>

### 28　桌面故障恢复测试监听了错误的通信通道

- **修复状态**　已修复。按目标窗口、真实 IPC 通道和栏目注入故障，记录命中的实际读取，结束时撤销拦截。无关请求保留原处理逻辑。
- **验证结果**　`--shared-flows-only` 全程和 `DEVKIT_DESKTOP_RECOVERY_ONLY=1` 定向检查通过。1340、390 像素各 28 个栏目均命中并恢复，后续已有记录用例完整执行。

**复现与影响（Electron、测试代码）**　执行 `node scripts/smoke-desktop.mjs --shared-flows-only`。共享网页的只读和编辑访客均走完 28 个栏目，桌面阶段在 `traffic-proxy` 等待“本机数据读取中断”超时，记录为 `failed:[]`，页面仍显示正常代理列表。后续栏目和记录验证被中断。在临时测试副本补齐四个模块映射后，桌面在两个宽度下都走完了 28 个栏目的故障注入与恢复。

- **原因**　测试用硬编码数组选择拦截通道，漏掉 `traffic-proxy`、`incident-blackbox`、`protocol-lab`、`fleet-radar`。实际调用统一经过 `devkit:ops`，测试却监听 `devkit:<栏目名>`，模拟故障没有到达组件。
- **修改方法**　复用宿主操作通道映射，或按插件声明生成覆盖表。拦截 `devkit:ops` 时按模块筛选，其他模块走正常处理。对每项单独校验故障确实注入，再检查界面重试。
- **验收**　在 1340 和 390 像素分别验证 28 个栏目。每项至少捕获一次实际读取，解除拦截后可恢复，后续记录用例也能执行。

**代码位置**　[`electron/shared-desktop-recovery.cjs:5-36`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/shared-desktop-recovery.cjs#L5-L36) · [`electron/shared-flows-smoke.cjs:179-180`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/shared-flows-smoke.cjs#L179-L180) · [`src/ops-api.ts:3-28`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/ops-api.ts#L3-L28) · [`electron/preload.cjs:77-79`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/preload.cjs#L77-L79) · [`electron/main.cjs:935-979`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/main.cjs#L935-L979)

<a id="issue-29"></a>

### 29　已有记录回归沿用过期的保存提示、标签页和按钮

- **修复状态**　已修复。按保存结果核对 Compose 磁盘内容、备份和恢复。调度核对新增历史，脚本核对退出码和输出，发布单核对对话框内失败、保稿和重试。权限预期独立于传入的账户配置。
- **验证结果**　`DEVKIT_RECORDS_ONLY=1` 下，桌面、读者、编辑者、受限操作者在 1340、390 像素分别走完 7 个栏目，得到 56 条唯一结果。授权操作和禁用断言均通过。另在隔离副本给读者多授、给受限操作者少授脚本执行权限，两次均触发预期的断言失败。

**复现与影响（Electron、分阶段对照）**　设置 `DEVKIT_RECORDS_ONLY=1` 后运行 `node scripts/smoke-desktop.mjs --shared-flows-only`。在桌面打开预置的 Compose 项目，模拟一次读取失败并重试，原样保存后界面显示“已保存”，测试却一直等待“已备份”。在临时副本逐项调整后，又依次卡在查找任务历史、执行脚本按钮、退出码和发布单保存失败提示。原脚本在第一处就停止，后续角色、宽度和栏目均未走完。在临时副本同步这些断言和操作后，四类身份、两种宽度下共取得 56 条不同的通过记录。

- **原因**　用例原样保存 `services: {}`，服务端只在已有内容发生变化时备份。立即执行定时任务后界面仍在“调度任务”，测试却直接查找“执行历史”内的行。脚本按钮现为“在主机执行”，测试仍找“在共享主机执行”，只读分支也可能因此误判。`exit 0` 在结果徽标中，状态区使用“退出码 0”。发布单编辑框的失败消息通过 `feedback` 渲染为 `role=status`，测试只查找 `role=alert`。
- **修改方法**　分开测试原样保存和变更后备份，读取实际文件并执行一次恢复。任务启动后主动切换到“执行历史”，核对本次记录。脚本执行用当前按钮名或稳定的语义选择器，分别核对授权、状态和结果。正向和反向断言共用同一定位方法。发布单要检查编辑框内的实际错误、保留的输入和重试保存结果。
- **验收**　桌面、只读、编辑、受限操作四类身份在 1340 和 390 像素下分别走完 7 个栏目，应有 56 条独立结果。故意去掉或放开一个权限时，相应正向或反向断言必须能失败。

**代码位置**　[`electron/shared-flows-smoke.cjs:70-76`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/shared-flows-smoke.cjs#L70-L76) · [`electron/shared-records-smoke.cjs:23-31`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/shared-records-smoke.cjs#L23-L31) · [`electron/shared-records-smoke.cjs:85-114`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/shared-records-smoke.cjs#L85-L114) · [`plugins/containers/src/ContainersWorkspace.tsx:73-83`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/containers/src/ContainersWorkspace.tsx#L73-L83) · [`server/containers-manager.mjs:211-235`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/containers-manager.mjs#L211-L235) · [`plugins/cron-jobs/src/CronJobsWorkspace.tsx:94-101`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/cron-jobs/src/CronJobsWorkspace.tsx#L94-L101) · [`plugins/cron-jobs/src/CronJobsWorkspace.tsx:180-201`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/cron-jobs/src/CronJobsWorkspace.tsx#L180-L201) · [`plugins/runbooks/src/RunbooksWorkspace.tsx:90-92`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/runbooks/src/RunbooksWorkspace.tsx#L90-L92) · [`plugins/runbooks/src/RunbooksWorkspace.tsx:189-199`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/runbooks/src/RunbooksWorkspace.tsx#L189-L199) · [`electron/shared-records-smoke.cjs:115-138`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/shared-records-smoke.cjs#L115-L138) · [`plugins/audit-release/src/AuditReleaseWorkspace.tsx:237-241`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/plugins/audit-release/src/AuditReleaseWorkspace.tsx#L237-L241) · [`src/project-components.tsx:147-151`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/project-components.tsx#L147-L151)

<a id="issue-30"></a>

### 30　OpenAPI 导出测试会读取上次保存的文件

- **修复状态**　已修复。每次运行、每个保存场景分配独立路径，等待当前请求的明确回执再读文件，取消及拒绝单独断言。
- **验证结果**　`--api-only` 通过，预放无效旧文件并模拟成功、慢写、取消和拒绝。核对 OpenAPI 版本、敏感值剔除和实际重新导入，失败路径不读取旧产物。

**复现与影响（Electron、隔离对照）**　先完成工作台保存测试，再串行执行 `node scripts/smoke-desktop.mjs --api-only`。解析器读到“本地离线保存”，与上一组保存的内容相同。首轮并行时还读到日志文本。隔离输出后，在临时副本里等待本次 OpenAPI 文件写完，首次读取还没就绪，约 30 毫秒后读到正确结果，后续导入回验通过。

- **原因**　多组测试共用 `saved.txt`。点击助手只等待一次重新绘制，业务代码要异步等待桌面保存请求。测试随即读固定路径，可能读取上次数据、空文件或尚未生成的文件。
- **修改方法**　每次运行和每个导出用例使用独立的文件名，等待本次保存成功或失败的明确结果，再读取并解析目标文件。不要只检查文件存在。失败时记录本次选择的文件名和保存回执。
- **验收**　预放无效旧文件，分别模拟首次保存、慢写入、取消和拒绝写入。成功时校验 OpenAPI 版本、敏感值剔除和重新导入，失败时不能读取旧文件。

**代码位置**　[`scripts/smoke-desktop.mjs:8`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/scripts/smoke-desktop.mjs#L8) · [`electron/smoke.check.cjs:40`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/smoke.check.cjs#L40) · [`electron/smoke.check.cjs:382-383`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/smoke.check.cjs#L382-L383) · [`electron/api-smoke.cjs:35-39`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/api-smoke.cjs#L35-L39) · [`electron/api-smoke.cjs:377-385`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/api-smoke.cjs#L377-L385) · [`src/ApiWorkspace.tsx:543-558`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/ApiWorkspace.tsx#L543-L558) · [`src/files.ts:28-33`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/files.ts#L28-L33)

<a id="issue-31"></a>

### 31　JSON 原值复制测试会在写入完成前读取剪贴板

- **修复状态**　已修复。每次预置不同剪贴板标记，等待本次反馈和完整目标值，限定超时。失败时检查手动复制入口与原内容。
- **验证结果**　`--features-only` 通过。交替核对两个长整数及含换行文本，注入延迟、写入失败与手动复制，逐字验证成功结果并排除旧值。

**复现与影响（Electron、隔离对照）**　运行 `node scripts/smoke-desktop.mjs --features-only`，点击“复制原值”后预期得到 `6432738691796608475`，串行运行也曾读到前一个测试的多行文本。在临时副本记录等待次数，一次立即正确，另一次首次读取不符，约 30 毫秒后读到完整值。没有观察到数字精度丢失。两个等待结果的对照流程均通过。

- **原因**　测试的点击助手只触发按钮事件，紧接着就断言系统剪贴板内容。实际复制通过异步的 `navigator.clipboard.writeText` 及后备路径完成，系统剪贴板也可能被其他测试改写。
- **修改方法**　在独立测试会话串行执行系统剪贴板用例。先写入与预期不同的标记，等待本次复制回执，在明确超时内核对最终内容。记录失败阶段，避免在诊断日志中输出用户原有剪贴板内容。
- **验收**　连续交替复制两个长整数和含换行的文本，加入延迟写入与失败分支。检查数字字符串逐字一致、失败有明确反馈，未写入时用例不能靠旧值通过。

**代码位置**　[`electron/features-smoke.cjs:17-20`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/features-smoke.cjs#L17-L20) · [`electron/result-details-smoke.cjs:23-34`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/result-details-smoke.cjs#L23-L34) · [`src/JsonViewer.tsx:14-19`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/JsonViewer.tsx#L14-L19) · [`src/motion-primitives.ts:258-285`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/src/motion-primitives.ts#L258-L285)

<a id="gaps"></a>

## 另列的两项检查缺口

下面两项说明现有测试能漏掉什么，未计入 27 项功能问题。

### A　插件类型检查没有覆盖大部分工作区源码

- **修复状态**　已修复。把全量工作区 TS、TSX 和声明加入类型检查，从真实宿主生成 SDK 声明，按清单自动发现需挂载的组件并在 CI 核对。
- **验证结果**　`tests/workspace-types.test.mjs`、`tests/workspace-render.test.mjs` 和 `npm run test:host` 通过。覆盖 59/59 个非测试文件、52 份生成声明、18 个插件的 19 个组件，含挂载、启停、换版、12 组失败重试和 11 组权限对照。

- **证据**　用 TypeScript 实际加载的文件与 `plugins/*/src` 中的 TS、TSX 文件对照，排除 `*.test.ts`、计入类型声明后，共 57 个文件，其中 43 个未进入当前类型检查，其中包括 16 个工作区插件的 32 个 TSX 文件。配置显式包含待办、打包、SDK 和插件根目录的 TS 文件。工作区导出测试验证宿主符号访问和导出类型，无法替代组件挂载和交互。
- **建议**　从宿主接口生成共享类型声明，将全部工作区源文件纳入类型检查。增加最小渲染测试，覆盖挂载、激活、停用、版本变化、失败重试及只读权限。持续集成同时核对清单声明、类型检查实际文件和挂载用例，新增插件时自动发现遗漏。
- **代码位置**　[`tsconfig.json:11-16`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/tsconfig.json#L11-L16) · [`tests/workspace.test.mjs:27-37`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/tests/workspace.test.mjs#L27-L37)

### B　插件端与宿主对工具声明顺序的判断不同

- **修复状态**　已修复。按宿主规则逐项检查工具标识及顺序。插件校验器和真实宿主运行同一套契约样例，CI 用临时测试密钥在内存中验证候选目录。
- **验证结果**　`tests/tool-contract.mjs` 的正确、乱序、缺项、重复、额外项 5 种输入在两端结论一致。`scripts/test-host-catalog.mjs` 对 43 个包、4 个目标平台的契约检查通过。

- **证据**　基于 `frontend-performance` 构造只调整 `contributes.tools` 顺序的样例，保留工具名称和 `tools` 顺序。插件端按长度和成员检查，可以通过。宿主按数组顺序深比较，拒绝该样例。当前 43 个发行包未发现这一不一致。
- **建议**　两仓共用同一个契约测试集。若顺序影响展示，就在构建阶段按宿主顺序校验。若只关心成员，两端均先拒绝重复项，再按稳定顺序比较。发布前用实际宿主读取待发布清单，覆盖乱序、缺项、重复和新增项。
- **代码位置**　[`scripts/descriptors.mjs:43-54`](https://github.com/suyh1/DevKit-Plugins/blob/15df007bd8a9ce723f79f07a7939e41d57fc37f2/scripts/descriptors.mjs#L43-L54) · [`server/plugin-catalog.mjs:61-66`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/server/plugin-catalog.mjs#L61-L66)

<a id="checks"></a>

## 执行记录与覆盖边界（原审查）

实测环境为 Windows x64、Node.js 24.14.1、npm 11.11.0、Electron 45.0.0。使用隔离目录、临时 Git 仓库、回环服务及测试数据。结果按套件列出，重跑和交叉覆盖的用例不相加。

| 检查 | 结果与限制 |
| --- | --- |
| 主程序构建和测试 | `npm run build` 成功，`npm test` 的 38 个文件共 683 项通过。`npm run test:java` 的 4 组 Java 17 编译样例通过 |
| 主程序 Node 检查 | 289 项中 261 项通过、28 项跳过、0 项失败。覆盖服务端、配置恢复、项目与部署、共享权限、交付和部分桌面逻辑。启用签名插件后，另选的 9 个文件共 45 项通过，与前一组有重叠 |
| 文档与发行入口 | 主程序指定 Python 解释器后 `npm run test:docs` 通过 8 项。插件仓库的文档测试通过 4 项 |
| 插件仓库 | `npm test` 在当前类型检查范围内通过，Node 35 项、Vitest 85 项通过。`npm run verify` 成功。38 个逻辑插件对应 43 个发行包，逐包 SHA-256 与宿主清单匹配 |
| 平台筛选 | Windows x64、Linux amd64、Linux ARM64、macOS Apple Silicon 分别代入宿主筛选函数，各得到 40 个可选包。串口驱动只匹配本机一个平台，三种 SSH 远端运行时均可选。仅 Windows 实机运行 |
| 总览和搜索 | `node scripts/evaluate-task-search.mjs --core` 共 62 例，48 例正确、12 例不推荐、2 例可选，未报漏匹配、错误目标或误推荐。未加载可选语义模型。桌面搜索回归通过，第 19 项发生在选中目标后的再次进入 |
| 界面与大列表 | 28 个栏目按 1340 和 390 像素检查。覆盖长路径、分栏、权限变化、四路日志、首末项进入和返回。列表验证包含 2 条小样本和 100 个服务、300 个日志源、100 个 Nginx 实例、50 台主机。Git 另测 1000 个暂存文件的操作可达性 |
| 插件与共享页 | 工作区启停、25 项工具插件、离线库、日志、项目打包、开发文档、Git、配置恢复重启、共享设置与协作分别通过。`node scripts/smoke-portal.mjs` 通过。共享流程中只读、编辑两类访客在两种宽度均走完 28 个栏目 |
| 工作台与导航 | `--workbench-only --without-sharing-settings` 覆盖 114 个工具界面、导航、保存及取消，整组通过。共享设置另用 `--sharing-settings-only` 复测通过 |
| 原样运行未通过 | `--shared-flows-only`、单独开启的桌面恢复与已有记录测试、`--api-only` 和 `--features-only` 见第 28 至 31 项。调整临时测试副本后得到的对照结果未计作原脚本通过 |

### 如何复查

在已安装项目依赖、准备好对应签名测试包的环境运行。两个仓库各在自己的根目录执行。请使用新的 PowerShell 会话，以免下方临时环境变量与已有测试选项互相影响。桌面回归涉及真实窗口、文件保存和系统剪贴板，宜在独立桌面会话中依次执行。下面保留主要入口，逐项故障条件见各条复现说明。

```powershell
# DevKit
npm run build
npm test
npm run test:java
npm run docs:check
npm run test:docs
node scripts/evaluate-task-search.mjs --core
node --test --test-concurrency=4 "server/*.check.mjs" "scripts/*.check.mjs" "electron/desktop-preferences.check.cjs" "electron/macos-cli-registration.check.cjs" "electron/policy.check.cjs"

# 启用签名包验证后复测相关子集
$env:DEVKIT_TEST_PLUGINS = '1'
node --test --test-concurrency=3 server/config-restore.check.mjs server/workspace-plugins.check.mjs server/lan-protocols.check.mjs server/creative-workspaces.check.mjs server/project-archive.check.mjs server/collaboration.check.mjs server/plugin-delivery.check.mjs server/planning-sharing.check.mjs server/workspace-sharing.check.mjs
Remove-Item Env:DEVKIT_TEST_PLUGINS

# 先回归共享页，再分开定位测试中断的位置
node scripts/smoke-portal.mjs
node scripts/smoke-desktop.mjs --shared-flows-only
$env:DEVKIT_DESKTOP_RECOVERY_ONLY = '1'
node scripts/smoke-desktop.mjs --shared-flows-only
Remove-Item Env:DEVKIT_DESKTOP_RECOVERY_ONLY
$env:DEVKIT_RECORDS_ONLY = '1'
node scripts/smoke-desktop.mjs --shared-flows-only
Remove-Item Env:DEVKIT_RECORDS_ONLY
node scripts/smoke-desktop.mjs --workbench-only --without-sharing-settings
node scripts/smoke-desktop.mjs --api-only
node scripts/smoke-desktop.mjs --features-only
```

```powershell
# DevKit-Plugins
npm test
npm run verify
npm run test:docs
```

### 暂未列为功能问题的现象

- 分类导航曾在 1440 像素浅色模式下未通过尺寸断言，独立检查六组视口未发现稳定溢出。分类导航和工作台复测通过。白板原图对照、Mock 条目等待在首轮也出现失败，单独协作与共享设置复测通过。保留为偶发现象，后续失败时应记录视口、布局尺寸、截屏与请求完成顺序。相关断言见 [`electron/navigation-smoke.cjs:84`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/navigation-smoke.cjs#L84) · [`electron/collaboration-smoke.cjs:526`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/collaboration-smoke.cjs#L526) · [`electron/collaboration-smoke.cjs:623`](https://github.com/suyh1/DevKit/blob/a3d076dade5b0b9d4dc5cc3776b59865cb3cc143/electron/collaboration-smoke.cjs#L623)。
- 本轮没有在 Linux 和 macOS 真机验证原生进程、自启、驱动和安装包。真实 Nginx、Redis、MySQL、PostgreSQL、Docker Compose、系统计划任务、部分 TLS 和实时远程下载场景未跑全。临时 Compose 文件读写验证不代表容器引擎联调通过。未进行正式发行或生产环境操作。
