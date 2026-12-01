# 原版桌面首页参考采集

在具有本仓库开发依赖和 `dist/` 生产构建的环境，从仓库根目录运行以下命令。如需重新生成前端资源，先运行 `npm run build`。

```sh
node rust/ui-reference/capture.mjs
```

只采集一个窗口和主题组合可以运行 `node rust/ui-reference/capture.mjs 1080-light`。支持 `1080-light`、`390-light`、`1080-dark`、`390-dark`，窗口内容高度均为 720 个逻辑像素，设备像素比固定为 1。

采集器调用项目原有的 `prepareDesktop` 准备临时目录，依次启动原版 Electron 主进程、预加载脚本和生产界面。每组都使用独立的新应用配置目录和用户数据目录。窄屏采集会解除原窗口 800 像素最小宽度，在 390 像素内容宽度下重新挂载原版页面，确认导航抽屉收起。已有开发用桌面暂存目录可以通过 `DEVKIT_REFERENCE_STAGE` 指定。默认命令会根据当前源码和构建资源重新准备暂存目录。

输出位于 `artifacts/rust-ui-fidelity/`。

- `original-<宽度>-<主题>.png` 为原版窗口内容截图。
- 同名 `.html` 保留原版活动页面的 DOM、内联 SVG、CSS 层叠顺序、字体栈和媒体查询。CSS 中的本地图片以 data URL 内联，可在不启动服务器的情况下打开。采集器剔除脚本、外链、隐藏及 inert 栏目和关闭的对话框。
- 同名 `.json` 记录视口、主题、抽屉状态、渲染器版本、资源及其顺序、关键元素的 CSS 像素矩形、计算样式和字体。HTML 上的 `data-reference-id` 与 JSON 中的元素编号对应。

字体记录来自 Chrome DevTools Protocol 的 `CSS.getPlatformFontsForNode`，其中 `postScriptName` 和 `glyphCount` 是该节点实际绘制的字体及字形数量。本次 Windows 参考机上，标题“开发工作台”使用 Microsoft YaHei UI Bold，副标题使用 Microsoft YaHei UI，输入框占位符混用 Cascadia Mono 与 Microsoft YaHei UI。HTML 使用原版字体栈，字体文件取自运行它的系统。

每次采集都会从另一个独立离线 Chromium 会话打开导出的 HTML，检查没有外部请求，比较所有标记矩形及整窗 RGB 像素。结果保存在 JSON 的 `offline` 字段；发现明显像素差异或矩形偏移时还会保存 `-offline.png` 供检查。该比较检验的是静态首页导出质量。与不同渲染引擎的对照应使用同组 PNG、HTML 和 JSON。

用 `node rust/ui-reference/verify-home.cjs` 在同机替换默认首页的 `.home-launch` 区域。脚本运行 Cargo 导出 Rust 组件，逐个核对区域位置和整窗像素，将结果写入 `artifacts/rust-ui-fidelity/rust-section-parity.json`。外围窗口和侧栏取自同组基线。该命令验证 Rust 的页面输出在同一引擎中的显示结果；独立渲染器另用 [Blitz 检查器](../ui-render-check) 对照。
