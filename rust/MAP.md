# DevKit 全项目 Rust 迁移清单

基线为 3.1.2（`617a1cc`）。在该提交的 Git 源码快照运行 `rust-anything analyze . --lang ts --whole-app --json`，版本为 5.1.0。工具识别 226 个单元，其中 55 个 ready、28 个 caution、141 个 keep、2 个 blocked。keep 中包含应用界面，仍在本次改写范围内。工具把部分测试服务器识别为入口，运行时覆盖应以桌面主进程、工作台、共享门户、快传网页、独立服务、后台工作进程和 SSH 助手的实际调用路径为准。

## 当前入口及验收

| 阶段 | 当前证据 | 完成条件 |
| --- | --- | --- |
| 原版行为 | 共享服务的 69 个固定录制全部通过，回退 0 次。补充的 47 项对照中，Rust 直接处理 37 项；另有 18 项文件类型、GET 和 HEAD 响应对照。已验证匿名写入遭拒后的磁盘和内存状态；真实登录会话仍依赖原版。[独立门户预览](app)可以在没有 Node 的环境中提供静态页面与匿名会话。 | 继续核验授权后读写、配置迁移、文件、桌面交互以及故障处理。 |
| 原生桌面 | [native-workbench](native-workbench) 提供 49 款离线工具和 23 个本机共享栏目入口。总览、搜索、独立任务、文本文件操作、偏好和配置备份在 Rust 窗口中运行。见 [3.1.3 总览像素对照](ui-reference/overview-3.1.3.md)。 | 3.1.3 有 108 款工具。其余工具、共享栏目专用操作、桌面共享发布和托盘仍需迁移，各平台需分别验收。 |
| 网页源码及对照 | 保留的 TypeScript Worker 使用 [Rust/Wasm](text-binding)；首页组件、搜索等有[原版对照](ui-home)。原 `hash`、`tools` 模块以及 Blitz [静态渲染实验](ui-render-check/README.md)可独立验证。 | 网页代码、渲染实验不是桌面安装包。需区分单元对照、生产路径和真实窗口结果。 |
| 独立服务与远端 | 原版已有 `ssh-agent` 的 Rust/Wasm 分派模块，独立服务宿主仍需要 Node.js 24+。[运行条件](research/remote-runtime.md) | 对照路由、权限、存储格式和后台进程生命周期，逐个平台验证免安装启动与升级。 |
| 发行 | 四个匹配主机构建原生安装包，安装/解包后运行 `--self-check`；`bundle:all` 只汇总带匹配凭据的成品。Node 服务 ZIP 另行制作。 | 检查各目标实际产物、离线图形启动与交互；矩阵配置本身不是成功记录。 |

## 首批单元

工具排序曾接入网页工具库与全局搜索；进制转换另有原生桌面入口。服务公开资源清单由门户使用。在静态首页渲染实验中，识别框已恢复原版的 74px 高度和中文占位提示，见[宽窄屏实测](ui-render-check/README.md)；这不是原生桌面已提供总览的证据。

总览手势、经纬度配置、Unicode 转义和匿名读取曾在相应网页或服务入口与原版对照。原生宿主现在取代 Electron；它不加载旧网页工作台。独立服务的宿主仍是 Node。

[原生 Rust 桌面](native-workbench)支持进制单行输入、分段选项方向键、输入和结果区的最大化／还原，以及失败后查看上次结果。相同 Chromium 宿主之间的旧比较不再作为候选验收；独立 Rust 结果页仍需单独测量。[整窗像素报告与方法](ui-reference/README.md)

[已确认的交付约定](DECISIONS.md)规定随包功能组件使用 Rust，远端使用已有的 SSH 和业务环境。

经纬度配置验证、计算缓存签名以及剪贴板长度检查已有 Rust 实现。开发用 N-API 绑定负责和 TypeScript 原版对照。[单元测量结果](PORT_MAP.md)列出对应源码、导出和差异用例数。网页 Worker 和会话恢复通过 Wasm 调用选项校验与缓存签名。保留的 VNC/RDP 网页代码使用 [Rust/Wasm 剪贴板校验](clipboard-binding)，历史离线窗口检查覆盖中文、孤立代理项和编码上限。当前原生桌面不提供 VNC 或 RDP 客户端。

分析器在 **3.1.2 基线**将 `electron/`、`scripts/` 标为 blocked。以下目录名、分类及勾选保留当时的单元清单，不能用来定位当前启动文件。原统计 80 组依赖中，5 组有较完整候选、3 组部分匹配、1 组无匹配、71 组待调查。勾选项只表示单元对照；产品入口和发行范围以上表为准。

## 在隔离环境重放

