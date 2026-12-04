<!-- README.md 由 scripts/update-readme.mjs 生成。请修改本模板，不要直接编辑根目录 README。 -->
# DevKit · 开发者工具箱

**v{{VERSION}}** · {{PROJECT_AUTHOR}} · [{{PROJECT_EMAIL}}](mailto:{{PROJECT_EMAIL}}) · [{{PROJECT_LICENSE}} 许可证](LICENSE)。个人学习等非商业用途可按许可证使用；商业用途需另行取得授权。此前按 MIT 发布的代码仍适用原授权。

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

从对应版本的发行附件选择 `DevKit_ProjectCenter_{{VERSION}}_node24.zip`，在服务主机解压并准备 Node.js 24+。保留 ZIP 目录结构，**无需 `npm install`**。在解压根目录启动；首次选择至少一个栏目并配置专用口令（至少 8 位）。以下示例仅在本机开放项目中心：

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

{{PACKAGE_TABLE}}

- **单平台：** `bundle:host` 在当前支持的主机上制作同一种安装包，不生成解压版。脚本检查安装/解包/挂载后的文件清单及可执行文件摘要，再用空 `PATH` 运行 `--self-check`。macOS 应用使用 ad-hoc 签名，不是 Developer ID 签名或 Apple 公证。麒麟 V10 的图形库、glibc 与实际启动需在目标机确认，见[麒麟离线安装说明](docs/kylin-offline-install.md)。
- **汇总：** `npm run bundle:all` 只汇总四个平台已经构建的当前版本安装包及其 `.build.json`。缺少目标或源码指纹、架构、大小、摘要不符会失败；不会在一台机器上跨平台补建。汇总目录含 `SHA256SUMS` 和 `release.json`，可运行 `npm run verify:release` 复核。服务 ZIP 另行制作、另有 `PROJECT-SERVER-SHA256SUMS`。
- **文档：** 打包与汇总前生成 README，失败即停止。原生安装包内附 README、许可证与第三方声明；专题指南随发行合集目录和独立服务 ZIP 提供。已安装程序旁没有 `docs/` 时可在同版本仓库查阅。清理历史产物前可先运行 `npm run clean:artifacts -- --dry-run`。
- **发布：** [Actions 工作流](https://github.com/suyh1/DevKit/actions/workflows/build.yml)分别构建四个平台；`full_regression` 用于附加独立服务检查，不启动旧桌面。标签须匹配 `package.json` 版本，并维护 `docs/releases/<版本号>.md`。`X.Y.Z-rust.N` 按预发布处理。实际可下载版本和附件以 [GitHub Releases](https://github.com/suyh1/DevKit/releases) 为准，旧版同名格式并不证明内含原生工作台。

## 网页源码目录与迁移对照

以下清单来自保留的 TypeScript 工作台注册表：**{{CATEGORY_COUNT}} 类、{{TOOL_COUNT}} 个离线工具**，其任务模型最多 {{MAX_TASKS}} 个任务。清单用于维护源码和逐项对照 **3.1.2**；不是原生安装包的功能列表，也不代表项目中心服务向访客开放这些离线工具。桌面的实际四个工具见上文，门户中可见的栏目取决于主机授权。

{{TOOL_CATALOG}}

### 源码中的工作台模块

{{WORKSPACE_MODULES}}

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