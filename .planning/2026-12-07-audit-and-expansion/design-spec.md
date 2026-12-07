# 技术设计规范（Bug 修复 + 6 离线工具 + 4 共享工作台）

## 1. 阶段一 Bug 修复技术细节

### B01 `server/containers-manager.mjs`
- **路径安全**：新增 `assertInsideDirectory(baseDir, fileInput)`：禁止 `path.isAbsolute(fileInput)`、禁止 `fileInput` 经 `path.resolve(baseDir, fileInput)` 后逃逸 `path.resolve(baseDir)`（含 `..`），并对已存在的父目录/目标做 `realpath` 校验防止软链穿越。
- **文件解析语义**：
  - `resolveComposeFile(project, { forSave = false })`：若 `project.file` 显式非空，先校验在 `project.directory` 内；`forSave === true` 时**始终返回该显式路径**，绝不回退覆盖同目录其他 compose 文件；`forSave === false` 且显式文件不存在时，仅当 `project.file` 为默认名（或未指定）才探测其他候选名，否则返回显式路径（读取返回空串以便用户创建）。
- **Podman 兼容**：`ps -a --format '{{json .}}'` 返回结果若以 `[` 开头则整体 `JSON.parse`，否则逐行解析；`item.Names` 支持 `Array.isArray(item.Names) ? item.Names.join(', ') : String(item.Names || '')`，兼容 `Id`/`ID`、`State`/`Status`、`Ports` 数组格式。

### B02 `server/db-workbench.mjs`
- **SQL 只读词法检查**：先剥离单引号字符串（含 `''` 转义）、双引号标识符、反引号标识符、行注释 `--` 与块注释 `/* */`，再检查是否含多条语句（剔除尾部分号后仍有 `;`）以及是否含写关键字（`INSERT/UPDATE/DELETE/DROP/ALTER/CREATE/TRUNCATE/REPLACE/GRANT/REVOKE/ATTACH/DETACH/VACUUM/MERGE/CALL/DO/COPY`）；`PRAGMA` 只放行无 `=` 赋值的只读读取（拒绝 `PRAGMA x = ...`）。
- **PostgreSQL / MySQL 健壮性**：
  - `psql` 加 `-P footer=off` 消除中英文 `(N rows)/(N 行记录)` 页脚；只读模式前置 `SET TRANSACTION READ ONLY;`（通过单会话 `-v ON_ERROR_STOP=1` 或 `-c "BEGIN READ ONLY" -c sql -c "COMMIT"` 保障引擎级只读保护）；
  - `query` 分支捕获 `ENOENT` 输出友好中文提示（与 `schema` 分支一致）。
- **Redis 断连保护**：`redisExec` 监听 `socket.once('close')` / `socket.once('end')`，若未收到完整响应即提前关闭，立刻 `finish(fail('Redis 连接提前关闭，请检查端口、TLS 设置或服务端状态。', 502))`。

### B03 & B04 `server/cron-manager.mjs` & `server/start.mjs`
- **`computeNextRuns` 精确跳步**：
  - 每次按 `tz` 发现月份不匹配时，将 `cursor` 推进到**下一天 `00:00`（按目标时区减去当前 `p.hour * 60 + p.min` 再加 `1440` 分钟，或步进到当日 23:59 后 +1 分钟）**，确保进入匹配月份时从 `00:00` 开始扫描；
  - 日期不匹配时，推进 `1440 - (p.hour * 60 + p.min)` 分钟（落到次日 `00:00` 附近，若遇夏令时回退/跳过则保底至少 +1 分钟），小时不匹配推进 `60 - p.min` 分钟；彻底杜绝漏触发。
- **幂等 `finalize`**：引入 `let settled = false; if (settled) return; settled = true;`。
- **重启防补跑风暴**：启动加载 `state.jobs` 时，若已启用任务的 `nextRunAt` 已早于 `Date.now()`，自动推进为下一次未来触发时刻，不立刻补跑离线期间过期任务。
- **权限闭环**：`upsert` 修改已存在任务时，若 `existing.enabled !== enabled`，必须具备 `access.control`。
- **四平台系统片段**：XML 转义 `< > & " '`；`macosLaunchd` 加入 `WorkingDirectory` 与由 5 字段 Cron 转换的 `StartCalendarInterval`；`windowsSchtasks` 按 Cron 推断每日/每周/每小时参数并标注原表达式注释。
- **`server/start.mjs`**：在 `SIGINT`/`SIGTERM` 处理中补齐 `dbWorkbench / containers / cronJobs / opsHub`（及新增 4 个工作台）的 `.close()`。

