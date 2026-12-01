# Rust 迁移交接

当前对照版本为 3.1.2。先读[用户确认的交付约定](DECISIONS.md)与[总体进度](MAP.md)。跟随 rust-anything 5.1.0 的 whole-app 流程，再查[单元差异报告](PORT_MAP.md)。

共享服务的开发验证入口在 [app](app)。运行记录和重放时每个进程分别设置全新的 `DEVKIT_PROJECT_DATA`，避免前一次运行留下的配置锁影响新实例。Windows 原生可执行文件名为 `start.exe`，Unix 为 `start`。[最近一次本机记录](app-cases/replay-report.md)显示仍由旧版处理的请求比例。

[经纬度配置](geo-config-rs)已有原生库，工作台通过[浏览器绑定](geo-binding)校验保存的选项，并计算与原版相同的结果缓存签名。桌面和网页会话的文本剪贴板已接入 [Rust/Wasm 长度校验](clipboard-binding)。离线 Electron 用真实面板和 Ctrl+V 检查超限提示，发送端使用本地测试替身。

用户要求逐屏复用原版排版、CSS、字体和图标。[原生手绘桌面试验](desktop)已退出分支打包工作流。历史四平台编译和 X11 输入对照记录在 [Actions](https://github.com/suyh1/DevKit/actions/runs/46589263610)。

当前工作台的 Base64、URL、Unicode 转义和文本 SHA 通过 [Rust/Wasm](text-binding) 执行。首页共享快捷卡由 [Rust](ui-home) 生成内部节点及 Lucide SVG，宿主连接原来的搜索和导航回调。[参考采集器](ui-reference)以实际 Electron 初始状态为准；[Blitz 检查器](ui-render-check)用于核对独立 Rust 渲染器的布局与像素。完整客户端、共享服务及远端助手的迁移进度见[清单](MAP.md)。

总览与工具库的滚轮、触摸判定已接入 Rust。独立渲染器使用原版 HTML 和 CSS，在可见图层使用反色等滤镜时选择 Tiny-Skia。切换桌面宿主之前，仍需修复窄屏容器查询布局和文本框占位文字、固有高度，并用原控件验证输入与导航。[渲染实测](ui-render-check/README.md)

共享服务在 69 个固定请求中有 46 个直接使用 Rust 响应。开发入口仍会启动原版 Node 服务。后续迁移登录会话与授权后读写时，要同时核验持久化副作用、配置兼容及会话过期行为，成功响应和错误响应都需要独立对照。
