# 界面组件与控件定位索引

[审批总纲](README.md) · [逐工具](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md) · [逐栏目](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/workspaces.md) · [独立入口与外壳](surfaces.md)

以基线 src 下全部非测试 TSX 文件反查具体控件。每行是实施时需要一起检查的组件及交互边界；工具、栏目和独立入口的前后对照在上列三卷。此处也列出入口挂载器和上下文提供器，以便覆盖其在深链接、首次启动、性能模式下的行为。

## 外壳、个人设置与访客

| 源码 | 界面位置 | 设计要求 |
| --- | --- | --- |
| [main](../../../src/main.tsx)、[App](../../../src/App.tsx) | 主窗入口与导航 | 根容器统一同步字号、主题和系统偏好；路由更新时朗读目的地。隐藏任务保持挂载时必须退出 Tab 顺序。 |
| [Overview](../../../src/Overview.tsx)、[SmartOpen](../../../src/SmartOpen.tsx) | 总览、工具库、收藏及最近 | 匹配成功后候选带原文类型、目标模式及打开动作，输入不失焦；空库与空查询使用各自的返回路径。 |
| [CommandPalette](../../../src/CommandPalette.tsx)、[CategoryNavigation](../../../src/CategoryNavigation.tsx)、[NavigationSheet](../../../src/NavigationSheet.tsx) | 命令面板与分类面板 | 区分模态与普通弹层。模态圈住焦点，普通分类在末项 Tab 后关闭；Escape、点外部与可见关闭按钮分别复测。 |
| [SharedWorkspaceNavigation](../../../src/SharedWorkspaceNavigation.tsx)、[SharedWorkspaceOrder](../../../src/SharedWorkspaceOrder.tsx) | 栏目导航、排序与置顶 | 排序时读出名称和“第 N 项，共 M 项”，保存后焦点回管理入口；搜索结果中的取消置顶可由键盘完成。 |
| [SharedPortal](../../../src/SharedPortal.tsx)、[project-portal](../../../src/project-portal.tsx) | 共享门户与重新登录 | 身份、主机和当前栏目各有独立名称；模块载入失败在内容侧重试，重新验证期间保留适用的身份上下文。 |
| [transfer-page](../../../src/transfer-page.tsx)、[CollaborationPage](../../../src/CollaborationPage.tsx) | 独立快传及协作页标题、邀请 | 邀请面板同时给已选地址、文字链接与二维码，分享作用域写到资源名；入口失效时焦点回触发按钮。 |
| [Settings](../../../src/Settings.tsx)、[DesktopClose](../../../src/DesktopClose.tsx) | 偏好、托盘与窗口关闭 | 实时生效设置标明本机范围；关闭弹窗提供可见取消，记忆行为可从偏好修改。 |
| [AboutDetails](../../../src/AboutDetails.tsx)、[LicenseDetails](../../../src/LicenseDetails.tsx) | 版本、作者、许可及外链 | 版本与许可正文可选取；“复制邮箱”“打开项目地址”名称分别对应剪贴板与浏览器行为。 |
| [Sharing](../../../src/Sharing.tsx)、[ConfigStorage](../../../src/ConfigStorage.tsx) | 共享授权、配置位置、备份 | 运行地址与草稿独立，批量授权范围用实际栏目数；配置目录按桌面或独立服务区分，备份下载显示包含凭据。 |

## 通用控件、文件与反馈