### B05 `electron/main.cjs`
- 在 `window.webContents.on('render-process-gone', ...)` 中重置 `choosingClose = false; pendingUnload = null; closeAllowed = true;`。
- 在 `window.on('close', ...)` 中，如果 `window.webContents.isCrashed()` 为真，直接放行关闭，避免向已崩溃渲染进程发送 IPC。

### B06 & B07 `server/ops-hub.mjs` & `src/RunbooksWorkspace.tsx`
- **Linux 端口解析**：显式区分 `ss` 与 `lsof` 两条分支，`lsof` 复用与 macOS 兼容的列解析（`COMMAND PID USER FD TYPE ... NAME`）并支持 IPv4/IPv6。
- **Hosts 写入安全**：
  - 校验/过滤每个方案中的保留标记行（不允许方案正文伪造 `HOSTS_MARKER_START`/`HOSTS_MARKER_END`）；
  - 系统 `hosts` 写入先尝试 `writeFile(hostsPath, merged, 'utf8')` 就地覆盖（保留原有 NTFS ACL、POSIX 权限、inode 及容器挂载/软链），仅当目标文件不存在时才创建。
- **Runbooks 必填与进程树清理**：
  - 后端 `run` 校验 `item.params` 中 `required !== false` 的参数非空；
  - Linux/macOS 使用 `detached: true` 启动并用 `process.kill(-child.pid, 'SIGTERM')` 终止整组进程；Windows 超时/终止使用 `taskkill /PID <pid> /T /F` 兜底清理 PowerShell 子进程树；
  - 前端 `RunbooksWorkspace` 对 `current.risk === 'high'` 执行前调用 `confirm(...)` 二次确认。

### B08–B11 离线工具修复
- **Sonyflake**：`snowflakeLayout` 增加 `seqBeforeWorker?: boolean`（Sonyflake 为 `true`），生成与解析按位序正确编码/解码；64 位二进制列按 `1 / timeBits / dcBits / workerBits / seqBits` 动态分段。
- **CORS 模拟**：新增可选 `contentType` 选项（默认 `application/json`），仅 `text/plain`、`application/x-www-form-urlencoded`、`multipart/form-data` 免预检；`Authorization` 头检测强制要求 `allowHeaders.includes('authorization')`（不接受 `*` 通配）。
- **Chunked 解码**：改用 `TextEncoder` 编码为 `Uint8Array`，按实际字节长度切片再用 `TextDecoder` 解码。
- **SQL 方言与模板**：`sqlDialect` 使用词法扫描器跳过单引号字符串，仅对非数组下标的标识符改写引号，解析 `GROUP_CONCAT([DISTINCT] expr [ORDER BY ...] [SEPARATOR '...'])`；`templateRender` 改为深度计数栈式解析 `{{#each}}`/`{{#if}}`/`{{#unless}}` 嵌套块。
- **SQLite 离线解析**：解析每个列定义找到真正声明 `INTEGER PRIMARY KEY` 的列索引；`scanTable` 增加对 `0x02`（Interior Index）与 `0x0a`（Leaf Index）页的解析以支持 `WITHOUT ROWID` 表。

### B12–B15 前端交互、闭环与 CI
- `AuditReleaseWorkspace.tsx`：拆分 `loading`（首次加载）与 `searching`（审计筛选），输入框做 180ms 防抖且不卸载；弹窗内提供可增删改的核查清单编辑器；删除接入 `useConfirmation`。
- `NetDiagWorkspace.tsx`：侧栏切换启用时，仅同步更新 `profiles` 与 `draft.enabled`（若为当前项），不覆盖右侧未保存内容；删除接入 `useConfirmation`。
- `ContainersWorkspace.tsx`：移除登记接入 `useConfirmation`。
- `CronJobsWorkspace.tsx`：运行中任务提供「停止」按钮调用 `stop-run` 并刷新状态。
- `EnvVaultWorkspace.tsx` + `ops-hub.mjs`：新增 `revisions` / `restore-revision` 动作（恢复历史版本前同样写入新快照与审计日志，且严格校验 `edit` 与 `reveal` 权限，掩码视图不泄露历史密钥明文）。
- `SessionDock.tsx`：按 `Esc` 时若无展开子面板，直接收起控制栏并归还焦点。
- `package.json` + `.github/workflows/build.yml`：新增 `test:ops` 并接入 CI `checks` 任务；`src/detection.ts` 补齐 `Redis 客户端`。

