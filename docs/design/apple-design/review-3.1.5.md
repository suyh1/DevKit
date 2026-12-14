# DevKit 3.1.5 界面复审与修改方案

**方案已批准 · 2026-12-05 · 审查基线 main / d020995**

[A 批与四个样板的实施对照](batch-a/README.md) · [其余项目的实施及验收](batch-bc/README.md)

审查对象为 Electron／React 桌面工作台及其与共享网页复用的组件。建议分三批实施，先解决结果归属、导出范围和失败反馈，再处理键盘与列表详情，最后调整首屏。此次交付为方案与三张现场截图。

逐页排版、响应式首屏及 108 个本机工具的实测位置见[排版与布局专项评审](layout-review-3.1.5.md)。

## 审批摘要

开发者使用 DevKit 的主要路径是把一份输入交给合适的工具，或在选定的主机与资源上完成操作。上轮建立的总览内容识别、任务页签和目录返回机制值得沿用。本轮发现的严重问题主要出现在**用户刚做完一次操作、需要确认结果的那一步**。

| 批次 | 建议批准的改动 | 对用户的直接影响 |
| --- | --- | --- |
| A · 优先 | ① 数据库结果绑定连接、移除前确认；② 工作区保存说明与实际内容一致；③ 编辑弹窗内显示失败并保护草稿 | 避免把旧结果认成另一台主机的数据；保存前知道是否包含口令密钥；失败后能继续修改 |
| B · 随后 | ④ 搜索服从输入法并支持浏览全部匹配；⑤ Redis 从行内查看值；⑥ 白板切换与返回焦点 | 输入中文、从长列表首末项进入、返回后继续工作都有可验证的路径 |
| C · 体验改进 | ⑦ 总览区分已打开与正在运行；⑧ 压缩白板首次进入时的建板表单 | 在首屏识别任务状态，更快开始标注 |

若只批准一批，建议先做 A。各批可独立验收。涉及权限、数据范围和删除的验证均可使用临时样本。

## 本次实际检查了什么

