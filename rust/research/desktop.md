# Rust 桌面宿主、共享网页和离线运行

## 现有行为

DevKit 有桌面工作台、共享门户和快传三个页面入口，门户与快传供其他设备的浏览器访问。桌面端另有托盘、关闭时询问、未保存内容保护、文本和图片剪贴板、另存为、独立远程窗口。只有受信任的工作台主框架能调用桌面 IPC。三个网页、桌面操作和权限隔离均需要单独验证。[Vite 入口](../../vite.config.ts) · [桌面入口](../../electron/main.cjs) · [窗口测试](../../electron)

## 桌面方案比较

| 实现 | 离线分发 | 与现有项目的衔接 |
| --- | --- | --- |
| Rust 宿主调用 CEF，Rust/Wasm 前端操作 DOM | 将固定版 Chromium Embedded Framework 的平台库、资源与子进程一起打包。cef-rs 列出了 Windows、Linux、macOS 的 x64 和 ARM64 支持，并提供应用捆包示例。 | 推荐先验证这条路线。桌面和网页可共用 DOM 与 CSS，能逐项迁移 React 组件；托盘、文件保存、剪贴板、导航限制及窗口的 IPC 授权仍需由宿主实现。[cef-rs](https://github.com/tauri-apps/cef-rs) · [CEF 分发说明](https://github.com/chromiumembedded/cef/blob/master/docs/general_usage.md) · [Leptos](https://github.com/leptos-rs/leptos) |
| Tauri/Wry 和系统 WebView | Windows 可捆绑固定版本 WebView2。macOS 使用系统 WebKit。Linux 默认 Debian 包依赖 WebKitGTK 4.1 和 GTK，目标机缺包时需要另行提供。 | 多种浏览器引擎需分别验证终端输入、剪贴板和文件拖放。通用 Linux 离线分发需要额外解决 WebKitGTK 依赖。[系统引擎](https://v2.tauri.app/reference/webview-versions/) · [Windows 离线配置](https://v2.tauri.app/distribute/windows-installer/) · [Debian 依赖](https://v2.tauri.app/distribute/debian/) |
| egui/eframe 原生界面 | 可编译为桌面程序，也支持编译到 Wasm。Linux 仍需要适用的窗口与图形系统。 | 需重写 DOM 控件、编辑器集成和样式。上游记录了 Web 版页面内搜索、移动文本输入和无障碍方面的限制，直接影响共享网页的体验。[eframe 平台与限制](https://github.com/emilk/egui/blob/main/crates/eframe/README.md) |

2026-12-01 查询 GitHub，各项目均在前一日有推送。cef-rs 约 500 stars，适合参照其捆包样例；egui 约 3.26 万、Wry 约 5100、Leptos 约 2.16 万。cef-rs、egui 和 Wry 提供 MIT 或 Apache-2.0 许可，Leptos 为 MIT。CEF 使用 BSD 许可，其二进制所带的 Chromium 与第三方许可文件也需要随包交付。[cef-rs](https://github.com/tauri-apps/cef-rs) · [egui](https://github.com/emilk/egui) · [Wry](https://github.com/tauri-apps/wry) · [Leptos](https://github.com/leptos-rs/leptos) · [CEF 随附文件说明](https://github.com/chromiumembedded/cef/blob/master/docs/general_usage.md)

## 验收建议

- 在断网的四个平台上从正式安装包启动，分别验证工作台页面与桌面权限、托盘关闭再打开、剪贴板和另存为。浏览器从另一台设备访问门户和快传，验证中文输入、键盘导航、上传和下载。桌面截图与交互需另跑窗口回归，HTTP 重放只能覆盖请求与响应。
- Linux 两个架构分别在最低支持的桌面环境启动并检查所有 ELF 文件的动态依赖和 glibc 版本；覆盖麒麟实际使用的版本。当前打包脚本已声明 GTK、NSS、音频和图形库。随包 CEF 能解决浏览器运行时分发，系统 ABI 兼容性仍需实测。macOS 验证签名后的主程序、Framework 和 helper 能从 DMG 安装后启动。[现有 Debian 打包](../../scripts/make-deb.py) · [现有发行矩阵](../../.github/workflows/build.yml)
- 在迁移 CodeMirror、xterm 和 noVNC 前确定第三方库边界。Rust/Wasm 可调用随包浏览器库；如果这些第三方实现也必须换用 Rust，需要分别证明编辑、终端控制序列与图形会话等价。当前产物已包含浏览器依赖，是否完成替换应从打包清单和端到端测试判断。[依赖清单](../../package.json)
