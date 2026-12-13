# 总览内容匹配清单

本表记录启用相关插件和「离线智能搜索」后的匹配行为。新入口、命令、示例及回归用例随插件维护。已启用版本的 `desktop` 声明用于精确命令和示例匹配，停用或卸载后撤销。离线智能搜索插件负责内容识别、问句解析、参数提取和语义排序。未安装时仍能使用名称、关键词、命令和示例。用 `npm run dev:plugins -- --smoke --changed` 可检查新工具是否出现在总览、能否运行示例及新栏目能否打开。通用示例 `hello` 只用于工具内的执行验证，不作为总览新增推荐规则。正式接入时使用有辨识度的业务输入核对推荐、目标、模式和输入带入。联调命令见[插件开发指南](plugin-development.md)。

本清单列出内置功能和官方插件支持的输入。总览、工具库和全局搜索只推荐当前已注册的工具、共享栏目和操作。插件未安装、已停用或与当前平台不兼容时，即使输入完整名称或旧链接，也不会打开对应的占位页。共享网页还会按主机开放范围和当前访客权限筛选。

可拖入或选择 UTF-8、带 BOM 的 UTF-16 文本文件（最多 200,000 字符）。识别后打开文本任务会带入文件名和编码。粘贴后自动识别，手工输入的短句在停顿后显示结果，长文本或多行内容可点「识别内容」。单个截图、工作簿、Parquet、SQLite 数据库或证书可直接带入匹配的文件工具。也可以直接输入下表的完整工具名、工具 ID 或共享栏目名。仅输入文件名时，打开工具后再选择实际文件。匹配在本机运行。

总览、工具库和全局搜索共用本地任务索引。例如「两次截图哪里不一样」打开截图对比，「看下 SSL 证书离失效还有多久」打开证书检查。「把 TSV 表格变成 JSON 数组」会选中制表符，「怎么把 CSV 转为 JSON」会选中逗号。总览可以直接导入一个或两个 ZIP / JAR，选择推荐后把文件带入工具。桌面端输入「恢复 configs ZIP」「迁移 DevKit 工作台配置」「核对恢复后的插件清单」会推荐「配置文件」，由用户在面板选择备份或核对插件。普通 ZIP、项目 JSON 导入和「导出离线插件库」保持原入口。

需要插件功能时，先在桌面侧栏的「官方插件」安装并启用。数据库与缓存、白板等共享栏目由提供服务的主机安装。停用或卸载后，对应推荐随即移除。可用下列输入核对结果。

- 输入「团队知识库与开发文档」。启用文档插件时可选择「团队知识库」和「开发文档管理」。停用后这两栏都会消失，粘贴 Markdown 仍可使用本机的「Markdown 文档体检」。
- 粘贴 `{"name":"示例"}`。JSON 格式化始终可用。启用「Mock 数据与接口」后还可选择「批量 Mock 数据」，并按样本生成记录。
- 输入「帮我格式化 TSX 代码」。启用「前端代码格式化」后可直接打开工具并选中 TypeScript / TSX。未启用时，输入 `.tsx` 文件名也不会推荐该工具。

桌面端总览输入「官方插件」可打开管理页。准备离线安装包时，输入「一键下载全部插件」「下载离线插件库」「批量下载所有插件」或「导出离线插件库」，选择推荐进入「官方插件 → 在线安装」。在在线库中选择保存位置后再下载。

使用已有的插件包时，输入「打开离线插件库」「离线安装插件」「设置插件文件夹」或插件包文件名（如 `excel-1.2.0.devkit-plugin`），也可以拖入插件包，选择推荐进入「官方插件 → 离线安装」。请在该页选择插件包所在的文件夹，核对后再安装。总览推荐只负责导航，不会自动授权目录、下载或安装插件。

要使用同事共享的插件库，在桌面端总览输入「连接局域网插件库」，选择推荐进入「官方插件 → 局域网安装」。输入「从 192.168.0.5:48731 安装插件」或「连接局域网插件库 http://192.168.0.5:48731/」还会预填地址，确认后再连接。仅支持私网 IPv4、`127.0.0.1` 或 `localhost` 加端口的 HTTP 根地址。单独粘贴网址仍可带入「HTTP 调试」。