先运行 `npm ci --ignore-scripts` 和 `npm run build`。在一次性进程中设置 `HOST=127.0.0.1`、`DEVKIT_SHARE_PROJECTS=true`、`DEVKIT_PROJECT_PASSWORD=devkit-fixture-only` 和指向全新临时目录的 `DEVKIT_PROJECT_DATA`。测试使用合成口令并由工具选择临时端口。

运行 `rust-anything app replay .` 重放原版。验证候选二进制时使用 `rust-anything app replay . --build <候选程序>`。[输入](recordings/sharing-inputs.jsonl)和[响应](app-cases/http/)随分支保存。更新基线时使用 `rust-anything app record . --http --inputs rust/recordings/sharing-inputs.jsonl --ready-timeout 12 --ready "HEAD /" -- node server/start.mjs`。PowerShell 下若 npm 启动脚本吞掉分隔符，可直接调用其打包的 rust-anything.exe。

## 分析器单元清单

### 批次 0

- [ ] `shared/` (caution)
- [ ] `src/ActionPopover.tsx` (keep)
- [ ] `src/FileMeta.tsx` (keep)
- [ ] `src/LanHostMenu.tsx` (keep)
- [ ] `src/NginxHelpTip.tsx` (keep)
- [ ] `src/NoticeList.tsx` (keep)
- [ ] `src/NumberStepper.tsx` (keep)
- [ ] `src/PathSummary.tsx` (keep)
- [ ] `src/ResultPager.tsx` (keep)
- [ ] `src/ResultSelection.tsx` (keep)
- [ ] `src/Skeleton.tsx` (keep)
- [ ] `src/TextControl.tsx` (keep)
- [ ] `src/board-canvas.ts` (caution)
- [x] `src/clipboard-formats.ts` (ready)
- [ ] `src/colors.ts` (ready)
- [ ] `src/file-base64.ts` (caution)
- [ ] `src/files.ts` (caution)
- [ ] `src/generators.ts` (ready)
- [ ] `src/knowledge-markdown.ts` (ready)
- [ ] `src/logs-filter.worker.ts` (ready)
- [ ] `src/motion-primitives.ts` (ready)
- [ ] `src/nginx-language.ts` (ready)
- [ ] `src/platform-keys.ts` (ready)
- [ ] `src/publisher-pickups.ts` (ready)
- [ ] `src/regex-replace.ts` (caution)
- [ ] `src/result-model.ts` (ready)
- [ ] `src/select-menu.ts` (ready)
- [ ] `src/surface-visibility.ts` (caution)
- [ ] `src/tab-navigation.ts` (keep)
- [ ] `src/themes.ts` (ready)
- [ ] `src/time-conversion.ts` (ready)
- [ ] `src/vendor/` (caution)

### 批次 1

- [ ] `electron/` (blocked)
- [ ] `server/` (caution)
- [ ] `src/ApiSchemaView.tsx` (keep)
- [ ] `src/ChangePreview.tsx` (keep)
- [ ] `src/DisplayMode.tsx` (keep)
- [ ] `src/FloatingDetails.tsx` (keep)
- [ ] `src/ManualCopy.tsx` (keep)
- [ ] `src/NavigationSheet.tsx` (keep)
- [ ] `src/TodoOutline.tsx` (keep)
- [ ] `src/api-debug-draft.ts` (caution)
- [ ] `src/http-builder.ts` (ready)
- [ ] `src/http-model.ts` (ready)
- [ ] `src/knowledge-language.ts` (ready)
- [ ] `src/nginx-help.ts` (caution)
- [ ] `src/project-comparison.ts` (caution)
- [ ] `src/structured-diff.ts` (ready)
- [ ] `src/todo-syntax-actions.ts` (caution)
- [ ] `src/tool-card-motion.ts` (keep)
- [ ] `src/utilities.ts` (ready)
- [ ] `src/vnc-bitmap.ts` (ready)
- [ ] `src/vnc-clipboard.js` (ready)
- [ ] `src/workspace-remote.ts` (ready)

### 批次 2

- [ ] `scripts/` (blocked)
- [ ] `src/CodeEditor.tsx` (keep)
- [ ] `src/CodeEditorView.tsx` (keep)
- [ ] `src/HttpKeyValues.tsx` (keep)
- [ ] `src/HttpMultipart.tsx` (keep)
- [ ] `src/LicenseDetails.tsx` (keep)
- [ ] `src/MockScenarioRules.tsx` (keep)
- [ ] `src/Motion.tsx` (keep)
- [ ] `src/api-library.ts` (caution)
- [ ] `src/api-request.ts` (ready)
- [ ] `src/collab-api.ts` (keep)
- [ ] `src/http-api.ts` (ready)
- [ ] `src/knowledge-code-blocks.ts` (keep)
- [ ] `src/logs-api.ts` (ready)
- [ ] `src/monitor-api.ts` (ready)
- [ ] `src/ops-api.ts` (ready)
- [ ] `src/planning-share-api.ts` (ready)
- [ ] `src/project-api.ts` (ready)
- [ ] `src/todo-rendering.ts` (ready)
- [ ] `src/vnc-rfb.js` (ready)