---

## 2. 阶段二：6 个高阶离线工具设计

1. **`binary-struct`（二进制结构解剖镜 · `编码与解析`）**
   - 形态：文件分析工具（`ext: 'file'`，支持上传/拖放任意二进制文件，同时支持直接粘贴 Hex 字符串运行，复用 `FileWorkbench`）。
   - 内置模板：`auto`（按魔数自动识别）、`elf`（ELF32/64 文件头）、`pe`（DOS + COFF + Optional Header）、`macho`（Mach-O 32/64 + Fat Universal Header）、`png`（Signature + IHDR + Chunk 树 + CRC32 校验）、`ipv4-tcp`（IPv4/TCP 报文头与标志位）、`modbus-rtu`（地址/功能码/寄存器/CRC16-Modbus 校验）、`redis-resp`、`custom`（用户提供 JSON 结构描述：`[{ name, type: "u8|u16be|u16le|u32be|u32le|i32le|f32le|bytes|ascii|bits", length?, bits? }]`）。
   - 输出：结构化字段表（偏移、长度、原始 Hex、解码值、含义/校验状态）+ 带偏移标注的 Hex/ASCII 转储视图（导出 CSV/文本）。

2. **`ddl-impact`（DDL 变更风险与锁表评估 · `代码与查询`）**
   - 形态：双输入文本工具（主输入：变更 SQL；辅输入 `second`：旧表 DDL，可选；选项 `dialect`: `mysql | postgresql | oracle | dm8 | kingbase | sqlite`）。
   - 能力：逐条解析 `ALTER TABLE / CREATE INDEX / DROP TABLE / TRUNCATE / RENAME / MODIFY / CHANGE` 等语句，基于各数据库真实锁算法（MySQL Online DDL `INSTANT/INPLACE/COPY`、PG `ACCESS EXCLUSIVE` vs `CONCURRENTLY`、Oracle/DM8/Kingbase 兼容性）输出风险等级（高危锁表/数据截断/中风险/安全）、原因、优化建议，并自动生成**可逆回滚 SQL 草案**与 **Mermaid ER 变更图定义**。

3. **`repro-anonymize`（保形脱敏与可逆复现 · `结构化数据`）**
   - 形态：双输入文本工具（`mode`: `anonymize` 保形脱敏 / `restore` 一键还原；`scope`: `auto | json | sql | log`；`namespace`: 命名空间种子；`second`: 反向映射字典 JSON，还原模式必填）。
   - 能力：
     - 自动识别并保形替换：SQL 表名/列名（`FROM/JOIN/INTO/UPDATE/TABLE` 后标识与限定列）、JSON 业务键/值、IPv4、域名/邮箱、手机号、身份证、UUID、中文姓名/实体词、大额数字（保留量级与小数位）；
     - 同一实体在全篇保持一致替名（保证 SQL 外键、JSON 嵌套、日志 Trace 关联不被破坏）；
     - 输出脱敏后的完整文本 + 附带可复制/保存的反向字典 JSON；切到 `restore` 模式把对方给的修复 SQL/回复与字典贴入即可一键还原真实名称。

4. **`state-rbac-verify`（状态机与权限策略验证 · `安全与标识`）**
   - 形态：文本工具（`mode`: `fsm` 状态机验证 / `rbac` 权限策略验证；`second`: 待模拟测试请求或补充事件列表）。
   - `fsm` 模式：支持 YAML/JSON 或简洁箭头语法（`draft -> pending: submit`），指定初始态与终态，用图搜索自动检出：**不可达状态、非终态死胡同、无法到达终态的环路、重复确定性冲突转移、未覆盖事件**，并输出详细检查表与 Mermaid `stateDiagram-v2` 源码。
   - `rbac` 模式：解析角色继承（`inherits`）与策略规则（`effect: allow/deny, role, resource, action, condition`），检测**Allow/Deny 冲突、被遮蔽的死规则、通配符越权风险、角色继承环路**，并针对 `second` 中的测试请求（如 `operator | orders:prod | delete`）逐条追踪命中规则与最终决策（显式拒绝优先）。

