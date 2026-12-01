# Rust 迁移交接

当前对照版本为 3.1.2。先读[用户确认的交付约定](DECISIONS.md)与[总体进度](MAP.md)。跟随 rust-anything 5.1.0 的 whole-app 流程，再查[单元差异报告](PORT_MAP.md)。

共享服务的开发验证入口在 [app](app)。运行记录和重放时每个进程分别设置全新的 `DEVKIT_PROJECT_DATA`，避免前一次运行留下的配置锁影响新实例。Windows 原生可执行文件名为 `start.exe`，Unix 为 `start`。[最近一次本机记录](app-cases/replay-report.md)显示仍由旧版处理的请求比例。

[经纬度配置](geo-config-rs)与[剪贴板长度校验](clipboard-formats-rs)已形成原生库。接入工作台及会话界面后，须用真实用户入口验证选项恢复、缓存命中和超限提示。

[原生桌面](desktop)目前能进行 Base64、URL 编解码和 SHA 文本摘要。其余工作台功能、共享网页、独立服务与远端管理尚待迁移。手动运行分支上的 Build and release DevKit 工作流可以取得名为 `rust-preview-*` 的四平台原生桌面预览制品。安装包内的 `THIRD-PARTY.txt` 列出对应平台的许可信息。Linux 在应用私有目录携带 [Rust X11 键盘适配库](x11-keyboard)，构建流程先启动解包后的应用，再用发行版键盘库对照布局切换、修饰键和按键字符。