要让其他设备使用本机的插件库，输入「共享离线插件库」或「在局域网共享插件库」，选择推荐进入「官方插件 → 离线安装 → 共享此库」。请先核对共享目录、网卡和端口。打开入口不会自动开启共享。

## 自然语言检索

| 自然语言示例 | 推荐与打开位置 |
| --- | --- |
| 9020端口是谁在用 | Hosts 与端口进程管理 → 端口占用排查，精确筛选 9020。工具库中可从共享栏目结果打开。 |
| 谁占用了 9020 端口？报错码 48 | 按与端口关联的数字 9020 筛选。 |
| localhost:9020 连不上 | 在监控中心打开 TCP 检测草稿并预填主机和端口。也可输入「测端口通不通」，再填写目标。 |
| 我想要 JSON，手头是 TSV | CSV 转 JSON，分隔符为制表符。 |
| Protobuf 编码 / Protobuf 解码 | 进入 Protobuf 字段兼容性工具，预选编码或解码。左侧填入消息定义，右侧填入 JSON 或 Base64。 |
| 帮我格式化 TSX 代码 | 前端代码格式化，选中 TypeScript / TSX。也可指定 JS、JSX、CSS、SCSS 或 HTML。 |
| 不要生成二维码，我想读图里的码 | 离线二维码工具的识别模式。 |
| 帮我把这张图瘦个身 | 图片压缩，对应工具中选择原图。 |
| JSNO | 纠正拼写，打开 JSON 格式化。 |
| `{"port":9020}` | JSON 格式化，带入完整原文。 |

对含义不明确的问句，可展开「作为普通文本处理」查看文本统计等操作。工具库和全局搜索也支持工具名称的近似拼写，全局搜索只展示当前可访问的共享栏目及资源。

基础搜索始终可用。在独立宿主运行 `node scripts/evaluate-task-search.mjs --core` 检查名称匹配。相邻插件源码就绪时，该命令还会载入插件规则并检查常用问句、参数和拒绝匹配。启用「离线智能搜索」后，对于未直接匹配的问句，还会在当前可用的操作中查找语义相近的结果。停用后回到基础搜索。用 `node scripts/evaluate-task-search.mjs` 检查真实官方插件在桌面和网页中的本地推理及匹配结果。加 `--verbose` 可查看逐句结果。新增短语由插件在本机补算，模型与索引在插件仓库维护。

## 结构化数据

