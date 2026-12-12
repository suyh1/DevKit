# 功能开发与设计约定

- 新增或修改插件时，两个仓库都可用的情况下可从 DevKit 运行 `npm run dev:plugins -- --changed` 检查未提交的插件源码。已提交或仅改宿主、SDK 时按目录名指定插件。加 `--smoke` 做 Electron 联调，Linux 无显示器时加 `xvfb-run -a` 前缀。入口、示例与隔离规则见[跨仓库联调](docs/plugin-development.md)。

- 从使用者要完成的任务出发设计界面和成果。用用户熟悉的叫法，把主要操作和结果放在用户预期的位置；保存或导出前说明会生成什么、放在哪里，完成后给出真实名称和位置。内部任务编号、临时目录和存储结构留在实现中。面向用户的时间按操作端本地时区显示和命名，直接调用服务时使用运行主机的时区。用真实场景走通操作、查找成果和失败重试，确认第一次使用也能理解。
- 恢复配置或应用变更时，能在当前会话生效的就直接完成。确需重启时，在确认界面说明影响，由应用保护未保存内容、自动退出并重新打开，随后显示结果或提供重试入口。禁止把手动退出、重新打开软件作为桌面操作的必经步骤。
- 桌面端、共享网页和独立快传页的业务提示、确认和错误一律使用 DevKit 界面。需要确认时复用主题确认框，操作结果用应用通知或在入口附近显示。主窗口尚未就绪时使用 DevKit 主题提示窗口。禁止用 Electron 的 `dialog.showMessageBox`、`dialog.showMessageBoxSync`、`dialog.showErrorBox`、浏览器的 `alert`、`confirm`、`prompt` 或平台原生消息框呈现业务提示。文件和目录选择、另存为使用系统选择器，普通浏览器的标签页关闭和刷新由浏览器提供草稿保护。
- 新建或扩展工作台时主动复用 Floating Navbar、Bento Grid、Segmented、Marquee、Aurora、Skeleton。导航、总览、模式选择、超长名称、核心区域背光和异步加载分别使用对应组件。
- 卡片优先采用跟随触点的 3D 倾斜与镜面反光、松手弹簧回正。胶囊形变、卡片与详情双向共享元素、图表磁吸与滚动数值、阻尼抽屉、流光边框、交错入场和按钮弹性按压按场景使用。具体交互及降级要求见 [动效规范](docs/ui-motion.md)。
- 每次新增或扩展工具、共享栏目或功能时，都要用典型输入检查总览的内容匹配，包括相关的本机工具和共享栏目。发现漏匹配、误匹配或打开后未带入合适的输入与模式时，在同一变更中补充或改进匹配规则，同步更新[总览内容匹配清单](docs/overview-matching.md)和对应的回归用例。

