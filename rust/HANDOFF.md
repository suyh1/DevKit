# Rust 迁移交接

当前对照版本为 3.1.2。先读[用户确认的交付约定](DECISIONS.md)与[总体进度](MAP.md)。跟随 rust-anything 5.1.0 的 whole-app 流程，再查[单元差异报告](PORT_MAP.md)。

共享服务的开发验证入口在 [app](app)。运行记录和重放时每个进程分别设置全新的 `DEVKIT_PROJECT_DATA`，避免前一次运行留下的配置锁影响新实例。Windows 原生可执行文件名为 `start.exe`，Unix 为 `start`。[最近一次本机记录](app-cases/replay-report.md)显示仍由旧版处理的请求比例。

[经纬度配置](geo-config-rs)与[剪贴板长度校验](clipboard-formats-rs)已形成原生库。接入新的工作台及会话界面后，须用真实用户入口验证选项恢复、缓存命中和超限提示。现有工作台、共享网页、独立服务与远端管理尚待切换。打包矩阵当前生成原版架构的对照制品。
