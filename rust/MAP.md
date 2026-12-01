# DevKit 全项目 Rust 迁移清单

基线为 3.1.2（`617a1cc`）。在该提交的 Git 源码快照运行 `rust-anything analyze . --lang ts --whole-app --json`，版本为 5.1.0。工具识别 226 个单元，其中 55 个 ready、28 个 caution、141 个 keep、2 个 blocked。keep 中包含应用界面，仍在本次改写范围内。工具把部分测试服务器识别为入口，运行时覆盖应以桌面主进程、工作台、共享门户、快传网页、独立服务、后台工作进程和 SSH 助手的实际调用路径为准。

## 迁移顺序和验收

| 阶段 | 当前证据 | 完成条件 |
| --- | --- | --- |
| 原版行为 | 原版共享服务在隔离数据目录重放 69 个用例。Rust 处理符合条件的门户静态资源、未携带项目会话凭据的会话查询和未授权读取。69 个固定录制中，Rust 直接响应 46 个，23 个仍调用原版。另有 34 项对照覆盖实际页面资源、路径编码和登录后的会话，其中 27 项由 Rust 响应。 | 按迁移功能继续加入授权后读写、配置迁移、文件、桌面交互以及故障处理等对照。 |
| 本机工具 | 原版已有 `hash`、`tools` 两个 Rust/Wasm crate。`hash` 已提供原生库入口，打包矩阵运行空文件和跨块二进制对照用例。 | 按单元录制原版、实现、对比、运行 gate；从实际入口验证输出。 |
| 桌面与网页 | 正常工作台的 Worker 已接入 [Base64、URL 和 SHA 的 Rust/Wasm 内核](text-binding)，Unicode 转义使用 Rust 按 UTF-16 码元转换。Rust 判定总览与工具库的翻页手势，并为首页共享快捷入口生成[原版控件与 SVG](ui-home)。另有[原版窗口采集](ui-reference)以及[纯 Rust 渲染器实测](ui-render-check/README.md)。门户静态资源已有 Rust 处理路径，网页界面仍依赖原版。[宿主与离线分发](research/desktop.md)与[编辑器兼容性](research/tool-parity.md)列出其他依赖选择。 | 桌面、共享和快传入口保持操作行为，验证少量和大量数据、键盘、触控以及旧配置。 |
| 独立服务与远端 | 原版已有 `ssh-agent` 的 Rust/Wasm 分派模块，独立服务宿主仍需要 Node.js 24+。[运行条件](research/remote-runtime.md) | 对照路由、权限、存储格式和后台进程生命周期，逐个平台验证免安装启动与升级。 |
| 发行 | 分支 Actions 在四个平台生成沿用原版界面的对照包。手绘预览已退出工作流。 | Windows x64、Linux amd64、Linux ARM64、macOS ARM64 的成品在干净环境离线启动，通过等价验证后发布版本标签。 |

## 首批单元

总览手势、经纬度配置、Unicode 转义和匿名读取均已在实际入口与原版对照。分发桌面的宿主仍是 Electron，独立服务的宿主仍是 Node。

[已确认的交付约定](DECISIONS.md)规定随包功能组件使用 Rust，远端使用已有的 SSH 和业务环境。

经纬度配置验证、计算缓存签名以及剪贴板长度检查已有 Rust 实现。开发用 N-API 绑定负责和 TypeScript 原版对照。[单元测量结果](PORT_MAP.md)列出对应源码、导出和差异用例数。经纬度工作台、计算 Worker 和会话恢复通过 Wasm 调用已迁移的选项校验与缓存签名。桌面 VNC 与网页 VNC/RDP 的剪贴板面板、直接粘贴与网关超限提示已接入[随包 Rust/Wasm](clipboard-binding)。离线窗口验证使用本地发送端，覆盖中文、孤立代理项和编码上限。

分析器将 `electron/`、`scripts/` 标为 blocked。两组均混合了运行时代码、构建工具或测试，需要拆开逐项检查。80 组依赖中，5 组有较完整的候选、3 组部分匹配、1 组无匹配、71 组待调查。下方勾选项表示单元级 Rust 对照通过。产品接入与离线发行进度记在上表。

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
- [ ] `src/discovery.ts` (ready)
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
