# v1.2 前后端工具

本组 12 个工具在本地 Worker 处理输入，不执行用户代码，也不向外发送输入内容。任务、搜索、文件导入、结果复制与导出、工作区保存与恢复由主程序提供。

基础 SQL 格式化、ZIP 目录对比和服务管理可直接使用。其他分析与格式化工具的适用范围见[插件目录](https://github.com/suyh1/DevKit-Plugins)。

在支持插件接口 3 的新版桌面端，打开「代码与查询 → 前端代码格式化」，粘贴源码或导入文件，选好语言、缩进和引号偏好。首次使用时按提示安装或启用[前端代码格式化插件](https://github.com/suyh1/DevKit-Plugins/tree/main/plugins/code-format)，返回原任务后点击「格式化代码」。也可以在侧栏「官方插件」中选择[离线安装](workspace-sharing.md#从离线文件夹安装)。停用后仍可编辑源码、查看已有结果，使用基础文本工具和 JSON 格式化。DevKit 3.5.0 已内置前端代码格式化。

| 工具 | 输入与选项 | 输出与边界 |
| --- | --- | --- |
| 插件工具 | 参数和示例由已启用的插件提供 | 使用限制和结果说明随插件版本更新 |
| JSON 路径提取 | `$.users[*].name`、`$["a.b"][0]` | 始终返回匹配数组，无匹配为 `[]`；保留大整数、数字原文；支持字段、索引、通配符，不支持递归/过滤表达式 |
| JSON Schema 生成与校验 | JSON 样本，可另外提供 Draft 2020-12 Schema | 校验列出失败字段路径，动态引用及超出安全范围的整数单独提示。推断时合并全部数组样本，缺失字段不列入 required，混合类型 anyOf；不推断格式、枚举、业务上下限 |
| Query 参数转换 | 参数串（可带 `?`）或 JSON 字符串对象 | 重复参数为数组；`+` 解码为空格；保留空字符串；不接受完整 URL，不进行类型推断 |
| HTTP 请求代码生成 | JSON：`url`、可选 `method` / `headers` / `body` | Fetch、Axios、POSIX shell cURL；仅 HTTP(S)，拒绝 GET/HEAD 请求体；结构化 body 保留 JSON 数字原文并作为字符串发送，缺少 Content-Type 时补 application/json，用户已有值优先；Axios 需在目标项目安装 |
| Cron 表达式预览 | `*/15 9-18 * * 1-5`；可设带时区 ISO 起始时间与 1–50 次 | UTC 时间列表，严格晚于起始时间；最多搜索 4 年，数量不足时 complete=false；五字段数字 Unix Cron，支持列表/范围/步长，日期与星期规则见工具提示 |
| .env ↔ JSON | 按键比较或转换平面字符串对象；支持 export、单/双引号、注释 | 不展开 `${VAR}` 或 `$(command)`；不支持多行引号，拒绝重复变量；双引号采用 JSON 转义规则，单引号为字面量 |
| Properties ↔ JSON | 平面字符串对象，Java Properties 字符文本 | 支持 `=`、`:`、空白分隔与续行；`\uXXXX`、常用控制字符及键转义；拒绝重复键；输出非 ASCII 字符为 Unicode 转义 |
| HMAC 签名 | 文本、UTF-8 密钥、SHA-256/384/512 | HEX 或 Base64；密钥默认空，必须主动输入；密码框展示；默认不导出工作区，勾选敏感任务后会明文保存 |
| Unicode 转义 | 文本或 `\uXXXX` / `\u{1F600}` | UTF-16 转义、代理对及码点解码；不使用 eval、不执行脚本 |
| CSS 单位换算 | 逐行数值（可带输入单位）；字体基准、视口宽度 | px/rem/em/vw，8 位小数；em 使用用户给定字体基准；不解析 calc 或整份 CSS |
| HTTP 状态码速查 | 状态码、英文名称、中文关键词；空输入列出常用项 | 常用状态码 JSON；属于固定离线参考库，不覆盖所有扩展码 |

JSON 提取和 Schema 推断使用保留原文的结构模型，输入最多 300,000 字符、8,000 节点与 100 层嵌套。其余工具遵循工作台 2,000,000 字符输入、4,000,000 字符输出和 10 秒 Worker 时限，可主动取消。

“示例”会随转换方向/语言/单位调整。HMAC 示例只填充消息，密钥需要单独填写。新工具的 JSON 结果支持结构预览；请求代码、配置文件与格式化结果按相应扩展名保存。

## 请求配置示例

```json
{
  "method": "POST",
  "url": "https://example.com/api/users",
  "headers": { "Content-Type": "application/json" },
  "body": { "name": "张三" }
}
```

cURL 输出采用 POSIX shell 引号规则。在 Windows 请使用相应 shell，或生成 Fetch/Axios 代码。工具本身不调用这些命令。

method/URL 表单编辑只替换对应的 JSON 值，body 中的大整数、指数、小数尾零和重复字段不变，预览也保留原文。请求配置和 headers 的顶层重复字段、Query / .env / Properties 编码输入中的重复 JSON 键会报错，避免最后一个值静默覆盖前面的值。以上结构化编辑/编码最多 2,000,000 字符、100,000 节点、100 层，超过时保留可编辑原文并给出错误。

## 依据

- [Prettier standalone/Worker API](https://prettier.io/docs/browser) 由独立插件提供，随插件安装，格式化时无需联网。
- [Unix crontab 字段与日期规则](https://man7.org/linux/man-pages/man5/crontab.5.html)：仅实现工具说明中的数字子集。
- [Java Properties 文本语法](https://docs.oracle.com/en/java/javase/17/docs/api/java.base/java/util/Properties.html)：处理字符文本，不读取 ISO-8859-1 二进制文件。
- [IANA HTTP 状态码登记表](https://www.iana.org/assignments/http-status-codes)：常用状态码名称参考；离线库随应用版本更新。

## 多架构交付

在具备 Node.js 24 的对应平台运行 `npm ci` 后，Windows x64 使用 `npm run bundle:windows`，Linux amd64 使用 `npm run bundle:linux`，Linux ARM64 使用 `npm run bundle:linux:arm64`，macOS Apple Silicon 使用 `npm run bundle:macos:arm64`。Linux 和独立服务打包还需要 Python 3.10+，可用 `DEVKIT_PYTHON` 指定路径。四个平台的安装包汇总到 `artifacts/release-版本号/`，同时生成 `SHA256SUMS` 与 `release.json`。

Linux 的两种架构均从同一份已验 Electron 运行目录生成 DEB 和 RPM。RPM 采用原生依赖生成与 ELF 逐文件核对，CI 在隔离容器断网安装并检验用户数据保留。Windows NSIS 使用内置 7z（默认等级 5）。Linux DEB 的控制归档保留 gzip，数据归档使用 XZ 预设 3，验证器同时支持旧版 gzip。macOS 先裁剪语言资源再签名，使用 UDZO 和 zlib 等级 6。保留简体中文、繁体中文与英语资源，其他语言的 Chromium 提示可能回退到英语。裁剪仅针对打包副本，配置目录和插件库不参与打包。

桌面与独立服务通过 `scripts/server-runtime-files.json` 共用 ZIP 依赖文件清单。升级依赖时核对入口、编解码文件和许可证，并运行 `npm run test:release`。构建会检查语言资源和文档，原生运行器从已安装或挂载的应用内读取测试配置 ZIP 并恢复到临时目录。切换安装包压缩方式后可手动运行构建工作流，在日志中查看每个安装包的字节数。`actions/upload-artifact` 的压缩设置只影响构建产物传输。

GitHub 提交旁的检查状态来自 `.github/workflows/build.yml`。公共检查在单个运行器执行一轮。版本变更推送到 main 时即准备全部平台产物。需要完整的 Electron 窗口和平台回归时，手动运行工作流并启用 `full_regression`。Windows runner 的临时目录可能使用 `RUNNER~1` 等 8.3 别名，Nginx 测试夹具通过 `realpath` 与管理器的规范路径保持一致。未配置测试用 nginx 时，桌面回归仍覆盖编辑与无运行结果的操作区；设置 `DEVKIT_NGINX_TEST_EXECUTABLE` 可进一步验证真实运行及执行反馈。

准备构建保留 14 天，标签工作流重新制作的临时件保留 3 天，界面检查截图保留 7 天。已公开的稳定版本和 Git 标签长期保留。生成说明时按版本倒序定向验证更早的可达标签。草稿、未发布和预发布标签跳过，限流或网络异常时停止。校验草稿中的五个包与 SHA256SUMS、PROJECT-SERVER-SHA256SUMS、release.json、project-server.json、project-server-verification.json 的名称、长度和摘要，再公开并回读。重试仅补齐或修复本标签草稿，遇到未知文件或已公开内容不符则停止。构建过期时在相同提交重新构建并完成同样的校验。

本机先用 `npm run clean:artifacts -- --dry-run` 检查回收清单。同版本备份的安装包、独立服务、配套构建凭据及文档都与汇总目录一致时方可去重。旧版系统没有自动恢复远端已回收插件包的能力，需要离线长期保存时请备份完整签名介质。

正式发行由 GitHub Actions 完成。推送与 `package.json` 一致的附注版本标签后，工作流汇总该版本的桌面安装包和 Node.js 24 独立服务 ZIP，核对构建凭据和 SHA-256，再上传并公开 [GitHub Release](https://github.com/suyh1/DevKit/releases)。Windows NSIS 构建继续使用 `publish: 'never'`，发布凭据仅提供给 Actions 的发布任务。

**发行耗时目标为 5 分钟以内**，从标签工作流的 `created_at` 计到 Release 的 `published_at`。升版提交准备产物的耗时另计。等升版提交的 **Build and release DevKit** 成功，再将附注版本标签推送到同一提交。若版本号已经更新、发布前又追加了修改，可以在最终的 main 提交上手动运行一次工作流来准备产物。

标签只接受来自本仓库 main、同一提交、同一成功构建的前端、全部预定的桌面安装包和独立服务 ZIP。缺件、过期或查询失败会走标签的完整打包流程。无论哪条路径，标签上的自动检查、桌面构建凭据比对、安装包和服务 ZIP 的 SHA-256 校验通过后才会公开 Release。

仅 4.2.4 因两种 macOS 构建机均未分配而跳过 DMG。该版本需要 Windows x64、两种架构各自的 DEB 和 RPM 共五个桌面安装包。其他版本仍要求六个。工作流调度、产物复用、汇总和发布共用 `scripts/release-targets.mjs` 中的发行目标。

对于包含 DMG 的版本，Apple Silicon runner 排队过久时，可在目标提交上手动运行工作流并勾选 `macos_packaging_on_intel`。Intel macOS runner 仍会生成 ARM64 DMG，并验证应用架构、临时签名和磁盘镜像。开启 `full_regression` 后，macOS 作业会在 Apple Silicon runner 上运行。

3.1.4 从标签到可下载耗时 8 分 22 秒。关键路径依次为前端准备 30 秒、macOS 运行器排队 5 分 02 秒、macOS 任务执行 1 分 15 秒、汇总及公开 1 分 35 秒。DMG 制作本身是 34 秒，Windows 和两种 Linux 架构均在 macOS 开始前完成。排查同类问题时，用各 job 的 `started_at - created_at` 计算排队，用打包步骤起止时间计算制作时间；并行任务不能相加。[3.1.4 工作流](https://github.com/suyh1/DevKit/actions/runs/47402940784)

3.1.5 正式发布实测：升版准备 2 分 23 秒，准备完成至标签触发间隔 14 秒，标签触发至公开下载 2 分 09 秒。包含准备阶段在内共 4 分 46 秒。五个包各自通过下载检查，GitHub 资产 SHA-256 与两份校验清单逐一匹配。[准备记录](https://github.com/suyh1/DevKit/actions/runs/47406116072) · [标签工作流](https://github.com/suyh1/DevKit/actions/runs/47406578291) · [正式下载](https://github.com/suyh1/DevKit/releases/tag/3.1.5)

若下载暂时失败，可完成相应的独立打包命令后执行 `node scripts/package-all.mjs --collect-only` 汇总已生成的当前版本文件。该选项不重新编译，请先确认该版本所需的桌面包均来自当前源码。任一必需文件缺失仍会报错。

Windows 使用安装包或完整 `artifacts/desktop-runtime/DevKit-win32-x64/` 解压目录，不能单独拷贝 exe。Linux 包已包含 Chromium，无需系统 WebKitGTK；真实麒麟安装和启动仍需在目标机验证。参见 [麒麟离线安装](kylin-offline-install.md)。

## 数据检查与导出

SQLite 查看器使用离线只读查询生成预览和 CSV。生成列、追加的默认值以及无行号表按 SQLite 的查询结果排列。筛选在读取范围内生效，请留意结果中的扫描限制。

### RPM 发行验收

两种架构分别使用 Linux 原生运行器。`scripts/test-rpm-install.sh` 仅在临时 Rocky 8 和 9 容器内验证软件包。准备镜像可联网，安装、冲突、重装、移除和数据保留测试均在断网容器中运行。完整 OS 认证还需在目标系统核对沙箱、截图、插件和上一版升级与恢复，不能只凭容器通过而宣称兼容。

RPM 使用[固定的构建清单、Rust 与 Zig](kylin-offline-install.md#构建与发布检查)，从 npm 对应上游源码单独编译 XCap。DEB 和 RPM 分开生成 ASAR 和核对原生模块，复用同一份前端。所有 RPM 构建和发布环节都拒绝 GLIBC 需求超过 2.28 的文件。安装机保留自己的 glibc 和沙箱。版本号、标签、实机验证和发布仍按原流程审批。
