<!-- README.md 由 scripts/update-readme.mjs 生成。请修改本模板，不要直接编辑根目录 README。 -->
# DevKit · 开发者工具箱

**v3.1.3-rust.3** · suyh1 · [suyhem@163.com](mailto:suyhem@163.com) · [PolyForm-Noncommercial-1.0.0 许可证](LICENSE)。个人学习等非商业用途可按许可证使用；商业用途需另行取得授权。此前按 MIT 发布的代码仍适用原授权。

| 我想做什么？ | 使用哪个入口？ |
| --- | --- |
| 在本机使用离线开发工具与共享栏目（49 款离线工具 + 23 个原生共享栏目，含代码高亮、双栏对比、正则、颜色 6 工具、文件分析与经纬度/可视化） | **原生 Rust 桌面工作台**。打开对应系统的原生程序；从源码可用下方启动脚本。 |
| 在浏览器中访问项目中心、快传或已授权的共享栏目 | **独立项目中心服务**。在主机上启动 Node.js 24+ 服务，访客通过浏览器登录，不需安装桌面程序。 |

**桌面启动路径已不再使用 Electron**，也不会回退到旧桌面或自动启动网页服务。安装原生桌面不等于安装项目中心。旧版完整工具库、托盘、原生文件桥接、桌面发布面板和已有项目数据均不能据此视作已迁移；[迁移清单](https://github.com/suyh1/DevKit/blob/rust-build/rust/MAP.md)区分了功能、真实交互、像素和安装验证。

桌面从总览启动，底部状态栏显示当前任务数。点击工具打开任务，使用任务栏的加号可为同一工具另开一份草稿。搜索时可用方向键选择，Enter 打开，Shift+Enter 新建任务。工具栏可导入文本、保存结果，以及保存和恢复支持的文本任务。较大的文本任务在后台运行，状态栏提示处理进度。较长结果可分页查看，复制与导出保留完整内容。主题、密度和收藏保存在本机。升版时保持 `package.json` 与 `rust/native-workbench/Cargo.toml` 的版本相同；打包入口会检验这一点。

## 启动原生桌面

使用已发布的原生包时，先核对同一版本 `release.json` 中的 `runtime` 为 `devkit-native-workbench`，再按 `SHA256SUMS` 核对相应文件。Windows x64 运行 `.exe` 安装包，Linux 按架构安装 `.deb` 后运行 `/usr/bin/devkit`，macOS ARM64 打开 `.dmg` 并将 `DevKit.app` 复制到“应用程序”。历史发行物可能沿用相同文件名，不要用它们来验证这次迁移。

从源码运行则在仓库根目录执行本机对应的命令：

| 系统 | 启动 | 无窗口自检 |
| --- | --- | --- |
| Windows x64 | `.\start-preview.cmd` | `.\start-preview.cmd --self-check` |
| Linux amd64 / ARM64 | `./start-preview-linux.sh` | `./start-preview-linux.sh --self-check` |
| macOS Apple Silicon | `./start-preview-mac.command` | `./start-preview-mac.command --self-check` |

脚本用 Cargo 以 release 优化模式按 `rust/native-workbench/Cargo.lock` 构建并启动。源码构建需本机 Rust 工具链、链接器和构建依赖（包括供 Stylo 生成样式表的 Python 3）；首次需取得锁定的依赖。**安装包用户不需要 Cargo、Node.js 或 Python 来运行原生窗口。** `npm run dev`、`npm run preview`、`npm run desktop` 也都启动同一个 Rust 入口，不是浏览器命令。

例如在「进制转换」选择十六进制输入、十进制输出，输入 `FF` 并按 Enter，应得 `255`。输入新的非法值后，页面提示错误，并保留上次的结果供对照。还可切换至 Base64、URL 或 Unicode 工具处理文本。`npm run test:desktop` 运行原生控件自检；通过它不能证明整窗逐像素相同，也不能代替真实系统上的安装、中文输入法和窗口交互验收。

## 在浏览器中使用项目中心

从对应版本的发行附件选择 `DevKit_ProjectCenter_3.1.3-rust.3_node24.zip`，在服务主机解压并准备 Node.js 24+。保留 ZIP 目录结构，**无需 `npm install`**。在解压根目录启动；首次选择至少一个栏目并配置专用口令（至少 8 位）。以下示例仅在本机开放项目中心：

```powershell
# Windows PowerShell
$env:HOST='127.0.0.1'
$env:DEVKIT_PROJECT_PASSWORD='替换为你自己的独立口令'
$env:DEVKIT_SHARE_PROJECTS='true'
node server/start.mjs
```

```sh
# Linux / macOS
HOST=127.0.0.1 DEVKIT_PROJECT_PASSWORD='替换为你自己的独立口令' \
  DEVKIT_SHARE_PROJECTS=true node server/start.mjs
```

打开终端报告的地址（本例通常是 `http://127.0.0.1:8765/`）。部署到局域网时，明确选择监听地址；省略 `HOST` 时默认监听 `0.0.0.0`。访客使用主机的实际地址，不使用 `0.0.0.0`。按需配置 TLS、防火墙、栏目和访客权限；编辑、执行、检测是不同授权。某些操作会访问主机自己的文件、进程或网络，不是在访客设备上执行。

服务默认写入与 `server/` 同级的 `configs/`；可用 `DEVKIT_PROJECT_DATA` 指定专用目录。停服后再备份或迁移整目录，妥善保管口令、密钥和明文业务数据。原生桌面不管理该目录，不要用旧桌面的安装路径覆盖它。详见[项目中心部署与备份](docs/project-center.md)、[共享服务权限](docs/workspace-sharing.md)和[浏览器使用说明](docs/portal-browser.md)。

从源码运行服务，使用 Node.js 24、`npm ci`、`npm run build`，设置同样的环境变量后运行 `npm run serve:projects`。`npm run dev:portal` 和（构建后的）`npm run preview:portal` 只打开浏览器前端，不提供登录或授权 API。另有开发用只读 Rust 门户 `cargo run --locked --manifest-path rust/app/Cargo.toml -- --portal-preview dist`，用于检查已构建的公开资源，不是完整服务的替代品。

## 开发与打包

桌面安装包从匹配系统和架构的 Rust 工具链按锁文件编译，不把 `dist/`、Node 或浏览器运行时装进桌面。打包脚本本身使用 Node.js 24 和仓库的 npm 依赖生成 README；Windows 还需 MSVC 和 NSIS，Linux 需 `dpkg-dev` 等本机依赖，macOS 需 `codesign`、`hdiutil`。制作独立服务 ZIP 需先构建前端，并准备 Python 3（`DEVKIT_PYTHON` 可指定路径）及远端助手所需的 Node 归档。

| 目标 | 命令 | 输出 |
| --- | --- | --- |
| Windows x64 安装包 | `npm run bundle:windows` | `artifacts/windows-x64/DevKit_3.1.3-rust.3_x64-setup.exe` |
| Linux amd64 安装包 | `npm run bundle:linux` | `artifacts/linux-x64/DevKit_3.1.3-rust.3-1_amd64.deb` |
| Linux ARM64 安装包 | `npm run bundle:linux:arm64` | `artifacts/linux-arm64/DevKit_3.1.3-rust.3-1_arm64.deb` |
| macOS Apple Silicon (ARM64) 安装包 | `npm run bundle:macos:arm64` | `artifacts/macos-arm64/DevKit_3.1.3-rust.3_arm64.dmg` |
| 麒麟 ARM64（命令别名） | `npm run bundle:kylin` | `同 Linux ARM64` |
| 本机原生安装包 | `npm run bundle:host` | `同上方本机对应目标` |
| 多平台安装包合集 | `npm run bundle:all` | `artifacts/release-3.1.3-rust.3/` |
| 独立项目中心服务 | `npm run bundle:project-server` | `artifacts/release-3.1.3-rust.3/DevKit_ProjectCenter_3.1.3-rust.3_node24.zip` |

- **单平台：** `bundle:host` 在当前支持的主机上制作同一种安装包，不生成解压版。脚本检查安装/解包/挂载后的文件清单及可执行文件摘要，再用空 `PATH` 运行 `--self-check`。macOS 应用使用 ad-hoc 签名，不是 Developer ID 签名或 Apple 公证。麒麟 V10 的图形库、glibc 与实际启动需在目标机确认，见[麒麟离线安装说明](docs/kylin-offline-install.md)。
- **汇总：** `npm run bundle:all` 只汇总四个平台已经构建的当前版本安装包及其 `.build.json`。缺少目标或源码指纹、架构、大小、摘要不符会失败；不会在一台机器上跨平台补建。汇总目录含 `SHA256SUMS` 和 `release.json`，可运行 `npm run verify:release` 复核。服务 ZIP 另行制作、另有 `PROJECT-SERVER-SHA256SUMS`。
- **文档：** 打包与汇总前生成 README，失败即停止。原生安装包内附 README、许可证与第三方声明；专题指南随发行合集目录和独立服务 ZIP 提供。已安装程序旁没有 `docs/` 时可在同版本仓库查阅。清理历史产物前可先运行 `npm run clean:artifacts -- --dry-run`。
- **发布：** [Actions 工作流](https://github.com/suyh1/DevKit/actions/workflows/build.yml)分别构建四个平台；`full_regression` 用于附加独立服务检查，不启动旧桌面。标签须匹配 `package.json` 版本，并维护 `docs/releases/<版本号>.md`。`X.Y.Z-rust.N` 按预发布处理。实际可下载版本和附件以 [GitHub Releases](https://github.com/suyh1/DevKit/releases) 为准，旧版同名格式并不证明内含原生工作台。

## 网页源码目录与迁移对照

以下清单来自保留的 TypeScript 工作台注册表：**7 类、108 个离线工具**，其任务模型最多 12 个任务。清单用于维护源码和逐项对照 **3.1.2**；不是原生安装包的功能列表，也不代表项目中心服务向访客开放这些离线工具。桌面的实际四个工具见上文，门户中可见的栏目取决于主机授权。

### 结构化数据（23）

整理数据与配置文件

| 工具 | 功能 |
| --- | --- |
| 双表业务键对账 | 按组合键比较 CSV 或 TSV，列出重复键、单侧记录及具体字段变更。 |
| CSV 数据体检 | 定位缺失值、重复记录及列数异常，逐项核对原始记录。 |
| 分类数据透视 | 按一列或多列分组，统计数量、合计、均值和极值，导出透视表。 |
| JSON 字段映射 | 用目标路径到来源路径的映射重组对象，支持记录数组及 [] 数组投影。 |
| 稳定替名脱敏 | 选择 CSV 列或 JSON 字段路径，用指定命名空间生成一致替名，保留空值。 |
| 多语言资源校对 | 按字段路径比较语言包，检查缺失键、值类型和 ICU 消息参数。 |
| Spring 配置覆盖溯源 | 逐键展示基础配置、Profile、环境变量和最终值，标注未解析占位符。 |
| Excel 工作簿检查 | 浏览工作表和隐藏状态，检查合并区域及公式缓存，导出 CSV。 |
| Parquet 数据查看 | 离线读取列类型与行数据，选择字段并导出 CSV。 |
| ZIP 清单与比较 | 读取中央目录，比较文件 CRC、路径和体积变化，不落盘解压。 |
| SQLite 数据库离线查看器 | 纯本地解析 SQLite 3 数据库的表结构、索引、DDL 与分页数据，支持按关键词筛选并导出 CSV。 |
| JSON 格式化 | 格式化、压缩与校验 JSON，支持 JSON 文档与带转义的字符串互转。可生成并预演 RFC 6902 补丁。 |
| JSON ↔ YAML | 转换配置文件，保留大整数，检测重复键与不兼容的 YAML 值。也支持 YAML 与 TOML 转换和不兼容值检查。 |
| XML 格式化 | 格式化或压缩 XML，保留注释、CDATA 与 xml:space。拒绝 DTD / ENTITY；不执行内容，不校验 XSD。 |
| CSV 转 JSON | 导入 CSV / TSV，支持表头、引号内换行与可选类型推断。 |
| JSON 转 CSV | 合并对象数组的所有列，支持 CSV / TSV 和表格公式转义。 |
| JSON 路径提取 | 支持 $.field、[0]、["字段"] 与 [*]，始终输出匹配值数组，保留数字原文。不是完整 JSONPath；最多 300,000 字符、8,000 节点。 |
| JSON Schema 生成与校验 | 从样本推断 Draft 2020-12 Schema，或独立校验样本，列出字段路径与错误原因。样本推断不代表完整业务约束；最多 300,000 字符、8,000 节点。 |
| 批量 Mock 数据 | 从 JSON 示例或常用 Schema 子集生成 1–1,000 份中文测试数据，支持字段规则、固定随机种子和 JSON/CSV 导出。纯本地生成，不是完整 Schema 校验器；规则优先于样本/Schema，最多 100,000 节点、20 层。 |
| .env ↔ JSON | 支持按键比较两份配置、逐项查看值及平面字符串配置互转，支持 export、引号和注释；双引号支持 \n、\r、\t、\"、\\，不展开变量、不执行命令。拒绝重复键及多行引号。 |
| Properties ↔ JSON | Java Properties 文本与 JSON 字符串对象互转，支持转义、Unicode、续行、空格或 =/: 分隔。拒绝重复键；输出使用 ASCII Unicode 转义。 |
| JSON Lines ↔ JSON 数组 | 逐行 JSON 与数组互转，保留数字原文，可选择空行策略并定位坏行。 |
| Markdown 表格转换 | CSV / TSV 与 Markdown 表格双向转换，支持竖线、空单元格与多行字段。 |

### 代码与查询（27）

转换类型、生成请求代码与整理查询

| 工具 | 功能 |
| --- | --- |
| MyBatis 日志还原 SQL | 配对 Preparing 与 Parameters，保留 SQL 字符串和注释，按参数类型生成可读查询。 |
| PostgreSQL 执行计划 | 从 EXPLAIN (ANALYZE, FORMAT JSON) 展开计划树，定位耗时节点和行数估计偏差。 |
| Maven 依赖来源 | 从 dependency:tree 找出依赖路径和冲突，保留同一组件的多个引入来源。 |
| Git 忽略规则解释 | 逐行检查规则并显示路径是否忽略、命中行和父目录影响。 |
| npm 依赖版本比较 | 按安装位置对比 lockfile v1–v3，检查版本变化及重复安装。 |
| Git 中文更新说明 | 将 git log --oneline 或逐行提交标题整理成中文 Markdown，可在预览后编辑。 |
| SBOM 组件比较 | 比较 CycloneDX JSON 中组件、版本和许可证，保留分组坐标。 |
| Protobuf 字段兼容性 | 按消息全名和字段号对比类型、名称及删除后的 reserved 区间。 |
| JS/TS 语法模板检索 | 用 $变量 捕获语法节点，重复占位符要求结构一致，返回行列和原始代码。 |
| Java 线程栈分析 | 按状态和调用栈归组，列出线程名、等待对象和持锁线程。 |
| GC 停顿时间线 | 解析统一日志和传统 GC 停顿，按时间列出堆变化、最长停顿及分位数。 |
| Source Map 堆栈定位 | 用本地映射解析浏览器堆栈，保留未命中帧并展示原文件、位置和附近源码。 |
| HAR 请求瀑布 | 比较 DNS、连接、等待及下载耗时，按请求或域名汇总。 |
| OpenAPI 兼容性比较 | 比较 JSON/YAML 契约，按操作导出请求收紧、响应移除的 Markdown 报告。 |
| CPU 采样火焰图 | 从采样分析调用栈、时间线和自身耗时。 |
| 构建体积归因 | 按依赖或产物比较两次构建的字节增减。 |
| HTTP 缓存计算 | 检查响应新鲜度、剩余有效期和条件请求。 |
| Cookie 发送条件 | 检查域、路径、Secure 和跨站发送条件。 |
| JAR 内容检查 | 读取 Manifest、嵌套依赖和重名资源，保留完整路径。 |
| 国产/多数据库 SQL 方言对照转换 | 在 MySQL、PostgreSQL、Oracle、达梦 DM8、人大金仓与 SQLite 间转换 DDL、分页与常用函数并提示兼容差异。 |
| JSON 转类型 | 在同一工具切换 Java POJO / Record 与 TypeScript interface / type，保留各语言选项，从全部 JSON 样本推断嵌套类型。 |
| 类型转 JSON | 从 Java 类 / Record 或 TS interface / type 生成 JSON 示例。支持嵌套、集合、本地继承与泛型；循环引用和未知值类型输出 null。不会执行源码或还原真实数据；外部类型需同时提供定义。最多 200,000 字符、500 类型、10,000 示例节点、60 层。 |
| SQL 格式化 | 整理 SQL 缩进与关键字大小写，支持常用数据库方言，仅格式化、不执行。可按字段与方言从 CSV 或 JSON 生成批量 INSERT。 |
| 前端代码格式化 | 使用本地 Prettier 整理 JS / JSX、TS / TSX、CSS / SCSS、HTML；仅格式化，不执行代码。每次最多 200,000 字符。 |
| HTTP 请求代码生成 | 从 JSON 请求配置生成 Fetch、Axios 或 POSIX shell cURL 代码。支持 method、url、headers、body，全程不发送请求；cURL 不适用于 PowerShell 引号规则。可反向导入 POSIX cURL，预览请求配置与代码。 |
| HTTP 状态码速查 | 离线查询常用 HTTP 状态码、英文名称与中文说明；输入状态码、名称或关键词。不覆盖全部扩展状态码。 |
| SemVer 版本范围检查 | 按 npm 范围筛选版本，列出最高匹配版本、降序结果与无效行。 |

### 编码与解析（11）

编码转换与地址解析

| 工具 | 功能 |
| --- | --- |
| 中文乱码诊断修复 | 查看原始字节、BOM 和换行，切换编码并导出修复后的副本。 |
| 文件签名识别 | 对照文件签名与扩展名，保留未知格式的原始十六进制。 |
| HTTP 原始报文 / Multipart / SSE 拆解器 | 离线拆解原始 HTTP 请求响应（含 Chunked）、multipart/form-data 分段载荷与 text/event-stream 事件流。 |
| Base64 编解码 | 在文本与 Base64 之间转换，完整支持 UTF-8 中文。文件模式可无损转换二进制和 Data URL 并下载恢复的文件。 |
| GZip 压缩与解压 | UTF-8 文本与 GZip Base64 双向转换，流式解压最多 4,000,000 字节；不处理 ZIP 或任意二进制文件。 |
| URL 编解码 | 编码或解码 URL 参数中的特殊字符。 |
| HTML 实体转换 | 转义 HTML 特殊字符；解码常见命名实体与数字实体。输出作为文本展示。 |
| URL 解析 | 拆解地址、路径与查询参数，保留同名参数；全程不发起网络请求。 |
| Query 参数转换 | Query 与 JSON 字符串对象互转，同名参数保留为数组，+ 按空格解码。输入为参数串（可带 ?），不接受完整 URL。 |
| Unicode 转义 | 文本与 JavaScript Unicode 转义互转，支持 \uXXXX、\u{1F600} 和代理对；输出为文本，不执行。 |
| 离线二维码生成 | 将文本或链接编码为二维码，预览并按尺寸、纠错级别导出 PNG。支持导入本地图片或粘贴截图识别二维码并复制内容。 |

### 文本与匹配（10）

比较、匹配与清理文本

| 工具 | 功能 |
| --- | --- |
| 隐形字符定位 | 标注零宽字符、方向控制符、不换行空格和换行符的行列及上下文。 |
| Markdown 文档体检 | 定位标题跳级、重复标题、失效的页内锚点和表格列数异常。 |
| 模板批量渲染生成器 | 将 CSV / TSV / JSON 记录批量套入 {{字段}} 模板，支持嵌套路径、条件分支、循环与大小写/命名辅助函数。 |
| 离线日志文件结构化分析 | 离线解析 Nginx Access、JSONL、Logfmt 与应用日志，汇总状态码/级别、接口耗时 P50/P95/Max 与错误样例。 |
| 路由与通配符匹配测试 | 离线验证 Nginx location 优先级、Express/URLPattern 路由参数捕获及 Glob 通配符命中顺序。 |
| 敏感信息与密钥泄露扫描 | 离线识别云厂商 AK/SK、私钥、数据库连接串、JWT、Webhook 及身份证/手机号，支持清单定位或一键脱敏替换。 |
| 文本与 JSON 差异 | 支持两侧独立导入文件、交换来源，逐行比较文本并导出补丁，或按 JSON 字段路径比较新增、删除、修改和数组移动；可忽略指定字段路径，保留数字原文，可按业务标识匹配对象数组。可用共同祖先合并两个版本，逐块选择冲突内容。 |
| 正则测试 | 测试 JavaScript 正则表达式，查看匹配位置与捕获组，或用替换模板输出全文与匹配次数。可保存匹配或替换回归样例，修改表达式后自动复验。 |
| 文本与命名转换 | 驼峰、下划线、大小写转换，以及逐行去重、排序与清理。 |
| 文本统计 | 统计 UTF-8 字节、UTF-16 单元、Unicode 码点、可见字符簇、单词与行数，正确处理中文、emoji 和 CRLF。 |

### 时间与数值（9）

时间、数字、子网与地理坐标的计算

| 工具 | 功能 |
| --- | --- |
| 时间区间集合 | 每行输入两个带时区的 ISO 时刻，以半开区间计算并集、交集和覆盖范围内的空档。 |
| 重复日程预览 | 展开 iCalendar 重复规则，可组合 BYDAY 与 BYSETPOS，显示 UTC 与指定时区。 |
| GeoJSON 离线地图 | 离线绘制要素并核对闭环、经纬顺序、面积和长度。 |
| 多坐标系离线转换 | 离线互转 WGS84、GCJ-02（火星）与 BD-09（百度）坐标并计算偏移距离，支持 WKT 与 Google Polyline 编解码。 |
| 时间戳转换 | 在 Unix 时间戳与日期之间转换，明确区分秒和毫秒；支持单值查看及批量按 IANA 时区转换，逐行报告错误并导出 TSV。支持两时刻及相邻记录耗时比较。 |
| 进制转换 | 使用 BigInt 精确转换二、八、十、十六进制整数。 |
| Cron 表达式预览 | 五字段 Unix Cron（分 时 日 月 周），支持数字、*、范围、逗号与步长，0/7 为周日；日期与星期均受限时取或。按 UTC 预览未来最多 4 年，不创建定时任务；不支持 Quartz 秒字段、名称或 L/W/#。时区预览支持 IANA 时区，可核对夏令时跳过与重复时刻。 |
| IPv4 子网计算 | 由 IPv4 / CIDR 或连续子网掩码计算网络、广播、主机范围。/31 使用点对点规则，/32 为单个地址；不访问网络。 |
| 经纬度工具 | 十进制度与度分秒互转；按圆心、半径及四方向计算椭球/球面圆周点；从文本提取度分秒坐标对。结果可逐项、整列或 CSV/TSV 复制，全部离线处理。支持两点 WGS84 距离和初始方位反算。 |

### 安全与标识（11）

摘要、权限、令牌与安全随机数

| 工具 | 功能 |
| --- | --- |
| 证书与域名检查 | 读取本地证书的有效期、颁发者、SAN 与 SHA-256 指纹，按域名核对。 |
| 雪花 ID（Snowflake）解析与生成 | 按 Twitter、Discord、Sonyflake 或自定义位宽拆解 64 位雪花 ID 时间与节点信息，或批量生成连续 ID。 |
| CORS / CSP 安全策略检查与模拟 | 审计 Content-Security-Policy 指令风险并模拟资源放行，或模拟浏览器 CORS 简单/预检请求拦截原因。 |
| TOTP / HOTP 动态口令调试 | 离线按 Base32 密钥或 otpauth:// 链接计算 TOTP / HOTP 动态码与前后窗口并核对，密钥仅留内存。 |
| 哈希计算 | 为文本计算 SHA 摘要，或分块计算文件 SHA-256，支持批量核对和 SHA256SUMS 导入导出。目录按相对路径计算，可与另一目录或清单比较。 |
| 随机密码生成 | 使用系统安全随机数批量生成密码，支持字符集、长度与排除易混淆字符。 |
| JWT 解码 | 查看 Header、Payload 和时间字段。仅解码，不验证签名或令牌可信性。 |
| UUID 生成 | 使用安全随机数批量生成 UUID v4。还可生成 UUID v7 及提取其中的毫秒时间戳。 |
| ULID 生成与解析 | 生成 1–1,000 个 ULID，同批次单调递增；或逐行解析标识的毫秒时间与随机段。时间可见，不用于密码或令牌。 |
| HMAC 签名 | 使用 UTF-8 密钥计算 HMAC SHA-256 / SHA-384 / SHA-512，输出 HEX 或 Base64，可核对已有签名。密钥与结果仅在内存；工作区默认排除此任务。 |
| chmod 权限换算 | 通过权限矩阵、八进制或 rwx 输入换算权限，解释 owner / group / other 与 setuid、setgid、sticky。只计算，不执行命令或修改文件。 |

### 颜色与设计（17）

取色、搭配与视觉探索

| 工具 | 功能 |
| --- | --- |
| 设计令牌转换 | 将分层令牌或 DTCG $value 转成 CSS 变量，支持维度和引用，检查名称冲突。 |
| SVG 图像优化 | 对照原图与优化结果，默认保留 ID、标题和 viewBox。 |
| CSS Grid 布局 | 编辑具名网格，拖动列宽并生成 CSS。 |
| Mermaid 离线绘图 | 绘制流程、时序和 ER 图，导出 SVG。 |
| 截图像素对比 | 比较两幅图像的像素，调节容差、滑动覆盖层并下载差异热图。 |
| 图片压缩对照 | 对照不同编码质量的实际图像、字节大小和细节，下载选中版本。 |
| 站点图标包 | 从一张母图生成多尺寸 PNG、ICO、manifest 与 HTML 引用片段。 |
| 字体文件检查器 | 离线检查 TTF、OTF、WOFF、WOFF2 字体元数据、字重度量、OpenType 特性与中英文字符覆盖，并实时预览排版。 |
| 取色器 | 从色板、屏幕或本地图片中取色，收藏你的常用颜色。 |
| 颜色格式转换 | HEX、RGB、HSL 相互转换，同时查看 HSV、CMYK 与透明度。 |
| 调色板与色阶 | 生成配色方案与 50–950 色阶，导出 CSS 变量和 JSON。 |
| 渐变生成器 | 搭配 2–5 个色标，实时预览线性、径向渐变并导出 CSS。 |
| 颜色对比度 | 检查文字与背景的 WCAG 2.2 对比度，以及 AA / AAA 等级。收藏色支持 WCAG 对比度矩阵。 |
| 混色与插值 | 在 sRGB 或线性光空间混合颜色，支持透明度与渐变色阶。 |
| CSS 单位换算 | 逐行转换 px / rem / em / vw，em 使用设定的字体基准，vw 使用设定的视口宽度。输入数字或带对应单位的值，不解析 CSS 表达式。可按两个视口和字号端点生成 clamp() 并拖动预览。 |
| CSS Flex 布局预览 | 调节容器宽度、间距、方向、换行和对齐方式，实时预览并复制 CSS。 |
| CSS 动效曲线与阴影可视化 | 可视化拖动编辑 cubic-bezier 缓动曲线与多层 box-shadow 阴影，实时对比预览并导出 CSS。 |

### 源码中的工作台模块

| 模块 | 分类 | 功能 |
| --- | --- | --- |
| 日志中心 | 工作台 | 按主机聚合应用服务日志、控制台输出及 Nginx 日志，支持四窗独立追踪、筛选、主机端脱敏、故障时段联查和限量导出。 |
| 监控中心 | 工作台 | 定时 HTTP/TCP 检测，可关联项目、本机与远程应用服务或局域网主机，支持维护窗口、故障恢复记录、HTTPS 证书到期提醒与 Webhook 通知。 |
| HTTP 调试 | 工作台 | 可局域网共享的 API 项目、接口设计、文档与调试，支持快速请求、multipart 字段与文件上传、环境变量、接口集合回归、响应 Schema 校验及 OpenAPI/Swagger 导入导出。 |
| 项目中心 | 工作台 | 管理项目入口与环境档案，关联 API、应用服务、Nginx 和监控，查看项目运维总览。 |
| Git 仓库管理 | 工作台 | 选择文件批量暂存或按差异块暂存，提交并预览推送，在提交图查看分叉、合并、分支与标签。支持克隆、冲突处理和逐仓库授权。 |
| 开发文档管理 | 工作台 | 按文件夹收藏与编写开发文档，离线查阅 Linux 命令大全，全文检索中文说明、命令和用法示例。 |
| 团队知识库 | 工作台 | 按目录、项目和标签组织团队知识，在独立 Markdown 写作页编辑、恢复草稿，批量引用文档与实例，搜索正文并分享章节链接。 |
| 待办清单 | 工作台 | 像编辑文本文件一样管理待办，支持分组、标签、快捷键、归档、清单导入导出及局域网共享。 |
| 本机文件共享管理 | 工作台 | 通过共享清单和详情查看状态、端口和文件范围，管理多项只读共享并在网页下载文件或文件夹 ZIP。 |
| 局域网快传 | 工作台 | 电脑与手机之间、两台电脑之间均可传送文件。默认凭密码在线直传，需要离线取件或发送文字、链接时可选支持断点续传的主机暂存。支持通过局域网 IP 和端口直接打开快传页。 |
| 接口模拟服务 | 工作台 | 按 Schema 或模板生成局域网 HTTP 响应，按请求字段切换场景，查看命中原因并重放请求。项目基础地址支持共享数据集的增删改查。 |
| 跨网互联 | 工作台 | 填写跳板机 A 的 IPv4，一键为访问设备配置网段路由或 WireGuard 隧道，用原 IP 访问局域网服务。可取消部署并恢复网络设置。也支持双主机路由和指定服务转发。 |
| 截图协作白板 | 工作台 | 在共享截图或空白画布上同步绘制、圈选、连箭头和文字标注，可导出 PNG。 |
| Nginx 配置 | 工作台 | 按主机分组管理本机和远程 Windows / Linux 实例，支持配置草稿检查、影响确认、备份、应用及失败恢复。 |
| 服务管理 | 工作台 | 按主机管理 Java JAR、npm 项目、可执行程序和解释器脚本，关联项目中心入口，替换服务文件并管理启停、日志、健康检查和系统自启。 |
| 局域网主机 | 工作台 | 创建 SSH、Telnet、串口、FTP/FTPS、SFTP、VNC、RDP 和 DevKit 共享会话，支持内嵌远程桌面、SFTP 双栏文件传输与队列、主机发现、端口监控与网络唤醒。 |
| 数据库与缓存工作台 | 工作台 | 管理 Redis、SQLite、MySQL 与 PostgreSQL 连接档案，支持前缀 Key 浏览、表结构检查、只读 SQL/命令执行、结果分页与查询收藏，写操作独立授权。 |
| 容器与 Compose 管理 | 工作台 | 登记 Docker / Podman Compose 项目目录，编辑与备份编排 YAML，查看容器状态与限量日志，按授权执行启停、重建与拉取。 |
| 定时任务调度中心 | 工作台 | 统一管理跨平台定时脚本与批处理任务，预览未来触发时间，支持手动触发、超时控制、执行历史留痕及四平台系统调度片段导出。 |
| 团队环境配置与密钥中心 | 工作台 | 按项目与环境集中维护变量与密钥，支持敏感值默认掩码、授权明文查看审计、版本历史、环境差异对照与 .env / JSON 导出。 |
| 运维脚本库与参数化手册 | 工作台 | 沉淀团队排障与巡检模板，使用 {{参数}} 表单动态生成最终命令并标注风险等级，支持授权后在主机执行并记录结果。 |
| 发布单与操作审计中心 | 工作台 | 汇总跨模块共享与运维操作审计时间线，维护包含核查清单、关联模块与回滚预案的团队发布单。 |
| 网络与本机环境诊断 | 工作台 | 维护可切换的多套 Hosts 方案并自动备份系统 hosts，实时查看 Windows / Linux / macOS 监听端口与占用进程并支持授权终止。 |

浏览器相关专题：[HTTP/API 工作台](docs/http-workbench.md) · [Git 仓库管理](docs/git-workspace.md) · [服务管理](docs/jar-manager.md) · [监控](docs/monitor-center.md) · [日志](docs/log-center.md)。旧工作台的[交互流程](docs/tool-workflows.md)和[总览内容匹配清单](docs/overview-matching.md)供迁移时对照；过去的 Electron 截图、测试记录和发布说明不是现行桌面的验收结果。

## 维护与验证

```sh
npm run docs:update   # 根据本模板、网页工具注册表及发行目标生成 README.md
npm run docs:check    # 检查已生成文件，不改写
npm run test:docs     # 验证生成器、文档打包前置步骤及独立服务 ZIP 文档
npm run test:desktop  # 原生工作台自检
npm run test:projects # 独立项目中心服务测试
npm run test:release  # 发行完整性、启动脚本等检查，不是四平台现场验收
```