- 每次新增、修改或审查功能时，从设计到验收都要检查布局。按实际使用场景检查桌面、窄屏、分栏和多卡片并排时的可用宽高，覆盖长名称、长路径、状态提示、操作按钮以及插件启停或权限变化。确保文字和控件不重叠、不被裁切、不撑出容器，主操作始终可见或容易到达。发现问题要在同一变更中修复，并用实际渲染结果复查，补上对应的回归用例。见[布局检查](docs/ui-motion.md#布局检查)。

- 设计或审查含列表、队列、表格、历史或多步骤表单的功能时，分别用少量数据和接近实际使用上限的数据检查桌面与窄屏。核对提交、发送、保存、停止等主要操作的滚动距离和键盘顺序。长明细按需独立滚动或分页，批量操作明确本页、筛选结果与已选范围。验证方法见[大数据量交互检查](docs/ui-motion.md#大数据量交互检查)。

- 审查列表到详情的操作时，从列表首项和末项分别打开日志、控制台或编辑区，确认点击后无需再寻找目标，返回时保留筛选、页码、滚动位置和键盘焦点。

- 完整路径、简短说明和少量字段优先在当前位置展开，方便对照上下文。长输出、复杂编辑或会把主要操作推出视口的内容可使用独立面板。分别验证少量内容与大量内容时的实际占高。

- 日常开发直接在本地 `main` 分支进行，提交后推送到 `origin/main`。提交标题使用“英文摘要 / 中文摘要”，两种语言表达同一变更；有提交正文时也使用中英双语。

- 遇到不熟悉的功能，不要立即从零实现。先检索 Github 上维护活跃、许可证明确、Star 星数较多的同类开源项目，比较实现思路、依赖和已知问题。优先借鉴经过验证的设计，不要直接复制不兼容或来源不明的代码。

# 功能文档与打包约定

- 根目录英文 `README.md` 和简体中文 `README.zh-CN.md` 由 `scripts/update-readme.mjs` 生成，不直接编辑。
- 新增、删除或调整工具时，维护工具注册表中的名称、description 和 `src/catalog.ts` 分类；生成器读取与界面相同的注册表。按分类、工具和工作台模块标识同步维护 `scripts/readme-en.json` 中的英文目录。
- 修改工作台、项目中心、存储、部署或打包功能时，同步更新 `docs/README.en.template.md` 和 `docs/README.template.md` 中对应说明及相关专题文档。生成器不会从算法代码推断使用说明。
- 正式发行统一由 GitHub Actions 打包、校验并发布到 GitHub Releases。按以下顺序发版：
  1. 将升版提交推送到 `origin/main`，记下该提交的完整 SHA。
  2. 等该 SHA 对应的 [Build and release DevKit](.github/workflows/build.yml) 工作流成功，确认本次运行已构建并上传全部五个产物：Windows x64 安装包（`.exe`）、Linux amd64 和 Linux ARM64 安装包（各一份 `.deb`）、macOS Apple Silicon 安装包（`.dmg`，使用 ad-hoc 签名）和 Node.js 24 独立服务 ZIP。
  3. 给**通过上述验证的同一 SHA** 创建附注标签，标签名与该提交的 `package.json` 版本一致，再推送该标签到 `origin`。若发布内容有后续修改，先在最终提交上重新运行工作流，待五个产物全部成功后再给该提交打标签。
- 本地开发使用源码预览（`start-preview.cmd` / `start-preview-mac.command` / `start-preview-linux.sh`），打包命令供构建和排查使用。
- 以后所有修改或新增功能，必须同时考虑 **Windows x64、Linux amd64、Linux ARM64、macOS Apple Silicon (ARM64)** 四个平台：
  - 涉及路径、配置目录（macOS 打包版位于 `~/Library/Application Support/DevKit/configs/`，不写入 `.app` 内部）、进程探测与进程组管理（macOS 无 `/proc`，需使用 `ps`/`lsof`/`sysctl`）、可执行文件格式检查（PE / ELF / Mach-O）、系统自启（任务计划 / systemd / LaunchAgent）、原生依赖 prebuilds（如 `@serialport/bindings-cpp` 在 macOS 使用 `darwin-x64+arm64`）、托盘图标尺寸、系统快捷键及系统客户端调用时，必须在同一变更中补齐四平台分支或给出明确的平台提示与降级。
  - 新增平台相关能力或调整打包流程后，同步检查并更新 `scripts/release-integrity.mjs`、`scripts/clean-artifacts.mjs`、`.github/workflows/build.yml`、对应单测及 `docs/README.template.md`。
- 升版时在 `docs/releases/<版本号>.md` 编写面向使用者的中英双语更新介绍，先写 `## English`，再写 `## 简体中文`，两节覆盖相同的用户可见变化和功能入口，随版本提交。GitHub Release 使用标签对应的这份正文，并自动附上完整变更对比链接。
- 正式发行耗时目标为 5 分钟以内，以 GitHub Actions 收到版本标签触发工作流到 Release 可下载的时间为准。调整打包流程后按云端记录复核耗时。
- 常规提交和发行默认执行无窗口检查。涉及桌面交互时，按改动范围运行对应的 Electron 测试；需要完整窗口回归时，在 GitHub Actions 手动启用 `full_regression`。
- 所有发行打包入口必须在制作或汇总产物前完成 README 生成；生成失败应停止打包。Python 独立服务入口也应覆盖直接调用场景。
- 打包成功后调用 `scripts/clean-artifacts.mjs` 中的清理规则，按版本号仅保留本地最新两个版本的发行产物和配套文件。合集确认文件和构建凭据一致后清理重复副本。构建临时目录在使用完成后移除，配置数据及未知文件保留。
- 完成相关修改后运行 `npm run docs:update` 和 `npm run test:docs`；单独检查文档是否同步可运行 `npm run docs:check`。