| 工具或栏目 | 输入特征及用法 |
| --- | --- |
| JSON 格式化（`json`） | JSON 对象或数组 |
| JSON ↔ YAML（`yaml`） | JSON 对象、数组或 YAML 键值、列表 |
| XML 格式化（`xml`） | XML 标签或声明 |
| CSV 转 JSON（`csv-json`） | 带表头和数据行的 CSV、TSV |
| JSON 转 CSV（`json-csv`） | JSON 对象数组 |
| JSON 路径提取（`json-path`） | JSON 对象或数组。遇到对象数组时预填 `$[*]`，对象中仅有一个非空记录数组时预填该字段路径。例如 `{"items":[{"id":1}]}` 会带入 `$["items"][*]`，提取后可直接转为 CSV |
| JSON Schema 生成与校验（`json-schema`） | JSON 对象或数组，可据此推断 Schema |
| 批量 Mock 数据（`mock-data`） | 输入「Mock 数据」或粘贴 JSON 对象、非空数组，按样本生成。带 `type: object` 与 `properties` 或 `type: array` 与 `items` 的 JSON Schema 会选中 Schema 模式，同时推荐接口模拟服务。 |
| .env ↔ JSON（`env`） | 环境变量赋值，如 PORT=8080 |
| Properties ↔ JSON（`properties`） | 点分键赋值，如 server.port=8080 |
| JSON Lines ↔ JSON 数组（`json-lines`） | 逐行 JSON 记录或一个 JSON 数组，按输入选择转换方向 |
| Markdown 表格转换（`markdown-table`） | CSV、TSV 或含分隔行的 Markdown 表格 |
| 双表业务键对账（`reconcile`） | CSV、TSV 作为第一张表，再填写业务键和第二张表 |
| CSV 数据体检（`csv-health`） | 带表头的 CSV、TSV，可检查缺列与重复记录 |
| 分类数据透视（`pivot`） | CSV、TSV，打开后选择分组字段 |
| JSON 字段映射（`json-map`） | JSON 对象或对象数组，可设置字段映射 |
| 字段一致性脱敏（`pseudonym`） | CSV、TSV 或 JSON 记录，可指定替名字段 |
| 多语言资源校对（`i18n-diff`） | 含 ICU 占位符的 JSON 语言包 |
| Spring 配置覆盖溯源（`spring-config`） | 含 server、spring 等顶层配置键的 YAML |
| Excel 工作簿检查（`excel-inspect`） | 工作簿文件名，如 report.xlsx |
| Parquet 数据查看（`parquet-view`） | 文件名后缀 .parquet 或 .pq |
| ZIP 压缩包查看与对比（`zip-inventory`） | 输入「压缩包对比」「对比压缩包」或 .zip / .jar 文件名。也可直接拖入一个文件查看清单，或拖入两个文件对比。工具库和全局搜索支持「压缩」「对比」和「两个 ZIP 里哪些文件不一样」等说法。 |
| SQLite 数据库离线查看器（`sqlite-inspect`） | 文件名后缀 .sqlite、.sqlite3、.db 或 .db3 |
| SQL/JSON 可逆保形脱敏（`repro-anonymize`） | SQL、JSON 或日志文本，或输入“保形脱敏”“可逆脱敏” |

## 代码与查询

| 工具或栏目 | 输入特征及用法 |
| --- | --- |
| JSON 转类型（`json-code`） | JSON 对象或数组 |
| 类型转 JSON（`type-json`） | TypeScript interface、type 或 Java class、record 声明 |
| SQL 格式化（`sql`） | 以 SELECT、INSERT INTO 等语句开头的 SQL |
| 前端代码格式化（`code-format`） | 粘贴 JS / JSX 声明、带类型注解的 TS / TSX、HTML、CSS 或带变量的 SCSS，按识别到的语言带入原文。导入源文件时可用扩展名区分相似语法。只粘贴文件名时预选语言，打开后再导入文件。 |
| HTTP 请求代码生成（`http-code`） | 含 HTTP(S) url 的 JSON 请求配置。该配置通过校验时，也可从「HTTP 调试」推荐带入原请求 |
| HTTP 状态码速查（`http-status`） | 三位 HTTP 状态码，如 404 |
| SemVer 版本范围检查（`semver`） | 单个或逐行的语义版本号 |
| MyBatis 日志还原 SQL（`mybatis-sql`） | 配对的 `Preparing:` 和 `Parameters:` 日志，同时推荐日志中心 |
| PostgreSQL 执行计划（`pg-plan`） | 含 `Plan` 和 `Node Type` 的 PostgreSQL JSON 计划，单个对象和数组均可识别 |
| Maven 依赖来源（`maven-path`） | 带树形前缀和 Maven 坐标的依赖树，如 `[INFO] +- org.example:app:jar:1.2:compile` |
| Git 忽略规则解释（`git-ignore`） | 通配忽略行或取反规则，如 *.log |
| npm 依赖版本比较（`npm-lock-diff`） | 带 lockfileVersion 及依赖表的 package-lock JSON |
| Git 中文更新说明（`changelog`） | Conventional Commit 标题，可带提交短哈希 |
| SBOM 组件比较（`sbom-diff`） | 带 bomFormat 的 CycloneDX JSON |
| Protobuf 字段兼容性（`proto-diff`） | 粘贴 `syntax="proto3";`、`syntax="proto2";` 或 `message` 声明，带入基准定义后补充新版。输入 `user.proto` 可打开导入入口。编解码也可用包含依赖的 Base64 FileDescriptorSet。 |
| JS/TS 语法模板检索（`ast-search`） | JavaScript 或 TypeScript 声明 |
| Java 线程栈分析（`thread-dump`） | 带 java.lang.Thread.State 的线程转储 |
| GC 停顿时间线（`gc-pauses`） | 带 `GC(1) Pause`、`[GC` 或 `[Full GC` 标记的 JVM 日志，也可打开日志中心 |
| Source Map 堆栈定位（`source-map`） | 含 `sources` 和 `mappings` 的 v3 Source Map 或 `app.js.map` 文件名，右侧补充异常堆栈 |
| HAR 请求耗时分析（`har-waterfall`） | 含 log.entries 的 HAR 文件内容 |
| OpenAPI 兼容性比较（`openapi-diff`） | 含 openapi 和 paths 的 JSON 或 YAML 契约 |
| CPU 采样火焰图（`cpu-profile`） | 含 `nodes`、`samples`、`timeDeltas` 的 V8 CPU 采样或 `.cpuprofile` 文件名 |
| 构建体积归因（`bundle-size`） | esbuild 的 `outputs` 带字节数，或 Webpack 的 `modules` 带名称与大小时按依赖归因。只有 `assets` 时按输出文件对比。右侧补充新版统计。 |
| HTTP 缓存计算（`http-cache`） | Cache-Control、Age、ETag 等响应头 |
| Cookie 发送条件（`cookie-context`） | Set-Cookie 响应头 |
| JAR 内容检查（`jar-inspect`） | 文件名后缀 .jar、.war 或 .zip。JAR 还可进入服务管理，JAR / ZIP 均保留压缩包清单与对比。 |
| 多数据库 SQL 方言转换（`sql-dialect`） | 以 SELECT、CREATE TABLE 等开头的 SQL，保留基础 SQL 格式化和数据库工作台的查询入口 |
| DDL 变更风险与锁表评估（`ddl-impact`） | ALTER TABLE、CREATE INDEX、CREATE UNIQUE INDEX、DROP TABLE 或 TRUNCATE 变更脚本，默认查看评估报告。可在右侧补充现有表结构。 |