5. **`trace-stitch`（多源日志因果链路拼装 · `文本与匹配`）**
   - 形态：文本工具（选项 `traceId` 指定或自动选最丰富链路、`skewMs` 时钟偏移告警阈值）。
   - 能力：解析混合或分段（`--- service-a ---`）的 JSONL / Logfmt / 常见应用日志 / Nginx Access 日志，提取时间戳、服务名、`traceId/requestId`、span/parent、接口/动作、耗时与状态/级别；
   - 输出：按因果与时间排序的链路甘特明细表（含 ASCII 耗时条、占比 %、相对偏移 ms），自动标红**跨机时钟倒挂（子调用早于父调用）**、**重复重试风暴**、**缺失下游日志或异常中断点**。

6. **`vision-sim`（视觉无障碍与极端屏仿真 · `颜色与设计`）**
   - 形态：图片文件工具（加入 `imageTools` 走 `FileWorkbench`，支持拖拽/选择 PNG/JPEG/WebP/SVG、分界线拖动对比、缩放、下载 PNG）。
   - 能力：基于 Brettel/Viénot 线性 sRGB 生理视觉矩阵（在 sRGB → Linear RGB → 变换矩阵 → sRGB 下精确计算，避免 gamma 失真），支持：
     - `deuteranopia`（绿色盲）、`protanopia`（红色盲）、`tritanopia`（蓝黄色盲）、`achromatopsia`（全色盲灰度）；
     - `low-vision`（低视力高斯模糊）、`sunlight`（强光低对比度反光屏）；
     - `heatmap`（**色盲信息丢失热图**：计算原图色度差与模拟图色度差的坍塌程度，高亮“仅靠红绿区分导致色盲不可分辨”的隐患区域并统计风险像素占比）。

---

## 3. 阶段三：4 个新共享工作台设计

统一通过 `devkit:ops`（桌面端）与 `/api/<module>/<action>`（局域网共享网页）接入，权限默认全关、显式按项开启，审计日志自动记录变更与敏感触发操作，四平台均可用。

### W01 `traffic-proxy`（流量时光机与故障代理 · 分组 `api-data`）
- **共享权限**：`enabled`、`edit`（管理目标配置与混沌规则、转存 Mock）、`control`（启停代理监听、清空抓包缓冲）
- **后端 `server/traffic-proxy.mjs`**：
  - 管理监听配置（`listenHost` 默认 `127.0.0.1` 或可选 `0.0.0.0` 供局域网设备接入、`port`、默认上游 `targetOrigin`、最大抓包缓冲 `200` 条）。
  - 混沌故障规则：`{ id, name, enabled, pathPattern, methods, rate(0-100), kind: 'delay' | 'status' | 'throttle' | 'reset' | 'patch-json', delayMs, jitterMs, statusCode, responseBody, throttleKbps, jsonPatch }`。
  - 真实 HTTP/HTTPS 反向代理引擎（支持流式转发、限速节流、延迟抖动、随机故障注入、TCP Reset 断流、JSON 响应字段热改写），全程记录请求/响应头、正文预览（上限 64KB）、分阶段耗时及命中的混沌规则。
  - 动作：`get`、`save-config`、`start`、`stop`、`upsert-rule`、`remove-rule`、`clear`、`export-har`（生成标准 HAR 1.2 JSON）、`save-to-mock`（写入 Mock 规则或返回 Mock 模板）。
- **前端 `src/TrafficProxyWorkspace.tsx`**：复用 Bento 摘要条、SegmentedControl（实时流量 / 混沌规则 / 接入指引）、左侧请求列表+右侧详情（Header/Body/时序/一键复制 cURL / 导出 HAR / 转存 Mock），支持窄屏 `useDirectoryDetail`。

### W02 `incident-blackbox`（故障黑匣子与事件复盘 · 分组 `ops`）
- **共享权限**：`enabled`、`capture`（触发一键现场快照采集）、`edit`（编辑根因/时间轴标注、调整时钟偏移、删除快照、写入知识库）
- **后端 `server/incident-blackbox.mjs`**：
  - 注入现有只读管理器引用：`{ jar, nginx, monitor, logs, containers, opsHub, git, projects, knowledge }`。
  - 一键 `capture` 并发采集：服务实例状态与最近日志尾（经 `redactLogResult` 脱敏）、Nginx 实例与错误日志尾、监控当前状态与故障事件、本机容器列表、监听端口快照、EnvVault 仅保留键名与更新信息（绝不采集明文密钥）、Git 仓库当前分支/脏状态。
  - 统一时间轴聚合器：将所有带时间戳的事件归一排序，支持为每个来源配置 `clockOffsetMs`（时钟偏移校准），支持团队添加根因/排查批注（`annotations`）。
  - 动作：`get`、`capture`、`detail`、`annotate`、`update-meta`（标题/严重级/根因/时钟偏移）、`remove`、`export-markdown`、`export-bundle`（打包脱敏 JSON/ZIP 下载）、`save-to-knowledge`（一键写入团队知识库）。
