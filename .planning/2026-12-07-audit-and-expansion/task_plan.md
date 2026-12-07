# DevKit 全面审查修复与高阶能力扩展总计划（2026-12-07）

基线版本：`v3.1.10`（`main` 分支 `73af893`）
目标：先一次性彻底修复审查发现的全部 15 项 Bug 并补齐回归测试与 CI；随后高质量落地 6 个高阶离线工具与 4 个共享工作台栏目，全程同步四平台兼容、总览内容匹配、动效/大数据量交互规范与文档生成。

## 执行原则
- **文档先行、里程碑留痕**：任何阶段开始前明确接口与验收标准，完成后立即更新 [progress.md](progress.md)。
- **四平台齐备**：Windows x64、Linux amd64、Linux ARM64、macOS Apple Silicon (ARM64) 全部有对应分支或清晰提示与降级。
- **零捷径与测试闭环**：每个 Bug 修复和每个新增工具/栏目均有对应自动化回归测试，最终通过 `npm run build`、`npm run docs:update`、`npm run test:docs`、`npm test`、后端全部测试套件及 `test:release`。

---

## 阶段一：全量 Bug 修复清单（B01–B15）

| 编号 | 模块 / 文件 | 问题描述 | 验收标准 | 状态 |
| --- | --- | --- | --- | --- |
| B01 | `server/containers-manager.mjs` | `resolveComposeFile` 允许绝对路径与 `..` 穿越；指定未创建文件名会误覆写同目录已有 compose 文件；Podman `Names` 为数组/整段 JSON 导致崩溃 | 拒绝路径穿越与越界；显式 `file` 保存时不回退覆盖别的文件；兼容 Docker NDJSON 与 Podman JSON 数组/数组型 `Names` | [x] |
| B02 | `server/db-workbench.mjs` | `isReadOnlySql` 误伤字符串/函数名（如 `REPLACE(...)`、`'DELETE'`、`;`）；PG/MySQL 缺只读事务与 `ENOENT` 捕获；中文 locale 下 `(N 行记录)` 被当数据行；`redisExec` 缺少 `close`/`end` 提前失败 | SQL 词法剥离字面量与注释，精确区分只读/写并支持 PG `SET TRANSACTION READ ONLY`；PG 使用 `-P footer=off`；`psql`/`mysql` 友好捕获 `ENOENT`；Redis 断连立即报错 | [x] |
| B03 | `server/cron-manager.mjs` | `computeNextRuns` 跨月/跨日跳步不归零时分导致漏触发；`finalize` 无防重入；重启后补跑过期任务风暴；仅 `edit` 可关闭已启用任务；四平台片段缺少 XML 转义与真实计划字段 | 跨月/跨日正确归零到 `00:00`；`finalize` 幂等；启动初始化推进过期 `nextRunAt` 不补跑旧账；禁/启均校验 `control`；四平台片段安全转义并带触发计划与目录 | [x] |
| B04 | `server/start.mjs` | `SIGINT`/`SIGTERM` 漏调 `dbWorkbench`/`containers`/`cronJobs`/`opsHub` 的 `.close()` | 信号退出处理器完整关闭全部管理器，无孤儿定时进程 | [x] |
| B05 | `electron/main.cjs` | `render-process-gone` 未重置 `choosingClose`/`pendingUnload`，渲染进程崩溃后窗口永久无法关闭 | `render-process-gone` 重置关闭状态并允许直接关闭，关闭前检查 `webContents.isCrashed()` | [x] |
| B06 | `server/ops-hub.mjs` | Linux `lsof` 端口回退仍用 `ss` 正则导致恒为空；系统 `hosts` 使用 `atomicFile` 同目录重命名易破坏 ACL/软链；方案内容含结束标记会截断清理 | 分别解析 `ss` 与 `lsof` 输出；系统 `hosts` 采用就地写入并保留备份，过滤/校验方案内的保留标记行 | [x] |
| B07 | `server/ops-hub.mjs` + `src/RunbooksWorkspace.tsx` | 运维手册后端未校验 `required` 参数，超时仅 `child.kill()` 不清理进程树；前端高风险脚本无二次确认 | 后端校验必填参数并按进程组/Windows `taskkill /T` 终止超时任务；高风险运行弹出 `useConfirmation` | [x] |
| B08 | `src/analysis/geo-security-extra.ts` | Sonyflake 位布局把机器 ID 与序列号写反，且 64 位二进制分组硬编码 Twitter 布局 | 按官方 Sonyflake `39时间 + 8序列 + 16机器ID` 修复解析/生成，并按实际位宽切分二进制展示 | [x] |
| B09 | `src/analysis/geo-security-extra.ts` | CORS 模拟无条件把 `Content-Type` 当简单头，且允许 `*` 放行 `Authorization` | 区分 `Content-Type` 简单值（`text/plain`/`application/x-www-form-urlencoded`/`multipart/form-data`），`Authorization` 禁止被 `*` 匹配 | [x] |
| B10 | `src/analysis/dev-tools-extra.ts` | HTTP Chunked 按 UTF-16 字符而非 UTF-8 字节切片；SQL 方言误改字符串/`arr[0]` 与复杂 `GROUP_CONCAT`；模板引擎不支持嵌套 `{{#each}}`/`{{#if}}` | Chunked 按 UTF-8 字节解码；SQL 方言保护字符串与数组索引、解析 `GROUP_CONCAT` 选项；模板引擎使用栈式块匹配支持多层嵌套 | [x] |
| B11 | `src/analysis/sqlite-font.ts` | 仅第 0 列为 null 时回填 `rowid`；不支持 `WITHOUT ROWID` 表 | 精确识别 `INTEGER PRIMARY KEY` 所在列索引；解析 `0x02`/`0x0a` 索引 B-tree 支持 `WITHOUT ROWID` 表 | [x] |
| B12 | `src/AuditReleaseWorkspace.tsx` | 审计搜索每次按键触发 `setLoading(true)` 卸载输入框；发布单无法编辑核查清单；删除无确认 | 审计搜索独立加载状态+防抖不卸载输入框；发布单弹窗支持增删改 `checklist`；删除增加 `useConfirmation` | [x] |
| B13 | `src/NetDiagWorkspace.tsx` + `src/ContainersWorkspace.tsx` | Hosts 侧栏切换启用覆盖右侧未保存草稿；删除方案/移除 Compose 登记缺少确认 | 侧栏切换只同步对应开关状态不覆盖未保存草稿；破坏性删除全部接入 `useConfirmation` | [x] |
| B14 | `src/CronJobsWorkspace.tsx` + `src/EnvVaultWorkspace.tsx` + `server/ops-hub.mjs` | 定时任务缺「停止运行」按钮；密钥中心后端存了 15 份快照却无历史查看/回滚 API 与 UI | 定时任务运行中显示「停止」调用 `stop-run`；密钥中心补齐 `revision` / `restore-revision` API 与前端历史弹窗 | [x] |
| B15 | `package.json` + `.github/workflows/build.yml` + `src/detection.ts` + `src/SessionDock.tsx` | `ops-workspaces.check.mjs` 未接入测试脚本与 CI；总览匹配缺少“Redis 客户端”；全屏控制栏按 `Esc` 无法直接收起 | 接入 `test:ops` 与 CI `checks`；补齐“Redis 客户端”匹配；`Esc` 无子面板时直接收起全屏控制栏 | [x] |