## 编码、文本与标识

| 工具或栏目 | 输入特征及用法 |
| --- | --- |
| Base64 编解码（`base64`） | 带编码特征且可解为 UTF-8 的 Base64 文本 |
| GZip 压缩与解压（`gzip`） | H4sI 开头的 GZip Base64 |
| URL 编解码（`url`） | HTTP(S) 地址或含 %HH 转义的参数 |
| HTML 实体转换（`html`） | HTML 标签或 HTML 实体 |
| URL 解析（`url-inspect`） | 完整 HTTP(S) 地址 |
| Query 参数转换（`query-string`） | 查询参数串，如 ?tag=a&tag=b |
| Unicode 转义（`unicode`） | 含反斜杠 u 转义的文本 |
| 离线二维码生成（`qr-code`） | HTTP(S) 链接或 500 字符以内的自由文本 |
| 中文乱码诊断修复（`encoding-repair`） | 文本文件名，如 notes.txt 或 data.csv，打开后选择原文件 |
| 文件签名识别（`file-signature`） | 带扩展名的文件名，如 sample.bin |
| 二进制结构解析（`binary-struct`） | `.bin`/`.elf`/`.exe`/`.so`/`.dylib`/`.pcap` 文件名，或输入“二进制解析”“位域解析” |
| HTTP 原始报文解析（`http-raw`） | 原始 HTTP/1.1 请求响应、带 Content-Disposition 的 Multipart 或 `data:` 开头的 SSE 流 |
| 文本与 JSON 差异（`diff`） | 多行文本或 JSON，作为对比左侧 |
| 正则测试（`regex`） | 正则字面量，如 /订单\d+/g，带入表达式和标志 |
| 文本与命名转换（`text`） | 下划线、短横线、驼峰命名或多行文本 |
| 文本统计（`text-stats`） | 自由文本或格式不明的内容 |
| 不可见字符检测（`invisible`） | 含 BOM、零宽、不换行空格或方向控制字符 |
| Markdown 文档体检（`markdown-lint`） | Markdown 标题、代码围栏、复选框或表格 |
| 模板批量渲染生成器（`template-render`） | 含 `{{字段}}` 占位符的模板文本 |
| 离线日志文件结构化分析（`log-analyze`） | Nginx/Apache Access 日志行，或直接导入大日志文件 |
| 路由与通配符匹配测试（`route-match`） | Nginx `location` 规则或带 `:param` 的 Express 路由 |
| 敏感信息与密钥泄露扫描（`secret-scan`） | 含私钥头、云厂商 AK、含密码数据库连接串的文本，或输入“敏感信息扫描” |
| 多源日志调用链分析（`trace-stitch`） | 含 ISO 时间戳与 `traceId`/`requestId` 的多服务日志，或输入“调用链分析”“链路拼装” |
| 哈希计算（`hash`） | 自由文本作为摘要原文，也可输入“计算哈希” |
| 随机密码生成（`password`） | 输入“生成密码”或“随机密码” |
| JWT 解码（`jwt`） | 形似 JWT 的三段编码令牌 |
| UUID 生成（`uuid`） | 输入“生成 UUID” |
| ULID 生成与解析（`ulid`） | 26 位 ULID，打开解析模式 |
| 雪花 ID（Snowflake）解析与生成（`snowflake`） | 17–19 位雪花 ID 整数，或输入“雪花 ID” |
| CORS / CSP 安全策略检查与模拟（`cors-csp`） | `Content-Security-Policy` 或 `Access-Control-Allow-*` 响应头 |
| TOTP / HOTP 动态口令调试（`otp-debug`） | `otpauth://totp/...`、`otpauth://hotp/...` 链接，或输入“TOTP” |
| HMAC 签名（`hmac`） | 自由文本作为签名原文，打开后补充密钥，也可输入“HMAC 签名” |
| chmod 权限换算（`chmod`） | 八进制权限或 rwx 权限串 |
| 证书与域名检查（`cert-inspect`） | 证书文件名 .pem、.der、.crt 或 .cer，或输入「这个证书还能用几天」。导入证书后查看到期时间和剩余有效期。 |
| 状态机与权限策略验证（`state-rbac-verify`） | 含 `initial:` 与 `->` 的状态机定义、含 `rules` 与 `effect` 的 RBAC JSON，或输入“状态机验证” |