| 范围 | 本次证据 |
| --- | --- |
| 共享工作台的桌面与窄屏布局 | 从当前源码构建并在 Windows x64 Electron 中打开 **23 个栏目 × 2 个宽度**（1340、390 CSS px），核对标题、控件和页面横向溢出，查看 46 张截图的布局。6 个双栏目录各用 2 条和 200 条记录检查首末项，窄屏返回原项的焦点断言通过。[窗口用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| 运维列表到详情 | 当前构建通过库存导航回归。样本覆盖 2 条的小清单，以及 100 个服务、300 个日志来源、100 个 Nginx 实例和 50 台主机；使用测试通道。[库存用例](../../../electron/inventory-navigation-smoke.cjs) |
| 本轮新增的诊断 | 用当前源码和隔离的 Electron 渲染窗口检查搜索、数据库、白板及工作区序列化。数据库、知识库与白板使用可重复的合成数据。搜索另测 320 px。下文的屏内位置使用 CSS px，视口左上角为原点。 |
| 历史覆盖与边界 | 上轮记录包含 108 个工具、四平台窗口和三个真实读屏环境。本轮按共同流程与风险抽查，未逐工具重跑，也未在 macOS、Linux、真实手机输入法或读屏软件上重做验证。390／320 px 是响应式内容视口；桌面主窗口的生产最小宽度为 800。未纳入工作区中未跟踪的 Rust 目录。[上轮验收](verification.md) · [窗口设置](../../../electron/main.cjs#L155) |

## A · 数据归属和操作反馈

### ① 高优先级 · 删除连接后，另一连接名下仍显示旧结果

**复现。** 在两个合成 SQLite 档案中，对「甲连接」执行查询得到「样本甲」，点击详情栏的「删除」。界面立即选中「乙连接」，结果表仍显示「样本甲」。普通点选连接会清理结果，删除当前连接以及刷新时自动选中下一项走的是另一条路径。界面上的「删除」直接提交，服务端移除并持久化连接档案。这里移除的是 DevKit 的连接配置，文案应明确与数据库文件的区别。[现场截图](evidence-3.1.5/database-selection.png) · [自动选择](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/DbWorkbench.tsx#L57) · [移除](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/DbWorkbench.tsx#L121) · [行选择](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/DbWorkbench.tsx#L175) · [持久化](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/server/db-workbench.mjs#L211)

**拟改。** 用连接 ID 同时约束详情标题、表结构、Key 值、分页和查询结果。点选、删除、刷新、打开收藏查询都经过一致的选择逻辑；异步结果返回时核对发起请求的连接。结果摘要同时标出来源连接。将按钮改为「移除连接档案」，复用已有确认框，显示实际连接名和影响；默认聚焦「取消」。沿用当前对关联收藏显示「原连接已移除」的处理。[确认框](../../../src/Confirmation.tsx#L27) · [SwiftUI NavigationSplitView](https://developer.apple.com/documentation/swiftui/navigationsplitview)

**验收。** 在 2 个及 200 个连接里分别处理首末项；取消后选中项、页码、结果不变；确认后，新标题与旧结果同时出现的帧数为 0。覆盖刷新移除当前项、旧请求延迟返回、仅剩一个档案以及访客只读。另在定时任务、运维手册和环境配置集核对同类直接删除入口，按其实际持久化影响分别命名和确认。[定时任务](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/CronJobsWorkspace.tsx#L130) · [运维手册](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/RunbooksWorkspace.tsx#L150) · [环境配置](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/EnvVaultWorkspace.tsx)

### ② 高优先级 · 工作区导出说明漏掉动态口令任务

**复现。** 保存窗口列出「密码、JWT 和 HMAC」，实际过滤集合还有「TOTP / HOTP 动态口令调试」。使用一个只含合成标记的 OTP 任务调用实际序列化入口，取消勾选导出 0 项，勾选后导出 1 项且包含原始输入。该工具允许输入密钥或 otpauth URI。现有窗口每次打开默认取消勾选，并已说明文件未加密，应保留这两点。[保存窗口](../../../src/App.tsx#L348) · [实际序列化](../../../src/workbench.ts#L74) · [输入含义](../../../src/ToolWorkspace.tsx#L152)

**拟改。** 复选框改为「包含敏感任务」，下一行按当前工作区列出受影响的工具名与数量。例如「将额外保存 1 个动态口令任务，输入可能包含生成密钥」。清单、计数和序列化使用同一分类。确认区只显示名称、份数与未加密说明。没有待保存的文本任务时，按具体原因提示；仅有颜色任务时不要引导用户勾选敏感项。

**验收。** 覆盖单独 OTP、四类敏感任务混合、普通任务与敏感任务混合、只有颜色任务。界面显示数量与导出 JSON 条数一致，两次打开窗口均从未勾选开始；导出前的预览和读屏名称均不回显输入值。

### ③ 严重 · 保存失败的原因在当前弹窗外，放弃草稿亦缺少保护

**复现。** 在「新增数据库连接」让测试服务返回字段错误。1340 和 390 宽度下，保存弹窗保持打开，错误文本仅出现在底层工作台；弹窗内没有相应错误或可导航提示。键盘用户仍被约束在弹窗内。数据库、定时任务、登记 Compose 项目和运维手册的编辑入口也都省略了公共 Modal 已具备的草稿与忙碌参数，部分「取消」直接卸载表单。[数据库反馈位置](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/DbWorkbench.tsx#L164) · [数据库弹窗](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/DbWorkbench.tsx#L342) · [公共 Modal](../../../src/project-components.tsx#L60) · [Compose](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/ContainersWorkspace.tsx#L228) · [定时任务](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/CronJobsWorkspace.tsx#L171) · [运维手册](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/RunbooksWorkspace.tsx#L190)

**拟改。** 在提交按钮附近保留表单级错误；能定位字段的错误紧邻字段，用 `aria-invalid` 和 `aria-describedby` 关联。首次失败聚焦首个无效字段，无字段归属时聚焦错误摘要。将编辑对象、提交状态接入公共 Modal；「取消」、Esc 和标题栏关闭走同一个草稿判断。保存中显示「正在保存」，防止重复提交；可修正错误保留原值。相同错误只安排一次主动播报。

**验收。** 四处表单分别验证空值、服务拒绝、失败后修正重试、双击保存、已改草稿按 Esc 后继续编辑。在 390 px、200% 缩放及键盘操作下，错误和修正入口在活动弹窗内可达，关闭后回到原触发器。审批后的读屏复测记录实际播报。[Apple Modality · Best practices](https://developer.apple.com/design/human-interface-guidelines/modality) · [SwiftUI FocusState](https://developer.apple.com/documentation/swiftui/focusstate)

## B · 搜索与列表详情

### ④ 高优先级 · 中文选词按键会打开工具，搜索计数也会漏报

- **输入法。** 在搜索框发送带 `isComposing=true` 的 Enter 事件，1340、390、320 三种宽度都关闭搜索并打开了 JSON 格式化。方向键同样直接操作结果。这是组合事件的复现，真机候选窗时序仍待验证。复用总览已有的组合态判断，让确认候选词的 Enter 和选词方向键交给输入法，选词结束后的下一次 Enter 才打开高亮项。[搜索处理](../../../src/CommandPalette.tsx#L68) · [总览已有做法](../../../src/SmartOpen.tsx#L65)
- **计数。** 100 个同前缀的测试文档，搜索「备忘样本」显示「找到 70 项」，末项为 69；输入「备忘样本99」却能找到第 100 项。先切取共享匹配再计算总数导致数量失真。建议保留首批 70 条的渲染开销，按完整匹配集计数，显示「已显示 70 / 100」并提供「显示更多」。资源索引异步读取时区分读取中、已完成与部分来源失败；只统计当前授权范围，后台补充结果时按资源 ID 保持键盘选中。[截取与计数](../../../src/CommandPalette.tsx#L32) · [索引读取](../../../src/workspace-links.tsx#L70)
- **触控。** 390 px 宽时三个范围按钮实测仅高 23 px；320 px 换行后高 38 px。建议在粗指针下给范围按钮至少 44 CSS px 的命中区，让「全部／本机／共享」和计数在窄宽下可读；保留完整可访问名称。键盘操作提示留给使用键盘的场景。此处的 44 是项目触控目标。[样式](../../../src/design.css#L76) · [320 px 窄屏布局依据](https://developer.apple.com/documentation/swiftui/viewthatfits)

**验收。** 分别用拼音候选、普通 Enter、Shift+Enter、上下键、Esc 和触控操作。0、1、70、71、100 条匹配下核对三个范围及最后一条的键盘可达性。慢源迟到或单源失败时，已选结果仍指向原对象；桌面工具搜索和共享门户分别验证。

### ⑤ 高优先级 · Redis 表格能独立滚动，但点「查看值」后仍要找结果

**复现。** 逐一从首末项打开值，复现结果随位置而变。1340×800 下，2 个 Key 的首项详情顶部在 y=646，增加到 150 个后移至 **y=905**；390×740 下，2 个时为 y=756，150 个时为 **y=868**。150 个 Key 的末项两种宽度下都能看到值，首项却看不到；焦点仍在「查看值」。现有 6 个工作台的目录返回验证覆盖外层连接，无法替代这一级检查。[窄屏现场](evidence-3.1.5/redis-first-key.png) · [表格和结果结构](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/DbWorkbench.tsx#L253)

**拟改。** 短标量在当前行下方就地展开，按钮变为「收起值」，按钮名称包含 Key。长文本或结构化值用有名称、可滚动的详情面板，标题显示 Key，提供复制、关闭和 Esc。进入面板时聚焦标题或关闭按钮，退出时回到原 Key；继续保留过滤表达式和表格内部滚动。把按钮放在行内还能避免放大字号后靠横滚寻找同一行的操作。

**验收。** 桌面和窄屏分别使用 2／150 个 Key、短值／长 JSON、首项／末项；点击后当屏可辨认所选值，键盘可复制和收起。读取失败归属原行，快速切换时旧响应不会写到新 Key 下。

### ⑥ 高优先级 · 切换画板后，选中的内容可见，键盘焦点却回到页面根部

**复现。** 测试 2 张及 80 张画板，分别在 1340、390 宽度从画板库选择首末项。八种组合均显示了正确标题，但关闭画板库后焦点落在 BODY。再次进入长目录时也缺少明确的原行恢复目标。80 张是服务端保存上限。[画板选择](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/ScreenshotBoard.tsx#L154) · [容量](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/server/screenshot-board.mjs#L43)

**拟改。** 打开画板后聚焦当前画板名称，下一次 Tab 进入画板操作；重新打开画板库时，按画板 ID 定位已选行并恢复其筛选与滚动。取消浏览则返回「画板库」按钮。原画板已移除时定位相邻项，空库返回建板入口；只读访客返回可用的浏览入口。采用现有目录组件的焦点恢复做法。[目录返回实现](../../../src/useDirectoryDetail.tsx#L22)

**验收。** 重做以上八种组合，加入筛选后选择、同名画板、原画板被移除和只读访客。确认标题、选中状态、焦点及重新打开目录的位置一致。

## C · 总览与窄屏首屏

### ⑦ 中优先级 · 总览把已完成、失败和空闲任务都算作「进行中」

**源码证据。** 「继续工作」用全部打开的任务数拼出「N 个进行中」，仅展示最近 3 项。成功、失败和结果过期依赖对读屏隐藏的彩点；无文件名时，同一工具的多个任务还可能得到相同的按钮名称。底栏已经能算出真正运行中的任务。[总览卡片](../../../src/Overview.tsx#L237) · [彩点](../../../src/overview.css#L171) · [运行中计数](../../../src/App.tsx#L111)

**拟改。** 标题右侧写「已打开 N 个」，有后台工作时追加「其中 M 个运行中」。每项提供短状态文字，如「已完成」「需重新运行」「失败」，并带文件名或现有任务可辨认的名称；同名无文件时增加可区分的序号。保留 Bento 和 3 个快捷入口。旁边共享栏目卡片中只有「Ctrl K／⌘ K」的按钮建议改成「搜索」并把快捷键当作提示。[Apple Accessibility · Vision](https://developer.apple.com/design/human-interface-guidelines/accessibility)

**验收。** 0、1、12 个任务，混合空闲、后台、成功、失败、过期和已取消；总览与底栏计数一致。同名两项可用读屏和键盘区分。强制颜色和减少动态时保留状态文字。

### ⑧ 中优先级 · 空画板库占据窄屏首屏，稀释了「从截图开始」

**视觉证据。** 390×844 的空库先显示可选名称、截图按钮、空白比例、尺寸预览、建板按钮，以及没有记录可查的搜索框；截图投放区约从屏高的四分之三处开始。「从截图新建」本身首屏可达，问题在于两种创建方式和空目录同时争夺注意力。[窄屏截图](evidence-3.1.5/whiteboard-empty.png) · [首次进入的布局](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/ScreenshotBoard.tsx#L92)

**拟改。** 空库首屏先给出「从截图新建」和投放区，保留拖入、粘贴和原生选图。「新建空白画板」原位展开比例与尺寸；名称沿用可选，提供当前默认值或稍后重命名。已有画板才展示目录筛选。桌面保留目录与画布并排的空间，窄屏创建后直接进入画布。只读访客使用等待或浏览状态。

| 状态 | 首屏从上到下的阅读顺序 |
| --- | --- |
| 390 px 空库 | 截图协作白板与权限 → 从截图新建／拖入或粘贴 → 新建空白画板 |
| 390 px 已选画板 | 当前画板与画板库入口 → 绘图工具和画布 → 更多管理操作 |
| 桌面打开画板库 | 左侧搜索及已有画板；右侧当前画布；建板参数随创建动作展开 |

**验收。** 0、2、80 张时分别检查首屏、筛选和末项；320／390 px、200% 缩放及软键盘弹出时都能继续创建或返回。打开已有画板后，沿用第⑥项焦点规则。

## 设计依据与跨平台落地

- **信息层级。** apple-design 的 `layout.md › Visual hierarchy` 提出 “Order content by relative importance.” 用于白板的先后顺序，以及将数据库结果紧邻触发操作。SwiftUI 的 ViewThatFits 对应这里的容器宽度适配，布局应能容纳中文长名和放大后的文字。[Apple Layout](https://developer.apple.com/design/human-interface-guidelines/layout) · [SwiftUI ViewThatFits](https://developer.apple.com/documentation/swiftui/viewthatfits)
- **选择与焦点。** `lists-and-tables.md › Best practices` 提出 “Provide appropriate feedback when people select a list item.” 在 React 中用稳定资源 ID 关联选中行和结果，用 ref 恢复具体触发器。FocusState 和 NavigationSplitView 分别提供焦点归属、前列选择驱动后列内容的参照。[Apple Lists and tables](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables) · [SwiftUI FocusState](https://developer.apple.com/documentation/swiftui/focusstate) · [SwiftUI NavigationSplitView](https://developer.apple.com/documentation/swiftui/navigationsplitview)
- **可读性与反馈。** `accessibility.md › Vision` 提出 “Convey information with more than color alone.” 继续使用默认主题已有的正文、次文和危险色变量。深浅主题下用文字识别任务状态，危险动作写出对象名；弹窗就地提示可修正的错误。保留系统字体、现有字号偏好及性能模式。[主题变量](../../../src/theme-tokens.css#L2) · [Apple Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility)
- **桌面和共享网页。** Windows x64、Linux amd64／ARM64 沿用 Ctrl 组合键，macOS Apple Silicon 显示 ⌘ 和本机键名。两种 Linux 架构均验证中文字体与窄栏换行；Windows 强制颜色、macOS VoiceOver、Linux Orca 各做针对性检查。共享网页另测粗指针、软键盘和访客权限。继续复用 Floating Navbar、Bento、Segmented、Marquee、Aurora、Skeleton；保留列表和数据区的稳定布局。

## 批准后的交付与回归

| 批次 | 需要留存的验收证据 |
| --- | --- |
| A | 两连接切换与迟到响应的界面断言；导出范围的 UI／JSON 对照；四个编辑弹窗失败、修正、重试与草稿关闭记录 |
| B | 搜索 70／71 边界与 100 条数据的最后一项；组合事件与真实中文输入法分别记录；Redis 2／150 和画板 2／80 首末项前后截图与焦点 |
| C | 总览 0／1／12 任务的状态名称；空库与有库首屏、纯键盘建板、只读访客和粗指针命中框 |

改动涉及总览或入口时，使用 JSON、otpauth 测试 URI、共享资源链接等典型输入，检查识别候选、打开的目标和带入模式；发现差异时同批更新匹配清单及用例。文档随实际实施内容更新，运行 `npm run docs:update`、`npm run test:docs` 和相应 Electron 回归。平台实测记录区分真实设备、模拟尺寸和合成事件。[总览匹配清单](../../overview-matching.md) · [项目交互验收约定](../../ui-motion.md#大数据量交互检查)