| 源码 | 界面位置 | 设计要求 |
| --- | --- | --- |
| [ActionPopover](../../../src/ActionPopover.tsx)、[FloatingDetails](../../../src/FloatingDetails.tsx) | 按钮菜单与浮动详情 | 菜单用方向键遍历，短说明改就地展开；复杂详情保留单一面板、有名标题和关闭，退出恢复触发点。 |
| [project-components](../../../src/project-components.tsx)、[Confirmation](../../../src/Confirmation.tsx) | 工作台对话框与确认 | 标题使用对象和动作，提交区与滚动正文分离。不可逆动作显示影响范围，默认焦点放安全操作。 |
| [ChangePreview](../../../src/ChangePreview.tsx)、[ConfigFilesDialog](../../../src/ConfigFilesDialog.tsx) | 配置文件与差异确认 | 把“还原到编辑器／保存至磁盘”分开，显示路径、旧版和当前草稿；末页文件同样直接看到比较。 |
| [CodeEditor](../../../src/CodeEditor.tsx)、[CodeEditorView](../../../src/CodeEditorView.tsx) | 代码编辑与只读源码 | 明确编辑或只读，保留查找、行号、折叠与离开编辑器键；200% 时正文能滚动且工具栏可达。 |
| [LocalFilePicker](../../../src/LocalFilePicker.tsx)、[FileMeta](../../../src/FileMeta.tsx)、[PathSummary](../../../src/PathSummary.tsx)、[HostPathPicker](../../../src/HostPathPicker.tsx) | 本机选文件、远端选路径、文件元数据 | 标题显示哪台机器，路径首尾可辨并能在原行展开全名。远端目录读取失败留在原目录重试。 |
| [TextControl](../../../src/TextControl.tsx)、[NumberStepper](../../../src/NumberStepper.tsx)、[SegmentedControl](../../../src/SegmentedControl.tsx) | 文本、数值、互斥模式 | 标签关联控件；清空有对象名，数值有边界，分段有唯一选中态和方向键；系统缩放后可转纵排。 |
| [Motion](../../../src/Motion.tsx)、[DisplayMode](../../../src/DisplayMode.tsx)、[Skeleton](../../../src/Skeleton.tsx) | 动效、性能与加载 | 同一状态有静态表达；切至性能模式立即结束在途动画；骨架沿用内容列宽，加载完成仅播报一次。 |
| [NoticeList](../../../src/NoticeList.tsx)、[ToastStack](../../../src/ToastStack.tsx)、[ManualCopy](../../../src/ManualCopy.tsx) | 多条反馈、撤销与手动复制 | 错误留在来源区域，通知仅给结果；聚焦可暂停可撤销通知。复制失败选中目标文本并标注系统复制键。 |
| [ResultPager](../../../src/ResultPager.tsx)、[ResultSelection](../../../src/ResultSelection.tsx)、[ResultView](../../../src/ResultView.tsx) | 分页、选区与结构树 | 分页标出可见范围及总数；选区、整份及 JSON 节点复制明确区分。展开节点的路径和原文可核对。 |
| [related-workspaces](../../../src/related-workspaces.tsx)、[workspace-links](../../../src/workspace-links.tsx) | 关联创建、链接与跨页回跳 | 打开前保存来源页、资源 ID、列表位置；缺失对象可回原页。不同权限下的入口说明与实际动作一致。 |

## 本机工作台

