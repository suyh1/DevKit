# 实施进度与验证日志

## 2026-12-07 · 阶段零：基线与文档就绪
- 确认当前位于 `main` 分支（`73af893`, DevKit `v3.1.10`），工作区干净。
- 基线验证全绿：
  - `npm run docs:check` -> PASS
  - `npm run build` -> PASS
  - `npm test` -> 33 files / 456 tests PASS
  - 后端检查：`test:docs`, `test:release`, `test:monitor`, `test:logs`, `test:projects`, `test:nginx`, `test:jar`, `test:http`, `test:desktop`, `server/ops-workspaces.check.mjs` -> 全部 PASS
- 已建立完整总计划 [task_plan.md](https://github.com/suyh1/DevKit/blob/9728779f068142fa77150933b6f20be1f6f33714/.planning/2026-12-07-audit-and-expansion/task_plan.md) 与技术设计规范 [design-spec.md](https://github.com/suyh1/DevKit/blob/9728779f068142fa77150933b6f20be1f6f33714/.planning/2026-12-07-audit-and-expansion/design-spec.md)。
- 下一步：开始阶段一，逐项修复 B01–B15 并补齐对应单元测试与回归校验。

## 2026-12-07 · 阶段一完成：全量 Bug 修复与验证（B01–B15）
- 已修复全部 15 项 Bug：
  - B01 `server/containers-manager.mjs`：目录边界与符号链接防穿越、保存显式文件名不再回退覆盖他文件、Podman 数组/JSON 兼容。
  - B02 `server/db-workbench.mjs`：SQL 词法级只读判定（不再误杀 `REPLACE()`/字面量、拒绝写型 `PRAGMA`）、PG `-P footer=off` + 只读事务 + `ENOENT` 捕获、Redis 断连即时失败。
  - B03 `server/cron-manager.mjs`：精确跨月/跨日跳步、`finalize` 幂等、启动防补跑风暴、启停权限闭环、四平台系统片段 XML 转义与真实计划参数。
  - B04 `server/start.mjs`：`SIGINT/SIGTERM` 补齐全部运维管理器 `.close()`。
  - B05 `electron/main.cjs`：`render-process-gone` 重置关闭状态，防止崩溃后窗口锁死。
  - B06 & B07 `server/ops-hub.mjs` + `src/RunbooksWorkspace.tsx`：Linux `lsof` 回退独立解析、Hosts 就地写入与标记行过滤、Runbook 必填参数校验 + 进程树终止 + 高风险二次确认。
  - B08–B11 `geo-security-extra.ts` / `dev-tools-extra.ts` / `sqlite-font.ts`：Sonyflake 位序修正与动态二进制分段、CORS Fetch 规范修复、Chunked UTF-8 字节解码、SQL 方言保护字面量与数组下标及复杂 `GROUP_CONCAT`、模板引擎栈式嵌套块、SQLite 精确主键列与 `WITHOUT ROWID` 表支持。
  - B12–B15 `AuditReleaseWorkspace.tsx` / `NetDiagWorkspace.tsx` / `ContainersWorkspace.tsx` / `CronJobsWorkspace.tsx` / `EnvVaultWorkspace.tsx` / `SessionDock.tsx` / `detection.ts` / `package.json` / `.github/workflows/build.yml`：防抖不卸载搜索框、核查清单编辑、草稿保护、删除确认、停止定时任务、密钥版本历史查看与恢复、`Esc` 收起全屏控制栏、“Redis 客户端”匹配、`test:ops` 接入 CI。
- 验证结果：`npm run build` PASS、`npm test` (33 files / 456 tests) PASS、`npm run test:ops` (4/4) PASS、`npm run test:docs` PASS。
- 下一步：阶段二 — 实现 6 个高阶离线工具（T01–T06）。

## 2026-12-07 · 阶段二完成：6 个高阶离线工具落地（108 → 114）
- 新增离线工具与对应模块：
  - T01 [binary-struct](https://github.com/suyh1/DevKit/blob/9728779f068142fa77150933b6f20be1f6f33714/.planning/2026-12-07-audit-and-expansion/task_plan.md?plain=1#L39)（二进制结构解剖镜）：`src/analysis/binary-struct.ts` + `FileWorkbench.tsx` 文件/HEX 双输入。
  - T02 [ddl-impact](https://github.com/suyh1/DevKit/blob/9728779f068142fa77150933b6f20be1f6f33714/.planning/2026-12-07-audit-and-expansion/task_plan.md?plain=1#L40)（DDL 变更风险与锁表评估）：`src/analysis/creative-tools.ts`，六大方言锁表评估与回滚 SQL 草案。
  - T03 [repro-anonymize](https://github.com/suyh1/DevKit/blob/9728779f068142fa77150933b6f20be1f6f33714/.planning/2026-12-07-audit-and-expansion/task_plan.md?plain=1#L41)（保形脱敏与可逆复现）：`src/analysis/creative-tools.ts`，支持 SQL/JSON/日志保形替换与本地字典还原。
  - T04 [state-rbac-verify](https://github.com/suyh1/DevKit/blob/9728779f068142fa77150933b6f20be1f6f33714/.planning/2026-12-07-audit-and-expansion/task_plan.md?plain=1#L42)（状态机与权限策略验证）：`src/analysis/creative-tools.ts`，FSM 图可达性/死胡同/环路检测与 Mermaid 导出、RBAC 冲突与模拟。
  - T05 [trace-stitch](https://github.com/suyh1/DevKit/blob/9728779f068142fa77150933b6f20be1f6f33714/.planning/2026-12-07-audit-and-expansion/task_plan.md?plain=1#L43)（多源日志因果链路拼装）：`src/analysis/creative-tools.ts`，多服务因果甘特、重试风暴与跨机时钟倒挂诊断。
  - T06 [vision-sim](https://github.com/suyh1/DevKit/blob/9728779f068142fa77150933b6f20be1f6f33714/.planning/2026-12-07-audit-and-expansion/task_plan.md?plain=1#L44)（视觉无障碍与极端屏仿真）：`src/analysis/vision-sim.ts` + `images.ts` + `FileWorkbench.tsx` 分界线拖动对比。
- 同步更新 `src/analysis/catalog.ts`、`src/catalog.ts`、`src/ui.ts`、`src/ToolOptions.tsx`、`src/detection.ts`、`src/detection.test.ts`、`docs/overview-matching.md`。
- 验证结果：`npm run build` PASS、`npm test` (34 files / 468 tests) PASS。
- 下一步：阶段三 — 实现 4 个新共享工作台后端引擎（W01–W04）。

## 2026-12-07 · 阶段三（后端）完成：4 个新共享工作台引擎落地与验证
- 新增后端模块：
  - W01 `server/traffic-proxy.mjs`：实时 HTTP/HTTPS 反向代理、延迟抖动/状态码/TCP Reset/限速/JSON 热改写混沌注入、HAR 1.2 导出与转存 Mock（修复了中文规则名写入 HTTP 头需 `encodeURIComponent` 的细节）。
  - W02 `server/incident-blackbox.mjs`：跨模块并发脱敏快照采集（绝不采集明文密钥）、多源时钟偏移校准时间线、协作批注、Markdown/JSON 导出与直写团队知识库。
  - W03 `server/protocol-lab.mjs`：WebSocket / SSE / TCP Client & Server / UDP / 串口 实时帧实验室，内置二进制位域解码器与非 HTTP 自动应答 Mock 规则引擎。
  - W04 `server/fleet-radar.mjs`：四平台本机基线 + SSH 远程主机 + 离线气隙基线 JSON 导入对比，横向漂移矩阵与 Markdown 验收报告导出。
- 完整接入 `shared/sharing.mjs`、`shared/sharing.d.mts`、`shared/config-directory.mjs`、`server/sharing-environment.mjs`、`server/project-host.mjs`、`server/start.mjs`、`electron/main.cjs`。
- 验证结果：`npm run test:ops` (8/8 PASS)、`server/sharing-policy.check.mjs` (10/10 PASS)。
- 下一步：构建 4 个新工作台前端界面并接入导航、共享门户与总览匹配。

## 2026-12-07 · 阶段三（前端）与阶段四完成：全量交付与回归验证
- 新增 4 个共享工作台前端组件：
  - `src/TrafficProxyWorkspace.tsx`（实时抓包瀑布、混沌规则管理、HAR 导出、cURL 复制、转存 Mock）
  - `src/IncidentBlackboxWorkspace.tsx`（一键采集现场、多源时钟校准时间线、协作批注、MD/离线包导出与直写知识库）
  - `src/ProtocolLabWorkspace.tsx`（WS/SSE/TCP 客户端/TCP 模拟服务端/UDP/串口、HEX/Text 视图、位域解码标签、自动应答规则）
  - `src/FleetRadarWorkspace.tsx`（本机+SSH+离线导入基线、横向漂移矩阵、仅看漂移筛选、Markdown 验收报告导出）
- 已完整接入 `src/App.tsx`、`src/SharedPortal.tsx`、`src/Sharing.tsx`、`src/WorkspacePane.tsx`、`src/catalog.ts`、`src/ui.ts`、`src/ops-api.ts`、`src/workspace-remote.ts`、`electron/navigation-smoke.cjs`。
- 已更新总览内容匹配（`src/detection.ts`、`src/detection.test.ts`、`docs/overview-matching.md`）覆盖全部 114 个离线工具 + 27 个共享栏目。
- 已更新 `docs/README.template.md` 并运行 `npm run docs:update`、`npm run docs:check`、`npm run test:docs` 全部通过。
- 全量回归验证：
  - `npm run build` (`tsc --noEmit && vite build`) -> PASS
  - `npm test` (34 files / 472 tests) -> PASS
  - `npm run test:ops` (8/8 tests) -> PASS
  - `npm run test:http` (65/65 tests) -> PASS
  - `npm run test:projects` (23/23 tests) -> PASS
  - `npm run test:release` (7/7 tests) -> PASS

### 2026-12-07 · 阶段五（16 项栏目与工具专业化更名）完成并验证
- 按用户批准完成 16 项更名（`局域网快传`、`CSV 数据体检`、`Markdown 文档体检` 及其他原名合适的栏目/工具保持不变），所有内部 `id` 保持不变以保障配置、置顶、收藏与权限完全兼容，旧名称保留在搜索别名与总览识别正则中。
- 同步更新范围：
  - 注册表与工具：`src/catalog.ts`、`src/analysis/catalog.ts`、`src/analysis/creative-tools.ts`、`src/analysis/dev-tools-extra.ts`、`src/detection.ts`、`src/detection.test.ts`
  - 前端界面：`src/TrafficProxyWorkspace.tsx`、`src/IncidentBlackboxWorkspace.tsx`、`src/ProtocolLabWorkspace.tsx`、`src/FleetRadarWorkspace.tsx`、`src/NetDiagWorkspace.tsx`、`src/LanHosts.tsx`、`src/RelayWorkspace.tsx`、`src/MonitorCenter.tsx`、`src/knowledge-markdown.ts`、`src/Sharing.tsx`
  - 后端、共享配置与 Electron：`shared/config-directory.mjs`、`server/project-host.mjs`、`server/traffic-proxy.mjs`、`server/incident-blackbox.mjs`、`server/protocol-lab.mjs`、`server/fleet-radar.mjs`、`server/lan-host-store.mjs`、`server/lan-transports.mjs`、`server/lan-workspaces.mjs`、`server/monitor-manager.mjs`、`server/relay-gateway.mjs`、`server/relay.mjs`、`server/shared-workspaces.mjs`、`electron/main.cjs` 及 9 个 `electron/*-smoke.cjs`、2 个 `server/*.check.mjs`
  - 文档与生成：`docs/overview-matching.md`、`docs/README.template.md`、10 份专题文档及重新生成的 `README.md`
- 复测结果全部通过：
  - `npm run docs:update` / `docs:check` / `test:docs` -> PASS（v3.1.10，114 个工具，27 个共享栏目）
  - `npm run build` (`tsc --noEmit && vite build`) -> PASS
  - `npm test` (Vitest) -> PASS
  - `npm run test:ops` (8/8) / `test:projects` (23/23) / `test:release` (7/7) -> PASS
  - `npm run test:http` (65 tests: 62 pass, 3 skipped) + `server/lan-workspaces.check.mjs` & `server/monitor.check.mjs` (18/18) -> PASS

### 2026-12-08 · 修复 Windows 运维脚本/定时任务/进程名中文输出乱码
- **根因**：中文 Windows 下 PowerShell 5.1 默认以 OEM 代码页（CP936/GBK）向重定向管道输出，同时旧逻辑逐块调用 `chunk.toString('utf8')`，导致 `echo "检查服务 1 端口 80"` 等中文输出解码为 ` 1  80`，且多字节 UTF-8 跨 chunk 时也会损坏。
- **修复**：
  - 新增 `server/shell-output.mjs`：`buildShellCommand` 在 Windows 下为 PowerShell 注入 UTF-8 输出编码初始化（`$ProgressPreference='SilentlyContinue'; $OutputEncoding=[Console]::InputEncoding=[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)`）；`decodeShellOutput` 合并原始 `Buffer` 并按行优先严格 UTF-8 解码，Windows 下遇到原生命令（如 `cmd`/`ping`/`tasklist`）输出的非 UTF-8 行自动回退 `gb18030` 解码。
  - 接入 `server/ops-hub.mjs`（运维脚本执行与 Windows `tasklist` 进程名读取）和 `server/cron-manager.mjs`（定时任务执行输出）。
  - 在 `server/ops-workspaces.check.mjs` 补充运维脚本中文回显、定时任务中文回显、UTF-8 跨 chunk 与 Windows UTF-8/GB18030 混合行解码回归测试。

### 2026-12-08 · 阶段六（设置页与共享网页内置「使用说明」）完成并验证
- 新增 `src/shared-workspace-guides.ts`（覆盖全部 27 个共享栏目的详细使用说明，重点将 `HTTP 代理与故障注入` 的两种通用接入方案与五种故障注入能力详写）、`src/UserGuideModal.tsx`（独立懒加载 chunk）与 `src/user-guide.css`。
- 桌面端与共享网页共享同一套说明与互动能力：
  - 入口：桌面端「偏好设置 → 使用说明」及共享栏目顶栏「本栏说明」；共享网页「外观 → 使用说明」及各栏目「本栏使用说明」。
  - 互动：一键直达/切换栏目（共享网页自动识别权限并支持「仅看当前已开放栏目」）、可勾选保留会话进度的操作步骤清单、配置代码片段一键复制、联动栏目互跳与直达。
  - 本地离线工具（7 类 114 个）使用说明已作为占位页签预留。
- 验证结果：
  - `npm run docs:update` / `docs:check` / `test:docs` -> PASS
  - `npm run build` (`tsc --noEmit && vite build`) -> PASS（`UserGuideModal` 独立懒加载分片，gzip 36.98 kB）
  - `npm test` (Vitest) -> PASS（35 文件 / 474 测试全通过，含 `src/shared-workspace-guides.test.ts`）
