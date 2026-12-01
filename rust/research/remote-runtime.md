# 独立服务与远端主机的运行条件

## 3.1.2 的交付边界

| 角色 | 当前运行条件 | Rust 版本需验证的行为 |
| --- | --- | --- |
| 独立服务宿主 | 解压 ZIP 后由宿主的 Node.js 24+ 启动，无需 npm install。浏览器访客直接打开网页。 | 在四个平台的干净环境解压、断开互联网、启动发行包，用同一份旧配置检查登录、路由、文件、授权、重启和数据迁移。[打包入口](../../scripts/package-project-server.py)、[启动入口](../../server/start.mjs) |
| SSH 管理目标 | Windows x64、Linux x64 和 Linux ARM64 的便携 Node、管理脚本及 Wasm 随发行包分发。目标已有 SSH，账号可写入并执行用户目录文件。平台探测只识别 Windows 和 Linux。 | 发行包携带匹配架构的原生助手，复用 SSH 登录和已有权限。对各目标验证首次部署、重复部署、升级、中断重试、只读目录、损坏文件及关闭会话。若支持 macOS ARM64 远端，须补齐探测与管理器覆盖。[平台资产](../../server/ssh-node-runtimes.mjs)、[部署入口](../../server/ssh-workspace-deploy.mjs)、[现有 Rust 请求分派](../ssh-agent) |
| 被管理的业务 | 启动 JAR 要有兼容 Java，npm 项目要有指定 Node 与 npm，解释器脚本依赖所选解释器，管理 Nginx 要有对应实例和配置。系统自启还需要相应 OS 服务和账号权限。 | 目标缺少业务程序时保留检测与报错。若要求 DevKit 供应这些运行环境，需明确业务所需版本、模块与系统范围，否则无法验证任意项目均可运行。[共享权限与前提](../../docs/workspace-sharing.md)、[平台自启](../../server/jar-autostart.mjs) |
| Git 和远程桌面 | Git 在操作所在主机查找可执行文件。桌面 VNC 已内置，RDP 因平台而使用系统或第三方客户端，网页 RDP 依赖 guacd。连接的远端须提供协议服务。 | 要实现调用者都无需安装额外客户端，需单独处理 Git、RDP 客户端和网页网关的分发或协议实现，并验证凭据、剪贴板、文件盘以及异常返回。[Git 命令查找](../../server/git-command.mjs)、[远程桌面说明](../../docs/workspace-sharing.md) |

## 原生服务和传输可行性

Rust 官方提供四个目标的标准库与工具链支持。可为独立服务和 SSH 助手各生成对应平台的原生二进制。发布验收需要在最低支持的系统运行实际产物，检查动态库、证书和平台特定的系统调用。Linux GNU 产物受构建环境的 glibc 版本影响，编译目标受支持并不能证明能在麒麟目标机启动。[Rust 平台支持表](https://doc.rust-lang.org/rustc/platform-support.html)

Axum（MIT）提供 HTTP 路由，russh（Apache-2.0）提供异步 SSH 客户端、认证和会话通道，配套示例覆盖 SFTP。两者可作为库随服务编译。现有工作台的口令继承、访客授权和主机指纹流程属于应用行为，仍需逐项对照。SSH 测试还应覆盖密钥格式、跳板连接、禁用 SFTP 时的现有传输路径、超时和取消后的资源释放。[Axum 上游](https://github.com/tokio-rs/axum)、[russh 上游](https://github.com/Eugeny/russh)、[现有共享工作台约定](../../docs/workspace-sharing.md)

现有独立服务清单会记录 `nodeRuntimeIncluded: false`、宿主 Node 版本要求和三种远端运行时。原生发行应分别记录宿主与目标助手的平台、架构、校验值和实际启动命令，由干净机器使用解压后的产物执行验收。四份宿主二进制可以在同一多平台 ZIP 或各平台独立 ZIP 中交付，最终产物名与下载说明应和发行校验器一致。[当前发行清单生成](../../scripts/package-project-server.py)、[现有发行校验](../../scripts/release-integrity.mjs)
