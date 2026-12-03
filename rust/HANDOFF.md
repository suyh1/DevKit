# Rust 迁移交接

基线为 3.1.2（`617a1cc`）。先读[最终桌面交付决定（ADR-007）](DECISIONS.md)及[总体清单](MAP.md)。下列三个入口不可互换：

| 入口 | 下一步验证 |
| --- | --- |
| [`native-workbench`](native-workbench)：源码、安装包唯一桌面程序，无 Electron 回退 | 运行本机 `start-preview` 脚本或 `npm run desktop`，检查进制、Base64、URL、Unicode。用 `npm run test:desktop` 检查原生控件；另在真实窗口核对键盘、滚动、主题、输入法。 |
| [`server/start.mjs`](../server/start.mjs)：独立 Node.js 24+ 项目中心及浏览器门户 | 指定临时 `DEVKIT_PROJECT_DATA`，在回环地址启动，用新口令和最小栏目授权检查登录、权限与读写；与桌面安装包分开验证。 |
| [`app`](app)：Rust 服务迁移验证入口，`--portal-preview dist` 只预览已构建的公开资源 | 用独立临时目录重放固定 HTTP 用例。[重放报告](app-cases/replay-report.md)中的 69/69、0 回退只针对这批请求；不能代替真实授权操作。 |

## 下一步先分清证据

- [原生像素检查](ui-reference/README.md)用固定版本的参考 PNG 和元数据，对照同机真实原生程序的内容帧。必须同时报告程序摘要、平台、视口、主题、输入和差异数。旧同引擎零差异、静态 HTML 的 [Blitz 渲染实验](ui-render-check/README.md)以及控件自检均不是此项验收。
- [迁移清单](MAP.md)和[单元对照](PORT_MAP.md)记录网页 Wasm、经纬度配置、剪贴板协议、搜索等历史或局部结果；接入网页 Worker 不等于原生窗口已提供工具。早期 [egui 试验](desktop)不随包分发。
- 安装包用当前系统/架构构建，执行安装、解包或挂载后的原生自检；只有四份与当前源码匹配的凭据才能汇总。Windows 安装验证不能代替 Linux、麒麟实机或 macOS 验证。不要把本地 `artifacts/` 中遗留的解压版、旧 `.build.json` 或历史截图混入发行。