- **前端 `src/IncidentBlackboxWorkspace.tsx`**：快照目录 + 统一事件时间线 + 多模块现场状态分栏（服务/监控/端口/容器/Git）+ 协作标注 + 一键导出复盘报告/写入知识库。

### W03 `protocol-lab`（协议工坊 · 分组 `api-data`）
- **共享权限**：`enabled`、`edit`（管理端点档案、二进制帧解码模板、自动应答 Mock 规则）、`connect`（建立/断开实时连接并发送数据）
- **后端 `server/protocol-lab.mjs`**：
  - 支持协议：`ws`（Node 24 原生 WebSocket）、`sse`（HTTP `text/event-stream` 流）、`tcp-client`、`tcp-server`（本地 TCP 模拟服务端，支持多客户端接入）、`udp`、`serial`（动态加载 `@serialport/stream` + `@serialport/bindings-cpp`，缺少原生权限或串口设备时给出四平台清晰提示）。
  - 声明式二进制帧解码器：复用统一位域/字节解析逻辑，支持 `u8/u16be/u16le/u32be/u32le/i16be/i32le/f32le/ascii/hex/crc16-modbus`，对每条收发帧即时解析字段。
  - 自动应答规则（Non-HTTP Mock）：当接收帧命中 hex/文本/正则规则时，按设定延迟自动回复指定 hex/文本载荷。
  - 每个端点维护有界帧环形缓冲（最新 300 条 TX/RX），LAN 访客可实时轮询围观。
  - 动作：`get`、`save-profile`、`remove-profile`、`save-spec`、`remove-spec`、`list-serial-ports`、`connect`、`disconnect`、`send`、`clear-frames`、`frames`。
- **前端 `src/ProtocolLabWorkspace.tsx`**：左侧端点/协议档案 + 右侧实时收发流（Text/Hex 双视图 + 自动解码字段展板）+ 自动应答规则 + 发送区（支持 Hex/Text/定时连发）。

### W04 `fleet-radar`（多机环境漂移雷达 · 分组 `ops`）
- **共享权限**：`enabled`、`edit`（管理对比方案与关注目录/环境变量键）、`scan`（执行实时本机+多 SSH 主机基线采集）
- **后端 `server/fleet-radar.mjs`**：
  - **四平台本机采集器**（Windows PowerShell/Node、Linux amd64/ARM64、macOS ARM64）+ **SSH 远程采集器**（复用 `lan` 已保存 SSH 档案，通过只读探测脚本采集）：
    - 系统与内核（OS、架构、内核版本、Linux `ldd --version` glibc 版本）
    - 主机 UTC 时间戳（自动计算相对基准机的时钟偏移秒数）
    - 运行时版本（`node`、`java`、`python3/python`、`nginx`、`docker/podman`、`git`）
    - 系统资源限制（CPU 核数、内存总量、根分区磁盘占用、POSIX `ulimit -n`）
    - 关注环境变量键（敏感键名自动掩码，仅对比是否配置与指纹哈希）
    - 关注目录关键文件 SHA-256 指纹（可选，最多 200 文件）
  - **横向漂移矩阵引擎**：任选一台机器作为基准（Reference），逐维度标出 `一致` / `漂移` / `缺失` / `告警`（如时钟偏移 > 5s、磁盘 > 85%、ulimit < 4096）。
  - 动作：`get`、`hosts`（列出本机 + 已保存 SSH 主机）、`save-profile`、`remove-profile`、`scan`、`export-report`（Markdown/CSV 离线巡检报告）。
- **前端 `src/FleetRadarWorkspace.tsx`**：方案管理 + 多机勾选扫描 + 横向漂移矩阵对比表（支持仅看漂移项筛选、切换基准主机、导出验收报告）。

---

## 四、命名专业化规范（阶段五，16 项已批准）