## 时间、数值与设计

| 工具或栏目 | 输入特征及用法 |
| --- | --- |
| 时间戳转换（`timestamp`） | 10 位秒、13 位毫秒时间戳或带时区的 ISO 日期时间 |
| 进制转换（`radix`） | 十进制整数或带 0b、0o、0x 前缀的整数 |
| Cron 表达式预览（`cron`） | 五字段 Unix Cron 表达式 |
| IPv4 子网计算（`ipv4`） | IPv4 地址、CIDR 或点分子网掩码 |
| 经纬度工具（`geo-coordinates`） | 经度、纬度数值对，或含方向和度分秒的坐标 |
| 时间区间集合（`intervals`） | 以斜杠分隔的两个带时区 ISO 时刻 |
| 重复日程预览（`rrule`） | iCalendar RRULE 重复规则 |
| GeoJSON 离线地图（`geojson-map`） | 含坐标或要素的 GeoJSON 对象或文件名，如 map.geojson |
| 多坐标系离线转换（`coord-convert`） | 经纬度数值对、WKT（POINT/LINESTRING/POLYGON）或输入“坐标系转换” |
| 颜色格式转换（`color-convert`） | HEX、RGB(A)、HSL(A)、工具支持的颜色名或单色 CSS 声明，如 `color: #36c;`。三、四位纯数字色值请带 `#` |
| 取色器（`color-picker`） | 同一色值作为当前取色值 |
| 调色板与色阶（`color-palette`） | 同一色值作为调色板基色 |
| 渐变生成器（`color-gradient`） | 同一色值作为渐变起点 |
| 颜色对比度（`color-contrast`） | 同一色值作为待比较的前景色 |
| 混色与插值（`color-mix`） | 同一色值作为第一种混合色 |
| CSS 单位换算（`css-unit`） | 带 px、rem、em、vw 的数值或同单位数值列表 |
| CSS Flex 布局预览（`css-flex`） | 含 display: flex 的 CSS 或“弹性布局” |
| CSS Grid 布局（`css-grid`） | 多行等宽的网格区域名，如 head head / side main（用换行分隔） |
| 设计令牌转换（`tokens`） | 含 $value 字段的设计令牌 JSON |
| SVG 图像优化（`svg-optimize`） | SVG 根标签或文件名，如 logo.svg |
| Mermaid 离线绘图（`mermaid-diagram`） | flowchart、graph、sequenceDiagram、erDiagram 或 stateDiagram-v2 图定义会带入编辑器，.mmd / .mermaid 路径提示选择源文件。使用前请在「官方插件」启用「Mermaid 绘图」。 |
| 截图像素对比（`pixel-diff`） | 图片文件名，如 screen.png，打开后选择两张图片 |
| 图片压缩对照（`image-compress`） | 图片文件名，如 photo.jpg |
| 站点图标包（`favicon-kit`） | 图片文件名，如 icon.png |
| CSS 动效曲线与阴影可视化（`css-motion-shadow`） | 含 `cubic-bezier(` 或 `box-shadow:` 的 CSS，或输入“动效曲线”“阴影生成” |
| 字体文件检查器（`font-inspect`） | 字体文件名后缀 .ttf、.otf、.woff、.woff2 或 .ttc |
| 色盲与视觉无障碍模拟（`vision-sim`） | 图片文件名（如 screen.png），或输入“色盲模拟”“视觉无障碍” |