| 源码 | 界面位置 | 设计要求 |
| --- | --- | --- |
| [ToolWorkspace](../../../src/ToolWorkspace.tsx)、[ToolInput](../../../src/ToolInput.tsx)、[ToolOptions](../../../src/ToolOptions.tsx)、[ToolResult](../../../src/ToolResult.tsx) | 输入、选项、执行与结果 | 各工具按专卷确定主动作，次要选项紧邻受影响区域；状态栏显示当前输入版本是否与结果一致。 |
| [ToolRecipes](../../../src/ToolRecipes.tsx)、[analysis/Cases](../../../src/analysis/Cases.tsx) | 工具流程及正则样例 | 重排或删除步骤保住其他输入，样例区区别当前步骤／最终输出，失败时原位展开差异。 |
| [analysis/TableFields](../../../src/analysis/TableFields.tsx)、[analysis/AnalysisTable](../../../src/analysis/AnalysisTable.tsx) | 按表头选字段及结果表 | 业务键保留顺序，多选反馈附列名；结果固定源行标识，过滤、分页后仍可回看对应记录。 |
| [analysis/Charts](../../../src/analysis/Charts.tsx)、[analysis/VisualResults](../../../src/analysis/VisualResults.tsx) | 图表、可视化报告 | 游标与文本表联动；键盘可检查相同采样点。图形过密时保留数据表、数值与单位。 |
| [analysis/FileWorkbench](../../../src/analysis/FileWorkbench.tsx)、[analysis/FaviconPreview](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/FaviconPreview.tsx) | 文件工作台、图标包预览 | 输入文件、参数、处理、预览、下载分区；缩略图附实际尺寸，换文件时旧包和旧结果标为过期。 |
| [analysis/UpgradePanel](../../../src/analysis/UpgradePanel.tsx)、[FileChecksums](../../../src/FileChecksums.tsx) | 扩展工作台、摘要与校验清单 | 扩展模式显示真实输入来源及导出目标，摘要核对表列相对路径、预期、实际与结论。 |
| [ColorWorkbench](../../../src/ColorWorkbench.tsx)、[analysis/ContrastMatrix](../../../src/analysis/ContrastMatrix.tsx) | 六个颜色工具、收藏矩阵 | 颜色数据在中性表面展示，标签用稳定文字色，选择矩阵单元后读出前景、背景、比值和等级。 |
| [GeoWorkbench](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/GeoWorkbench.tsx)、[VisualWorkbench](../../../src/VisualWorkbench.tsx)、[MotionShadowWorkbench](../../../src/MotionShadowWorkbench.tsx) | 坐标、二维码、Flex、曲线与阴影 | 每个预览显示当前模式、输入来源及复制格式；坐标字段与导出精度分别说明，拖动均有键盘数值入口。 |

## 项目、Git、知识与协作

| 源码 | 界面位置 | 设计要求 |
| --- | --- | --- |
| [ProjectCenter](../../../src/ProjectCenter.tsx)、[ProjectComparison](../../../src/ProjectComparison.tsx)、[ProjectOverview](../../../src/ProjectOverview.tsx) | 档案、入口对比与资源总览 | 突出当前档案和解析后的入口；比较冻结基准列，资源链接跨页打开后可回到原项目。 |
| [ServiceProjects](../../../src/ServiceProjects.tsx) | 服务关联项目 | 现有关联、可选项目、创建关联分别显示；从服务详情新建项目返回后自动定位已关联项。 |
| [GitWorkspace](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/GitWorkspace.tsx)、[GitDelivery](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/GitDelivery.tsx)、[GitFileGroup](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/GitFileGroup.tsx) | 变更目录、暂存和提交交付 | 文件组批量动作带范围；提交和推送预览相邻但各自写清分支，过期的差异不可直接暂存。 |
| [GitReview](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/GitReview.tsx)、[GitMerge](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/GitMerge.tsx)、[GitHistory](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/GitHistory.tsx)、[GitStashes](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/GitStashes.tsx) | 块审阅、合并、历史及贮藏 | 版本标题常驻，未决块可按序跳转；历史筛选、比较起点和贮藏所属仓库始终可回查。 |
| [GitHostControls](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/GitHostControls.tsx) | 仓库登记、克隆与授权 | 选择本机目录与远端 URL 分开，例外权限显示最终来源，移除登记时显示目录与影响。 |
| [KnowledgeBase](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/KnowledgeBase.tsx)、[KnowledgeReader](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/KnowledgeReader.tsx) | 开发手册、团队目录与阅读 | 阅读宽度限定到正文，示例代码自行横滚；项目、标签、章节与搜索条件能随返回恢复。 |
| [KnowledgeEditor](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/KnowledgeEditor.tsx)、[KnowledgeVersions](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/KnowledgeVersions.tsx)、[KnowledgeResourcePicker](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/KnowledgeResourcePicker.tsx) | 写作、版本、引用 | 保持 Markdown 光标；确认插入前列所选资源，恢复为新版本给出来源和去向。 |
| [TodoLists](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/TodoLists.tsx)、[TodoOutline](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/TodoOutline.tsx)、[TodoSyntaxActions](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/TodoSyntaxActions.tsx)、[TodoTextEditor](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/TodoTextEditor.tsx) | 清单、编辑器、大纲和语法工具 | 保留文本光标及键盘编辑；大纲选中行与完成勾选分开；插入引用、依赖或续做点后返回原行。 |
| [EnvVaultWorkspace](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/EnvVaultWorkspace.tsx)、[AuditReleaseWorkspace](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/AuditReleaseWorkspace.tsx)、[RunbooksWorkspace](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/RunbooksWorkspace.tsx) | 环境配置、发布单、手册 | 按共享专卷分别明确明文可见范围、发布状态与命令执行目标；各模块的保存与运行互不混用。 |
| [QuickTransfer](../../../src/QuickTransfer.tsx)、[TransferLinkSettings](../../../src/TransferLinkSettings.tsx)、[PublisherPickup](../../../src/PublisherPickup.tsx) | 直传、短链接与发布者取件信息 | 队列操作不随文件数量滚出；口令显隐只针对当前发布者条目，二维码同位给文字地址。 |
| [FileShares](../../../src/FileShares.tsx)、[ScreenshotBoard](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/ScreenshotBoard.tsx) | 共享清单、目录范围、画板与标注 | 下载范围按对象显示；画板的缩放、原图对照与标注编辑分开，只读时保留前两项与获准导出。 |