---

## 阶段二：6 个高阶离线工具（108 → 114）

| 编号 | 工具 ID | 中文名称 | 所属分类 | 核心形态 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T01 | `binary-struct` | 二进制结构解剖镜 | 编码与解析 | 文件 / Hex 双输入 + 内置 ELF/PE/Mach-O/PNG/TCP-IP/Modbus/RESP 模板 + 自定义 JSON 位域结构 + Hex/字段联动表 | [x] |
| T02 | `ddl-impact` | DDL 变更风险与锁表评估 | 代码与查询 | 变更 SQL + 旧表 DDL（可选）+ 六大方言（含达梦 DM8/金仓），输出锁表风险分级、可逆回滚 SQL 草案与兼容建议 | [x] |
| T03 | `repro-anonymize` | 保形脱敏与可逆复现 | 结构化数据 | `anonymize` / `restore` 双模式，对 SQL/JSON/日志/文本保形替换表名、字段、IP、域名、手机号、金额并生成内存可逆映射字典 | [x] |
| T04 | `state-rbac-verify` | 状态机与权限策略验证 | 安全与标识 | `fsm`（状态机死胡同/不可达/环路检测 + Mermaid 状态图）与 `rbac`（冲突/死规则/越权模拟与命中链路追踪） | [x] |
| T05 | `trace-stitch` | 多源日志因果链路拼装 | 文本与匹配 | 多服务原始日志按 TraceId/RequestId 拼装跨服务耗时甘特表，标注重试风暴、下游缺失与跨机时钟倒挂 | [x] |
| T06 | `vision-sim` | 视觉无障碍与极端屏仿真 | 颜色与设计 | 图片文件工具（复用分界线对比/缩放/PNG 导出），实时仿真红/绿/蓝黄/全色盲、低视力模糊、强光低对比度及不可分辨差异热图 | [x] |