保留所有内部 `id`、路由及配置目录路径不变，确保已有配置、置顶、收藏和共享授权完全兼容；旧称保留在 `aliases` / `detection.ts` 搜索词中。

| 类型 | 内部 ID | 原名称 | 新名称 |
| --- | --- | --- | --- |
| 新增栏目 | `traffic-proxy` | 流量时光机与故障代理 | HTTP 代理与故障注入 |
| 新增栏目 | `incident-blackbox` | 故障黑匣子与事件复盘 | 故障快照与复盘 |
| 新增栏目 | `protocol-lab` | 协议工坊（WS/TCP/UDP/串口） | 网络与串口协议调试 |
| 新增栏目 | `fleet-radar` | 多机环境漂移雷达 | 多机环境基线比对 |
| 新增工具 | `binary-struct` | 二进制结构解剖镜 | 二进制结构解析 |
| 新增工具 | `repro-anonymize` | 保形脱敏与可逆复现 | SQL/JSON 可逆保形脱敏 |
| 新增工具 | `trace-stitch` | 多源日志因果链路拼装 | 多源日志调用链分析 |
| 新增工具 | `vision-sim` | 视觉无障碍与极端屏仿真 | 色盲与视觉无障碍模拟 |
| 原有栏目 | `relay` | 跨网互联 | 跨网路由与隧道 |
| 原有栏目 | `lan-hosts` | 局域网主机 | 远程主机与终端 |
| 原有栏目 | `net-diag` | 网络与本机环境诊断 | Hosts 与端口进程管理 |
| 原有工具 | `har-waterfall` | HAR 请求瀑布 | HAR 请求耗时分析 |
| 原有工具 | `pseudonym` | 稳定替名脱敏 | 字段一致性脱敏 |
| 原有工具 | `invisible` | 隐形字符定位 | 不可见字符检测 |
| 原有工具 | `http-raw` | HTTP 原始报文 / Multipart / SSE 拆解器 | HTTP 原始报文解析 |
| 原有工具 | `sql-dialect` | 国产/多数据库 SQL 方言对照转换 | 多数据库 SQL 方言转换 |

---

## 五、设置页内置「使用说明」设计（阶段六）

- **入口**：
  - 桌面端：`偏好设置` 顶部目录新增「使用说明」，页面内新增「使用说明」分组（提供主按钮「打开使用说明」及 4 个共享分组 + 本地工具占位快捷入口），点击打开独立宽弹窗 `UserGuideModal`（通过 `React.lazy` 懒加载，不影响主包首屏体积）。
  - 共享网页：`外观` 下拉菜单中「关于 DevKit」上方新增「使用说明」入口，复用同一套 `UserGuideModal`。
- **内容结构**：
  - 顶部 `SegmentedControl` 切换「共享栏目使用说明（27）」与「本地工具使用说明（占位）」。
  - **共享栏目使用说明**：左侧支持按 4 大语义分组（`sharedModuleGroups`）筛选与关键词即时搜索；右侧独立滚动展示每个栏目的：一句话定位与适用场景、前置条件与四平台支持、详细操作步骤、典型接入/实战方案（含代码示例）、权限与数据存储、常见问题与注意事项；提供「前往此栏目」快捷跳转（共享网页仅对已授权栏目展示）。
  - **重点专项**：`traffic-proxy`（HTTP 代理与故障注入）通用化详写两大主流接入方案：
    1. **方案一：精准代理单个后端服务（推荐，保留 HMR 热更新与纯净抓包）**——给出 Vite `server.proxy`、Webpack DevServer、`.env` / 客户端 BaseURL、Nginx `proxy_pass` 等通用配置方式。
    2. **方案二：零改代码套在本地前端开发服务器外层（一次接管多微服务转发）**——说明如何将上游指向前端开发服务器实际监听地址（区分 `127.0.0.1` 与局域网 IP）、浏览器改访代理地址、按路径过滤静态资源以及 HMR WebSocket 限制。
    3. 详解 5 种混沌故障规则、cURL 复制、HAR 导出与一键转存 Mock。
  - **本地工具使用说明（占位）**：明确标注后续补充，同时动态列出 7 个分类与 114 个工具数量，并指引使用总览识别、`Ctrl/Cmd + K` 搜索和内置示例。
- **响应式与交互**：桌面端左右分栏各自独立滚动；窄屏（`<= 900px`）采用目录 ↔ 详情切换，详情顶部提供返回按钮并保留筛选与滚动位置。