## 接口与数据

| 源码 | 界面位置 | 设计要求 |
| --- | --- | --- |
| [HttpWorkbench](../../../src/HttpWorkbench.tsx)、[HttpRequestInput](../../../src/HttpRequestInput.tsx)、[HttpKeyValues](../../../src/HttpKeyValues.tsx)、[HttpMultipart](../../../src/HttpMultipart.tsx) | 快速请求、键值、上传、集合与历史 | 请求行常驻；可启停的字段仍显示值，文件行显示文件名、字段名及替换；恢复历史不自动发请求。 |
| [ApiWorkspace](../../../src/ApiWorkspace.tsx)、[ApiProjectSettings](../../../src/ApiProjectSettings.tsx) | 项目、环境、目录和导入 | 确认导入前按项目和目录列数量，保存项目与保存当前接口分别标明；未保存编辑可找回。 |
| [ApiEndpointEditor](../../../src/ApiEndpointEditor.tsx)、[ApiSchemaView](../../../src/ApiSchemaView.tsx)、[ApiDocumentation](../../../src/ApiDocumentation.tsx) | 设计、Schema 属性树与文档 | 参数位置、必填、类型对齐；嵌套约束逐层展开，文档和设计之间保持同一操作与字段路径。 |
| [ApiDebug](../../../src/ApiDebug.tsx)、[ApiRegression](../../../src/ApiRegression.tsx) | 调试响应和集合报告 | 区分接口定义默认值、本次覆盖与实际响应；每个失败断言回指具体数据行和步骤。 |
| [MockService](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/MockService.tsx)、[MockResponseEditor](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/MockResponseEditor.tsx)、[MockScenarioRules](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/MockScenarioRules.tsx)、[MockDatasetEditor](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/MockDatasetEditor.tsx) | 模拟、场景、模板与数据集 | 条件、响应、数据集分别保存与预览；当前生效场景、刚刚命中项和正在编辑项可区分。 |
| [DbWorkbench](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/DbWorkbench.tsx) | Redis 与关系库详情 | 引擎决定字段与主动作；测试、浏览、只读执行、授权写与收藏分别标目标连接。 |

## 服务、网络与远程会话