### 批次 3

- [ ] `src/ApiDocumentation.tsx` (keep)
- [ ] `src/ApiRegression.tsx` (keep)
- [ ] `src/LocalFilePicker.tsx` (keep)
- [ ] `src/MockDatasetEditor.tsx` (keep)
- [ ] `src/SegmentedControl.tsx` (keep)
- [ ] `src/ToastStack.tsx` (keep)
- [ ] `src/TodoTextEditor.tsx` (keep)
- [ ] `src/TransferLinkSettings.tsx` (keep)
- [ ] `src/api-formats.ts` (ready)
- [ ] `src/api-schema-validation.ts` (caution)
- [ ] `src/direct-transfer.ts` (caution)
- [ ] `src/git-api.ts` (keep)
- [ ] `src/knowledge-api.ts` (keep)
- [ ] `src/lan-api.ts` (ready)
- [ ] `src/project-components.tsx` (keep)

### 批次 4

- [ ] `src/AboutDetails.tsx` (keep)
- [ ] `src/ApiEndpointEditor.tsx` (keep)
- [ ] `src/ApiProjectSettings.tsx` (keep)
- [ ] `src/AuditReleaseWorkspace.tsx` (keep)
- [ ] `src/ContainersWorkspace.tsx` (keep)
- [ ] `src/CronJobsWorkspace.tsx` (keep)
- [ ] `src/DbWorkbench.tsx` (keep)
- [ ] `src/DesktopClose.tsx` (keep)
- [ ] `src/EnvVaultWorkspace.tsx` (keep)
- [ ] `src/GitDelivery.tsx` (keep)
- [ ] `src/GitFileGroup.tsx` (keep)
- [ ] `src/GitHostControls.tsx` (keep)
- [ ] `src/HostInventory.tsx` (keep)
- [ ] `src/HttpRequestInput.tsx` (keep)
- [ ] `src/KnowledgeVersions.tsx` (keep)
- [ ] `src/LanDiscovery.tsx` (keep)
- [ ] `src/LegacySshImport.tsx` (keep)
- [ ] `src/MockResponseEditor.tsx` (keep)
- [ ] `src/ProjectComparison.tsx` (keep)
- [ ] `src/PublisherPickup.tsx` (keep)
- [ ] `src/RunbooksWorkspace.tsx` (keep)
- [ ] `src/SessionProtocolFields.tsx` (keep)
- [ ] `src/SftpPanel.tsx` (keep)
- [ ] `src/api-validation.worker.ts` (ready)
- [ ] `src/git-graph.ts` (ready)
- [ ] `src/jar-api.ts` (ready)
- [ ] `src/knowledge-drafts.ts` (ready)
- [ ] `src/lan-protocols.ts` (ready)
- [ ] `src/nginx-api.ts` (caution)
- [ ] `src/remote-clipboard.ts` (ready)
- [ ] `src/schema-sample.ts` (ready)
- [ ] `src/sftp-sites.ts` (ready)
- [ ] `src/vnc-channel.ts` (caution)

### 批次 5

- [ ] `src/Confirmation.tsx` (keep)
- [ ] `src/ImpactGraph.tsx` (keep)
- [ ] `src/JarReplaceDialog.tsx` (keep)
- [ ] `src/JarRuntimeSettings.tsx` (keep)
- [ ] `src/JarStartupDialog.tsx` (keep)
- [ ] `src/NginxControls.tsx` (keep)
- [ ] `src/NginxLogs.tsx` (keep)
- [ ] `src/SessionClipboard.tsx` (keep)
- [ ] `src/VncSession.tsx` (keep)
- [ ] `src/analysis/` (keep)
- [ ] `src/catalog.ts` (ready)
- [ ] `src/developer.ts` (caution)
- [ ] `src/extended.ts` (caution)
- [x] `src/geo-config.ts` (ready)
- [ ] `src/geography.ts` (caution)
- [ ] `src/http-code.ts` (ready)
- [ ] `src/mock-data.ts` (ready)
- [ ] `src/practical.ts` (ready)
- [ ] `src/rdp-client.ts` (caution)
- [ ] `src/record-tools.ts` (ready)
- [ ] `src/sftp-queue.ts` (caution)
- [ ] `src/tools.ts` (caution)
- [ ] `src/type-samples.ts` (ready)
- [ ] `src/visual-tools.ts` (ready)
- [ ] `src/wasm/` (caution)

### 批次 6