## 共享栏目

启用「Mock 数据与接口」后，输入插件名可选择本机的「批量 Mock 数据」或共享栏目的「接口模拟服务」。以下会话类型和工具只在相应插件或驱动已启用时提供。「高级终端」打开主机清单，连接终端后可查找历史输出或另存为文本。输入「VNC 远程桌面」「RDP 远程桌面」「串口驱动」「FTP 文件传输」「FTPS 文件传输」「Telnet 终端」可直接打开对应协议的会话草稿。总览不会代为连接主机或执行命令。

每次从总览选择一个栏目只带入一次输入。以 `0 9 * * *`、`PORT=8080` 和 `ws://127.0.0.1:8080/ws` 为例，取消新建或导入后，即使停用再启用插件也不会重新弹出。再次从总览主动选择同一段内容仍会生效。

从内容打开栏目时，Compose YAML 可载入已登记项目的编辑区，`.env` 进入变量批量导入，Hosts 映射进入方案草稿，Cron 进入新增任务的计划字段。数据库工具将连接串（允许省略密码）填入连接草稿，把 SQL 带入查询编辑区。WebSocket 和 UDP URI 进入对应协议的端点草稿。含敏感字段的结构化 JSON 也会推荐保形脱敏或密钥扫描，RBAC JSON 会打开权限模式。

HTTP(S) 链接指向可用的共享栏目时，会推荐该栏目并保留链接指向的资源。例如，`#jar/服务ID` 定位到服务所在页，`#logs/instance%3A服务ID` 打开服务日志，`#nginx/主机ID%3A实例ID` 和 `#lan-hosts/主机ID` 分别定位到实例和主机。