| 源码 | 界面位置 | 设计要求 |
| --- | --- | --- |
| [HostInventory](../../../src/HostInventory.tsx)、[JarCenter](../../../src/JarCenter.tsx)、[JarRuntimeSettings](../../../src/JarRuntimeSettings.tsx)、[JarStartupDialog](../../../src/JarStartupDialog.tsx) | 主机汇总、服务登记、运行及自启 | 汇总只占一行，失败明细可展开；系统自启显示目标主机、平台机制和当前状态。 |
| [JarConsole](../../../src/JarConsole.tsx)、[JarReplaceDialog](../../../src/JarReplaceDialog.tsx) | 控制台与版本替换 | 输入控制权、当前占用者紧靠发送字段；关闭控制台与停止服务分开，替换前后明确备份及运行状态。 |
| [NginxCenter](../../../src/NginxCenter.tsx)、[NginxControls](../../../src/NginxControls.tsx)、[NginxHelpTip](../../../src/NginxHelpTip.tsx)、[NginxLogs](../../../src/NginxLogs.tsx)、[ImpactGraph](../../../src/ImpactGraph.tsx) | Nginx 编辑、帮助、操作、日志与引用图 | 指令帮助随字段打开，配置文件、磁盘草稿、运行进程分别标明；图中关系提供可读文件链。 |
| [ContainersWorkspace](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/ContainersWorkspace.tsx)、[CronJobsWorkspace](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/CronJobsWorkspace.tsx) | 编排、容器、调度及历史 | 点击行进入实际容器或任务；区分栈与单容器、手动执行与系统调度片段，输出标采样范围。 |
| [MonitorCenter](../../../src/MonitorCenter.tsx)、[LogCenter](../../../src/LogCenter.tsx)、[NetDiagWorkspace](../../../src/NetDiagWorkspace.tsx) | 检测、日志及系统诊断 | 每个结果带来源、时间窗与采样时间；敏感输出与进程操作遵循既有授权。 |
| [LanHosts](../../../src/LanHosts.tsx)、[LanHostMenu](../../../src/LanHostMenu.tsx)、[LanHostImport](../../../src/LanHostImport.tsx)、[LanDiscovery](../../../src/LanDiscovery.tsx)、[LegacySshImport](../../../src/LegacySshImport.tsx) | 连接档案、列表行菜单、发现与导入 | 行尾菜单命名到主机，发现和旧档案导入先选范围再预览，失败项仍可编辑。 |
| [RemoteDesktop](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/RemoteDesktop.tsx)、[VncSession](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/VncSession.tsx)、[SshTerminal](../../../src/SshTerminal.tsx)、[SessionClipboard](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/SessionClipboard.tsx)、[SessionProtocolFields](../../../src/SessionProtocolFields.tsx) | 远程桌面、终端与会话凭据 | 连接前核对协议及主机，连接后常驻退出与键盘释放；远程剪贴板发送/读取写方向，权限失败保留手动文本。 |
| [SftpPanel](../../../src/SftpPanel.tsx)、[SftpSession](../../../src/SftpSession.tsx)、[SftpSitePane](../../../src/SftpSitePane.tsx)、[SftpWorkbench](../../../src/SftpWorkbench.tsx) | 终端附属文件面板、SFTP 会话、站点栏与队列 | 两端名称、当前目录和传输箭头同处；会话中断与单项传输失败分开，冲突处理列出覆盖范围。 |
| [RelayWorkspace](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/RelayWorkspace.tsx)、[RoutingWorkspace](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/RoutingWorkspace.tsx)、[RoutingProfileDialog](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/RoutingProfileDialog.tsx)、[GatewayWorkspace](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/GatewayWorkspace.tsx) | 转发、双主机互通、补录档案、网段接入 | 每个步骤标设备角色与当前可用通道，详情独立滚动，提交或撤回显示具体影响对象。 |

另外单独检查 [自定义选择菜单](../../../src/select-menu.ts) 的方向键、类型搜索、禁用与系统选择回退，[服务端生成的下载目录](../../../server/file-share-browser.mjs) 的匿名／门户返回、搜索、分页与 ZIP，以及 [Electron 窗口和系统菜单](../../../electron/main.cjs) 的托盘、远程子窗与系统选择器。
