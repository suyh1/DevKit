# Rust 迁移交接

当前对照版本为 3.1.2。先读[用户确认的交付约定](DECISIONS.md)与[总体进度](MAP.md)。跟随 rust-anything 5.1.0 的 whole-app 流程，再查[单元差异报告](PORT_MAP.md)。

共享服务的开发验证入口在 [app](app)。运行记录和重放时每个进程分别设置全新的 `DEVKIT_PROJECT_DATA`，避免前一次运行留下的配置锁影响新实例。Windows 原生可执行文件名为 `start.exe`，Unix 为 `start`。[最近一次本机记录](app-cases/replay-report.md)显示仍由旧版处理的请求比例。

[经纬度配置](geo-config-rs)与[剪贴板长度校验](clipboard-formats-rs)已形成原生库。接入工作台及会话界面后，须用真实用户入口验证选项恢复、缓存命中和超限提示。

用户要求逐屏复用原版排版、CSS、字体和图标。[原生手绘桌面试验](desktop)已退出分支打包工作流。历史四平台编译和 X11 输入对照记录在 [Actions](https://github.com/suyh1/DevKit/actions/runs/46589263610)。

当前工作台的 Base64、URL 和文本 SHA 通过 [Rust/Wasm](text-binding) 执行。首页共享快捷卡由 [Rust](ui-home) 生成内部节点及 Lucide SVG，宿主连接原来的搜索和导航回调。[参考采集器](ui-reference)以实际 Electron 初始状态为准；[Blitz 检查器](ui-render-check)用于核对独立 Rust 渲染器的布局与像素。完整客户端、共享服务及远端助手的迁移进度见[清单](MAP.md)。
