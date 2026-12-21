# 工作台界面组件与构建

## 使用范围

总览把分类、本机工具、共享栏目作为完整词组换行。内容识别在输入框外绘制指针高亮。导航和任务标签使用当前主题的强调色，分类面板接近窗口底部时按底边定位，切换到项目更多的分类时仍可滚动。工具栏和结果区复用原任务实例，窄屏使用原有输入、结果和运行动作。项目总览按主机分组，手动刷新保留上一份快照和读取时间，项目、资源引用、档案或授权变化时丢弃旧视图。

官方插件管理、截图、颜色、可视化工具视图在各自工作区首次打开时加载。沿用现有 Skeleton 和已访问工作区的保留规则。颜色收藏仍随主工作台初始化。

工具目录、共享入口、项目中心和 HTTP 视图沿用原来的选择、权限、快捷键和请求路径。扩展主题从主题令牌取色。布局扩展仍通过卡片、导航、框架、总览、工具链接和标签计数这些公开槽位呈现。主程序没有为具体业务插件增加任何分派逻辑。

## 组件来源与实际调用

| 来源与组件 | 实际代码路径 | 使用方式与范围 |
|---|---|---|
| [React Bits · SpotlightCard](https://reactbits.dev/components/spotlight-card) | [SmartOpen](../src/SmartOpen.tsx) → [SurfaceLight](../src/SurfaceEffects.tsx) | 读取官方 TS + CSS 版本。可见区域首次收到非触屏指针移动后，加载单个绝对定位的装饰层，关闭常驻背光、颗粒和闪光。离开视口卸载，文本、拖放和按钮仍由原组件处理。 |
| [Aceternity UI · Bento Grid](https://ui.aceternity.com/components/bento-grid) | [Overview](../src/Overview.tsx)、[ProjectOverview](../src/ProjectOverview.tsx) | 直接使用 BentoGrid 与 BentoGridItem。沿用现有按钮和主机卡插槽。列数、间距、深浅色和单列布局由本地样式控制。 |
| [Motion Primitives · Animated Background](https://motion-primitives.com/docs/animated-background) | [ApiWorkspace](../src/ApiWorkspace.tsx) → [TabMarker](../src/DetailMotion.tsx) | 原组件负责选中背景的共享布局。通过 React portal 只把装饰层放在文档、设计、调试按钮内。当前视图仍来自工作台，原按钮保留焦点、禁用状态和键盘逻辑。 |
| [Cult UI · Expandable](https://cult-ui.com/r/expandable.json) | [OfficialPluginManager](../src/OfficialPluginManager.tsx) → [Expand](../src/DetailMotion.tsx) | 展开“从命令行管理插件”时加载 Expandable 和 ExpandableContent，原生 details 控制开合。注册状态、重试按钮和安装流程在动画区外。 |
| [Animate UI](https://animate-ui.com/docs/primitives/animate-ui/sliding-number) · SlidingNumber | [ProjectCenter](../src/ProjectCenter.tsx) → [SummaryNumber](../src/SurfaceEffects.tsx) | 由 `@animate-ui/react/primitives/texts/sliding-number` 导出。只增强可见的非负整数摘要，首次挂载稳定显示。大量行、原始输出和进度百分比不创建数字滚轮。 |
| [Libraries.dev](https://libraries.dev/beam) · [border-beam](https://www.npmjs.com/package/border-beam) | [TaskBeam](../src/SurfaceEffects.tsx) → 主机探活等任务 | 直接加载 npm 包。活动开始时最多显示 1.8 秒，结束、滚出视口或切换静态模式时立即移除装饰。业务进度和停止按钮独立存在。 |

## 安装、审计和离线使用

1. 在仓库根目录运行 `npm ci`，随后运行 `npm run ui:prepare`。构建和 Vite 也会执行准备。首次需要访问四个上游注册表。来源 URL 和五个文件的 SHA-256 固定在 [ui-sources.mjs](../scripts/ui-sources.mjs)。对照 [Aceternity 许可](https://ui.aceternity.com/licence)、[React Bits 许可](https://github.com/DavidHDev/react-bits/blob/main/LICENSE.md) 和 [随应用分发的声明](../public/licenses/ui-components.txt) 使用代码。
2. 准备程序逐文件核验原始内容，在忽略目录 `build/ui-sources/cache/` 留下本机缓存。生成的 TSX 只作本地构建输入。不要把注册表源码单独放进 Git、插件包或下载目录。样式助手换成 clsx，Motion 使用稳定键和行内绘制层，Cult 去掉未使用的类型并标注未使用参数。保留上游的渲染、测量和动画逻辑。npm 组件和 Motion 版本见 [package-lock.json](../package-lock.json)。
3. 离线构建机需要事先准备 npm 依赖和上述经过核验的缓存。若上游变更导致校验失败，构建停止并显示对应文件。核实许可、上游差异、适配和回归结果后才更新摘要。安装后的应用只加载本地构建产物，打开页面不请求组件网站。
4. 运行 `npm run build` 和 `npm run test:ui`。前者做 TypeScript 校验和生产构建，后者对比四入口与三个异步依赖图的 gzip 大小，并在断网 Electron 窗口渲染六个真实组件，检查焦点、超时、性能模式、系统减少动态效果和强制颜色。Linux 无显示器时用 `xvfb-run -a npm run test:ui`。

## 性能和降级

按审计基线 9585588 对每个入口递归收集静态 JS，单文件 gzip 9 后求和。新增上限依次为桌面 5 KiB、共享门户 3 KiB、独立快传 1 KiB、独立提示窗 0。按需包扣除桌面已加载的静态依赖，聚光、Motion 共用模块和边框的预算分别为 5、80、15 KiB。这项检查不包含 CSS、图片、字体或动态模块后续另行发起的请求。具体见 [体积检查](../scripts/check-ui-size.mjs)。

性能模式、系统减动态、强制颜色及后台页面关闭增强层。异步模块未就绪或加载失败时，数字、说明、任务和控件可直接使用。公用控件仍沿用 [动效与布局规范](ui-motion.md)。保留真实主机、窄屏、跨平台和大数据量回归。断网组件检查不能替代业务流程检查。