| 工具或栏目 | 输入特征及用法 |
| --- | --- |
| Git 仓库管理（`git`） | `git status`、`git diff` 或补丁打开工作区。`git add -- "文件路径"` 定位未暂存文件，`git restore --staged 路径`、`git reset HEAD -- 路径` 和 `git diff --cached -- 路径` 定位已暂存差异，`git restore --worktree -- 路径` 定位未暂存差异；命令含多个路径时打开对应分组。`git commit` 定位暂存区并在可提交的工作树中打开提交说明窗口，`git commit --amend` 在已有提交时带入上次提交说明。`git log --graph --decorate --all`、`git log`、`git show` 或完整提交记录打开提交历史；分支、标签、获取与拉取命令打开分支与同步；`git merge topic` 预选目标分支，`git push` 打开推送预览，`git log -- "文件路径"` 带入文件历史，`git clone 地址` 打开桌面克隆弹窗并预填地址。`git stash` 打开贮藏。命令只决定打开的视图。粘贴 `#git/<仓库 ID>` 结尾的共享链接，可选中已登记的对应仓库。 |
| 日志中心（`logs`） | 带日志级别的记录、MyBatis、Java 线程或 GC 日志 |
| 监控中心（`monitor`） | HTTP(S) 地址或 TCP 检测地址 |
| HTTP 调试（`http`） | HTTP(S) 地址、cURL、HTTP 请求行、请求配置或 OpenAPI/Swagger |
| 项目中心（`projects`） | HTTP(S) 项目入口或项目中心导出 JSON |
| 开发文档管理（`dev-docs`） | 「开发文档」打开文档库。另行启用「Linux 命令手册」后，输入「Linux 命令手册」或「Linux 命令大全」可打开手册。`df -h`、`ls -la`、`tail -f /var/log/app.log`、`uname -a`、`journalctl -b` 等常用命令带入全文搜索。文档链接直接打开指定文档或章节。 |
| 团队知识库（`knowledge`） | 输入「知识库」、Markdown 文档或 .md / .markdown 文件名，同时保留 Markdown 文档体检 |
| 待办清单（`project-todos`） | 启用「待办清单」后，粘贴 Markdown 复选框或 ☐、✔、✘ 任务行，将文本带入新清单导入框，命名后保存。 |
| 代码项目打包（`project-archive`） | 输入「项目打包」选择文件夹，输入 `极限压缩项目 /srv/repos/api` 带入目录和级别 9，或输入 `打包代码项目 /srv/repos/api` 或 `代码项目打包 "D:\研发项目\API 服务"`。授权文件夹及其子目录直接进入当前项目模式；其他目录预填到「授权文件夹」，确认后进入规则配置。也可在来源选择弹窗改选其他已授权的项目文件夹。 |
| 本机文件共享管理（`file-shares`） | 本地绝对路径或 UNC 共享路径 |
| 跨网路由与隧道（`relay`） | “跨网隧道”“跨网路由与隧道”“跨网互联”“网段互联”“一键接入网段”“取消网段部署”“局域网互通”“B 通过 A 访问 C”“访问 A 可达的所有网段”打开网段模式；“A=192.0.2.1”“跳板机 A 192.0.2.1”“跨网路由 192.0.2.1”预填 A。单独的 IPv4、CIDR 或普通 SSH 命令保留原有主机或本机工具匹配。“检测 A 的能力”“服务转发”打开服务模式，“跨网转发 c.example:8080”预填目标。“B 和 C 想互相访问”“B、C 双向互通”“原 IP 整机互通”“检测双向互通”“双向路由”“跨网路由补录 SSH 管理档案”“B 经 A 补录 C”“C 经 A 补录 B”打开双主机方案；“A=192.0.2.1 B=192.0.2.2 C=192.0.2.6”带入三个地址。 |
| 局域网快传（`transfer`） | 文件名、本地路径或 HTTP(S) 链接。输入“快速链接设置”或“快传链接设置”可进入该栏目，在标题栏管理快传端口。 |
| 接口模拟服务（`mock`） | 输入「Mock 接口」「接口模拟」或粘贴 OpenAPI / Swagger 定义、JSON Schema |
| 截图协作白板（`whiteboard`） | 输入「白板」或图片文件名，如 screenshot.png。图片仍可进入本机对比和压缩工具。 |
| Nginx 配置（`nginx`） | server、upstream 配置块或 proxy_pass 指令 |
| 服务管理（`jar`） | JAR、可执行程序或脚本路径，java -jar、npm run、python3 main.py 或 node server.mjs 启动命令；打开相应登记表单并带入入口、JVM 参数、npm 脚本或应用参数。输入“替换服务文件”“替换 JAR”“恢复服务备份”或“恢复 JAR 备份”打开服务列表，从中选择已登记实例 |
| 远程主机与终端（`lan-hosts`） | 单个 IPv4 地址可带入 SSH 档案；SSH、SFTP、VNC、RDP、Telnet、FTP 和 FTPS 连接 URI（如 `vnc://[::1]:5901`、`sftp://dev@host:2222`）、`新建 VNC 会话`、`ssh -p 2222 dev@host` 或 `sftp -P 2222 dev@host` 打开对应的新建表单并预填地址、端口及适用的用户名。`SFTP 上传文件夹`、`SFTP 文件传输` 或 `FileZilla` 打开 SFTP 档案，连接后进入双栏文件工作区。`vnc desk.local:1` 按显示号预填 TCP 端口 5901。`rdp://desk.local:3390` 可预填远程桌面的自定义端口。双击已保存的主机可直接打开其协议会话，右键或点行末「…」可查看完整地址和管理操作。连接后选择「会话全屏」，可在上沿直接切换会话，也可用「全部会话」按名称、协议或地址查找，再用「工具」操作当前会话。进入会话后可传长文本；`vnc://desktop.local` 走桌面 VNC 的位图协商，`rdp://desktop.local` 的网页连接可使用已启用的会话中转盘。例如 `telnet switch.local 2323` 带入终端端口，`ftps://dev@nas/backups` 带入隐式 TLS 和起始目录，`COM3 115200`、`/dev/ttyUSB0`、`/dev/ttyAMA0` 或 `/dev/cu.usbserial-A10 9600` 带入桌面串口设备及波特率。CIDR 进入子网计算。 |
| 数据库与缓存工作台（`db-workbench`） | SQLite 文件名（`.sqlite`/`.db`）、SQL 语句、`redis://`/`mysql://`/`postgres://` 连接串，或输入“数据库与缓存”“数据库连接”“Redis 客户端” |
| 容器与 Compose 管理（`containers`） | `docker-compose.yml` 文件名、含 `services:` 与 `image:` 或 `build:` 的 Compose YAML、`docker compose` / `docker ps` / `podman logs` 命令或输入「容器与 Compose」「容器管理」 |
| 定时任务调度中心（`cron-jobs`） | 五字段或带秒的六字段 Cron 表达式可带入新增任务的计划字段；也可输入“定时任务”“任务调度”打开列表 |
| 团队环境配置与密钥中心（`env-vault`） | `.env` 环境变量赋值行，或输入“环境配置”“环境密钥”“密钥中心” |
| 运维脚本库与参数化手册（`runbooks`） | 输入“运维脚本库”“运维脚本”“运维手册”“runbook”或“排障脚本” |
| 发布单与操作审计中心（`audit-release`） | 输入“发布单”“操作审计”或“审计日志” |
| Hosts 与端口进程管理（`net-diag`） | Hosts 映射行（如 `127.0.0.1 api.local`），或输入「Hosts 切换」「端口占用」「网络诊断」。输入「9000 端口是哪个程序占的」会打开端口排查并按 9000 精确筛选。 |
| HTTP 代理与故障注入（`traffic-proxy`） | HTTP 请求行、cURL 命令，或输入“HTTP 代理”“流量代理”“抓包代理”“多代理抓包”“联调抓包”“共享抓包”“故障注入”“故障代理” |
| 故障快照与复盘（`incident-blackbox`） | 输入“故障快照”“现场快照”或“故障复盘” |
| 网络与串口协议调试（`protocol-lab`） | `ws://`、`wss://`、`udp://` 地址，或输入「网络协议调试」「WebSocket 调试」「SSE 调试」「TCP 调试」。启用所在主机的串口驱动后还可输入「串口调试」。单独的 `tcp://db.example:5432` 进入监控中心。 |
| 多机环境基线比对（`fleet-radar`） | 输入“多机基线”“基线比对”“环境漂移”“多机巡检”或“环境基线” |

识别结果带入输入时显示目标工具在该模式下的操作名。键盘可从输入末尾按 ↓ 转到首个可见候选，也可从任意光标位置按 Alt+↓，使用方向键及 Enter 打开。以工具名检索时仍直接打开原工具。

带有节名和赋值行的 TOML 配置（如 `[app]` 下一行写 `port = 1420`）可直接进入 TOML → YAML 模式。