---

## 阶段三：4 个新共享工作台栏目（23 → 27）

| 编号 | 栏目 ID | 中文名称 | 所属分组 | 共享权限键 | 后端与存储 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| W01 | `traffic-proxy` | 流量时光机与故障代理 | `api-data` | `edit`, `control` | `server/traffic-proxy.mjs` · `configs/traffic-proxy/` | [x] |
| W02 | `incident-blackbox` | 故障黑匣子与事件复盘 | `ops` | `edit`, `capture` | `server/incident-blackbox.mjs` · `configs/incident-blackbox/` | [x] |
| W03 | `protocol-lab` | 协议工坊（WS/TCP/UDP/串口） | `api-data` | `edit`, `connect` | `server/protocol-lab.mjs` · `configs/protocol-lab/` | [x] |
| W04 | `fleet-radar` | 多机环境漂移雷达 | `ops` | `edit`, `scan` | `server/fleet-radar.mjs` · `configs/fleet-radar/` | [x] |

---

## 阶段四：文档、总览匹配、四平台与全量回归验证
- [x] 更新 `src/detection.ts`、`docs/overview-matching.md`、`src/detection.test.ts` 覆盖全部 6 个新工具 + 4 个新栏目
- [x] 更新 `shared/config-directory.mjs`、`shared/sharing.mjs`、`shared/sharing.d.mts`、`server/sharing-environment.mjs`、`server/sharing-policy.check.mjs`
- [x] 更新 `docs/README.template.md`、`scripts/release-integrity.mjs`（自动覆盖全部 `server/*.mjs`）、`.github/workflows/build.yml`
- [x] 运行 `npm run docs:update`、`npm run docs:check`、`npm run test:docs`
- [x] 运行 `npm run build`、`npm test`、全部后端测试与 `test:release`

---

## 阶段五：栏目与工具专业化更名（已获用户批准的 16 项）

保留内部 `id` 不变，仅统一展示名称、界面标题、配置目录标题、错误提示、文档与测试；旧称与常用缩写保留在搜索别名中。
（注：`局域网快传`、`CSV 数据体检`、`Markdown 文档体检` 按用户要求保持原名不动。）

- [x] 新增共享栏目（4 项）：`traffic-proxy` → `HTTP 代理与故障注入`、`incident-blackbox` → `故障快照与复盘`、`protocol-lab` → `网络与串口协议调试`、`fleet-radar` → `多机环境基线比对`
- [x] 新增离线工具（4 项）：`binary-struct` → `二进制结构解析`、`repro-anonymize` → `SQL/JSON 可逆保形脱敏`、`trace-stitch` → `多源日志调用链分析`、`vision-sim` → `色盲与视觉无障碍模拟`
- [x] 原有共享栏目（3 项）：`relay` → `跨网路由与隧道`、`lan-hosts` → `远程主机与终端`、`net-diag` → `Hosts 与端口进程管理`
- [x] 原有离线工具（5 项）：`har-waterfall` → `HAR 请求耗时分析`、`pseudonym` → `字段一致性脱敏`、`invisible` → `不可见字符检测`、`http-raw` → `HTTP 原始报文解析`、`sql-dialect` → `多数据库 SQL 方言转换`
- [x] 同步更新 `docs/overview-matching.md`、`docs/README.template.md`、专题文档、Electron/Vitest/后端测试，并重新执行 `docs:update`、`docs:check`、`test:docs`、`build` 及全量回归测试

---

## 阶段六：设置页内置「使用说明」（27 个共享栏目详细指南 + 本地工具占位）

- [x] 在 `design-spec.md` 明确入口（桌面端偏好设置 + 共享网页外观菜单）、信息架构、窄屏导航与校验规则
- [x] 编写 `src/shared-workspace-guides.ts`：覆盖全部 27 个共享栏目的详细使用说明，重点将「HTTP 代理与故障注入」的两种前端/后端通用接入方案与 5 种故障注入能力通用化详写
- [x] 实现懒加载弹窗 `src/UserGuideModal.tsx` 及配套样式：支持「共享栏目使用说明 (27)」与「本地工具使用说明 (占位)」切换、按 4 大语义分组筛选、关键词实时检索、桌面双栏与窄屏目录/详情返回导航、一键跳转到对应栏目
- [x] 接入 `src/Settings.tsx`、`src/App.tsx` 与 `src/SharedPortal.tsx`
- [x] 新增 `src/shared-workspace-guides.test.ts` 校验 27 个栏目 100% 覆盖与内容完整；同步更新 `docs/README.template.md`，跑通 `docs:update`、`docs:check`、`test:docs`、`build` 与 Vitest 全量回归
