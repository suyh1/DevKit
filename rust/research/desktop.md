# 纯 Rust 桌面、共享网页与离线运行

DevKit 的最终发行目标是让应用逻辑与随包功能库都以 Rust 实现。用户已有的桌面操作系统、远端 SSH 服务、业务程序及访问共享页的浏览器提供各自的系统能力。CEF 会分发 Chromium，Servo 的 JavaScript 引擎 SpiderMonkey 含 C++，在这条约束下两者均不适合作为随包浏览器。现有工作台、共享门户、快传三个入口都属于验收范围。[三个页面入口](../../vite.config.ts) · [CEF 分发说明](https://github.com/chromiumembedded/cef/blob/master/docs/general_usage.md) · [SpiderMonkey 实现语言](https://spidermonkey.dev/)

本页为架构调研；当前唯一桌面入口与保留的服务边界见[交付决定](../DECISIONS.md)，下列候选不等同于实际产品。

## 界面与宿主

| 部分 | 可行的实现路线 | 需要用成品验证的行为 |
| --- | --- | --- |
| 四平台桌面 | 用 Rust 原生控件实现工作台，共用数据模型和命令。可先验证 egui/eframe 原生宿主；另一候选 Dioxus Native 的 Blitz 能渲染部分 HTML/CSS，项目仍面向早期采用者。需核对锁定版本、Cargo features、依赖树、随包共享库和二进制，逐项排查引入的 C/C++ 功能库。 | 窗口、托盘、焦点、无障碍树、两种剪贴板内容、文件对话框、中文语法编辑和终端输入。远程 Nginx/JAR 窗口加载的是 DevKit 门户，可在原生窗口消费相同服务 API；测试按来源隔离会话、拒绝越权、未保存保护及与旧服务端互通。[eframe](https://github.com/emilk/egui/tree/main/crates/eframe) · [Blitz](https://github.com/DioxusLabs/blitz) · [旧窗口行为](https://github.com/suyh1/DevKit/blob/617a1cc/electron/main.cjs) |
| 字体与输入法 | 离线使用系统字体并为缺字准备随包、有明确授权的 CJK 字体数据。可评估 Parley 排版、Rust 字体渲染，以及 winit 的系统 IME 事件。桌面无障碍由控件维护角色、文本、选区和焦点，再通过 AccessKit 对接系统。 | 实测混排、缺字、标点、组合输入期间按回车、光标处候选窗、撤销和正文只提交一次；用平台读屏器验证长列表末项打开详情后及返回时的朗读位置。[Parley](https://github.com/linebender/parley) · [Noto CJK](https://github.com/notofonts/noto-cjk) · [winit IME](https://docs.rs/winit/latest/winit/event/enum.Ime.html) · [AccessKit](https://github.com/AccessKit/accesskit) |
| 普通浏览器中的门户和快传 | 推荐服务端用 Rust 提供 HTML 与资源，客户端用 Rust/Wasm 渲染语义化 DOM。可评估 Leptos。保留原生输入、按钮和文件选择，桌面与网页共用协议及状态逻辑。 | 验证手机输入法、读屏、上传下载、滚动焦点、局域网明文 HTTP 复制降级、离线退出、未保存草稿、实时画板及网页历史。全屏 Canvas 方案还须补足浏览器的文本编辑、页面内搜索和无障碍语义。[Leptos](https://github.com/leptos-rs/leptos) · [eframe Web 局限](https://github.com/emilk/egui/tree/main/crates/eframe) · [现有门户契约](../../docs/portal-browser.md) |

用户确定共享网页优先交付零 JavaScript 的界面。需要在普通浏览器里加载 Wasm、接入 DOM、剪贴板或键盘时，采用 Rust 构建生成的必要绑定。实时画板、离线草稿和文件处理分别检查生成代码与浏览器交互。[wasm-bindgen 的生成范围](https://github.com/wasm-bindgen/wasm-bindgen) · [Mozilla 对浏览器 Wasm/DOM 的说明](https://hacks.mozilla.org/2026/02/making-webassembly-a-first-class-language-on-the-web/) · [共享页面行为](../../docs/portal-browser.md)

## SQLite、代码格式化与脚本

- **SQLite 文件检查。** 现有 Rust 模块通过 rusqlite 和 sqlite-wasm-rs 调用 SQLite C 实现；编译为 Wasm 仍会携带该实现。DevKit 的读取面包括数据库头、schema、表列、复合主键、值转换、筛选和 CSV 分页；搜索框输入用作文本筛选。可评估 Rust 实现 Turso 或按 SQLite 文件规范实现只读检查器。Turso 的兼容表列出了 WITHOUT ROWID 的实验开关和部分支持，故要先重放真实复合主键样本、既有索引、UTF-16、溢出页、64 位整数、WAL 已检查点快照与损坏文件，再判定该候选能否承接此功能。[现有依赖](../tools/Cargo.toml) · [查询和报告](../tools/src/sqlite.rs) · [sqlite-wasm-rs](https://github.com/Spxg/sqlite-wasm-rs) · [Turso 兼容表](https://github.com/tursodatabase/turso/blob/main/COMPAT.md) · [SQLite 文件格式](https://www.sqlite.org/fileformat.html)
- **源代码格式化。** 当前仅解析 JS/JSX、TS/TSX、CSS/SCSS、HTML，在 200,000 字符以内按已选缩进、引号和固定行宽输出，不运行用户代码。Oxfmt 的原生 Rust 支持表覆盖这些语言，可验证其原生 formatter crate，在构建中排除调用 Prettier 的外部分支。上游记录了部分与 Prettier 的差异；按原版样本逐字比较格式、错误文本、注释与边界输入，补齐差异。SQL 方言格式化另有实现，需要独立重放。[原格式化入口](../../src/developer.ts) · [原 SQL 工具](../../src/practical.ts) · [Oxfmt 原生语言列表](https://oxc.rs/docs/guide/usage/formatter/language-support) · [Oxfmt 兼容说明](https://oxc.rs/docs/guide/usage/formatter.html)
- **真实浏览器和用户脚本。** 门户回归测试运行真实浏览器；交付时访客继续使用自己的浏览器。桌面项目链接原本就调用系统浏览器。代码格式化、类型推断、Schema 校验无需执行任意用户 JS。服务管理运行用户的 JS 项目属于启动目标机已有的业务运行时，需保留选定的解释器和 npm 环境。引入 Boa 等 Rust ECMAScript 引擎并不能提供 Chromium 的 DOM、浏览器权限或 Node 的系统 API。以上功能可以分别验证，无需将通用浏览器或 JS 运行时打入 DevKit。[门户回归](../../docs/portal-browser.md) · [桌面链接及独立窗口](https://github.com/suyh1/DevKit/blob/617a1cc/electron/main.cjs) · [Schema 校验](../../docs/api-workspace-design.md) · [业务服务类型](../../docs/jar-manager.md) · [Boa](https://github.com/boa-dev/boa)

## 离线验收

在 Windows x64、Linux amd64、Linux ARM64 和 macOS ARM64 的干净环境中断开互联网，从发行包安装启动。逐项记录安装时读取的依赖、实际加载的应用库、创建的子进程。Linux 需核对目标系统图形栈和 glibc，并在实际支持的麒麟环境启动；macOS 需从 DMG 安装后验证签名与首次启动。共享页测试使用另一台设备的常用浏览器。GitHub Actions 的编译、HTTP 重放、真实窗口及网页交互各自提供不同的验收证据。[现有 Linux 验收说明](../../docs/kylin-offline-install.md) · [发行矩阵](../../.github/workflows/build.yml)