- [ ] `src/ApiDebug.tsx` (keep)
- [ ] `src/ColorWorkbench.tsx` (keep)
- [ ] `src/ConfigFilesDialog.tsx` (keep)
- [ ] `src/GitReview.tsx` (keep)
- [ ] `src/JarConsole.tsx` (keep)
- [ ] `src/NetDiagWorkspace.tsx` (keep)
- [ ] `src/RemoteDesktop.tsx` (keep)
- [ ] `src/ResultView.tsx` (keep)
- [ ] `src/RoutingProfileDialog.tsx` (keep)
- [ ] `src/SftpSitePane.tsx` (keep)
- [ ] `src/Sharing.tsx` (keep)
- [ ] `src/ToolOptions.tsx` (keep)
- [x] `src/discovery.ts`（工具库与全局搜索共用 Rust 索引，2,223 组排序对照）
- [ ] `src/file-digest.ts` (caution)
- [ ] `src/lan-import.ts` (ready)
- [ ] `src/tool-experience.ts` (ready)
- [ ] `src/tool-presentation.ts` (caution)
- [ ] `src/tool-routing.ts` (caution)
- [ ] `src/tool.worker.ts` (ready)
- [ ] `src/ui.ts` (ready)
- [ ] `src/workbench.ts` (ready)
- [ ] `src/workspace-link-format.ts` (ready)

### 批次 7

- [ ] `src/CategoryNavigation.tsx` (keep)
- [ ] `src/ConfigStorage.tsx` (keep)
- [ ] `src/FileChecksums.tsx` (keep)
- [ ] `src/GatewayWorkspace.tsx` (keep)
- [ ] `src/GeoWorkbench.tsx` (keep)
- [ ] `src/GitHistory.tsx` (keep)
- [ ] `src/LanHostImport.tsx` (keep)
- [ ] `src/MotionShadowWorkbench.tsx` (keep)
- [ ] `src/Settings.tsx` (keep)
- [ ] `src/SftpWorkbench.tsx` (keep)
- [ ] `src/SharedWorkspaceNavigation.tsx` (keep)
- [ ] `src/SharedWorkspaceOrder.tsx` (keep)
- [ ] `src/ToolInput.tsx` (keep)
- [ ] `src/ToolRecipes.tsx` (keep)
- [ ] `src/ToolResult.tsx` (keep)
- [ ] `src/VisualWorkbench.tsx` (keep)
- [ ] `src/detection.ts` (caution)
- [ ] `src/workspace-links.tsx` (keep)

### 批次 8

- [ ] `src/CommandPalette.tsx` (keep)
- [ ] `src/GitMerge.tsx` (keep)
- [ ] `src/GitStashes.tsx` (keep)
- [ ] `src/RoutingWorkspace.tsx` (keep)
- [ ] `src/ScreenshotBoard.tsx` (keep)
- [ ] `src/SftpSession.tsx` (keep)
- [ ] `src/SmartOpen.tsx` (keep)
- [ ] `src/SshTerminal.tsx` (keep)
- [ ] `src/ToolWorkspace.tsx` (keep)
- [ ] `src/related-workspaces.tsx` (keep)

### 批次 9

- [ ] `src/ApiWorkspace.tsx` (keep)
- [ ] `src/FileShares.tsx` (keep)
- [ ] `src/GitWorkspace.tsx` (keep)
- [ ] `src/HostPathPicker.tsx` (keep)
- [ ] `src/KnowledgeReader.tsx` (keep)
- [ ] `src/KnowledgeResourcePicker.tsx` (keep)
- [ ] `src/LanHosts.tsx` (keep)
- [ ] `src/LogCenter.tsx` (keep)
- [ ] `src/MockService.tsx` (keep)
- [ ] `src/MonitorCenter.tsx` (keep)
- [ ] `src/Overview.tsx` (keep)
- [ ] `src/ProjectOverview.tsx` (keep)
- [ ] `src/QuickTransfer.tsx` (keep)
- [ ] `src/RelayWorkspace.tsx` (keep)
- [ ] `src/ServiceProjects.tsx` (keep)
- [ ] `src/TodoSyntaxActions.tsx` (keep)

### 批次 10

- [ ] `src/CollaborationPage.tsx` (keep)
- [ ] `src/HttpWorkbench.tsx` (keep)
- [ ] `src/JarCenter.tsx` (keep)
- [ ] `src/KnowledgeEditor.tsx` (keep)
- [ ] `src/NginxCenter.tsx` (keep)
- [ ] `src/ProjectCenter.tsx` (keep)
- [ ] `src/TodoLists.tsx` (keep)
- [ ] `src/transfer-page.tsx` (keep)

### 批次 11

- [ ] `src/KnowledgeBase.tsx` (keep)

### 批次 12

- [ ] `src/App.tsx` (keep)
- [ ] `src/SharedPortal.tsx` (keep)

### 批次 13

- [ ] `src/main.tsx` (keep)
- [ ] `src/project-portal.tsx` (keep)
