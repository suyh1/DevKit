# 原版桌面首页参考采集

在安装了本仓库开发依赖的环境，从仓库根目录依次运行以下命令。第一条命令以 Git 提交 `617a1cc00e2e55df90928993c3e7333c575fe8ce` 为固定基线，第二条命令构建并验证当前工作区的桌面成品。

```sh
node rust/ui-reference/capture.mjs
node rust/ui-reference/capture.mjs --candidate
```

只采集一个窗口和主题组合可以运行 `node rust/ui-reference/capture.mjs 1080-light`。支持 `1080-light`、`390-light`、`1080-dark`、`390-dark`，窗口内容高度均为 720 个逻辑像素，设备像素比固定为 1。

基线采集使用 `git archive` 和 `tar` 从固定提交提取前端、主进程、预加载脚本与项目打包脚本。候选采集读取工作区源码，包括在正常入口引用的 Rust/Wasm 绑定及其字节。两个构建分别在新建的临时目录运行 TypeScript 检查和 Vite 生产构建，再以该版本的 `prepareDesktop` 准备实际桌面入口。锁文件一致时复用已安装的包，并将 Vite 缓存和构建输出隔离在临时目录内。锁文件不同时在临时源码目录运行 `npm ci`。

每组都使用独立的新应用配置目录和用户数据目录。窄屏采集会解除原窗口 800 像素最小宽度，在 390 像素内容宽度下重新挂载页面，确认导航抽屉收起。基线元数据记录固定提交及源码、入口和图片的 SHA-256。候选元数据另外记录工作区当前 HEAD、实际使用的首页 Wasm 摘要及嵌入它的生产包文件名。

输出位于 `artifacts/rust-ui-fidelity/`。

版本号显示在侧栏和底栏。将 3.1.2 原版与 3.1.3-rust.2 窗口直接比较时，两个标签的文字和对齐变化在 1080px 宽度产生 1,360 个差异像素，390px 宽度产生 1,096 个。为验证界面在相同输入下的显示，采集器向原版的临时构建传入当前待测版本号。报告分别记录原始提交版本 `sourceVersion` 和输入版本 `displayVersion`，运行时核对两个实际标签。整窗所有像素（包括版本标签）仍使用同一比较阈值。

- `original-<宽度>-<主题>.png` 为固定基线的窗口内容截图。
- 同名 `.html` 保留原版活动页面的 DOM、内联 SVG、CSS 层叠顺序、字体栈和媒体查询。CSS 中的本地图片以 data URL 内联，可在不启动服务器的情况下打开。采集器剔除脚本、外链、隐藏及 inert 栏目和关闭的对话框。
- 同名 `.json` 记录视口、主题、抽屉状态、渲染器版本、资源及其顺序、关键元素的 CSS 像素矩形、计算样式和字体。HTML 上的 `data-reference-id` 与 JSON 中的元素编号对应。
- 候选的 PNG、HTML、JSON 单独保存在 `candidate/candidate-<宽度>-<主题>.*`。采集器校验基线提交、原图摘要、平台、架构、Electron 和 Chromium 版本，逐像素比较两份真实应用窗口。在 RGBA 任一通道变化时计为一个差异像素。各组差异像素数、最大通道差、两份图片摘要与总差异数写入 `candidate/comparison.json`，存在差异时该命令以非零状态退出。

字体记录来自 Chrome DevTools Protocol 的 `CSS.getPlatformFontsForNode`，其中 `postScriptName` 和 `glyphCount` 是该节点实际绘制的字体及字形数量。本次 Windows 参考机上，标题“开发工作台”使用 Microsoft YaHei UI Bold，副标题使用 Microsoft YaHei UI，输入框占位符混用 Cascadia Mono 与 Microsoft YaHei UI。HTML 使用原版字体栈，字体文件取自运行它的系统。

连续读取同一张静止画面可能命中同一张缓存图像。采集器保存首次稳定帧，再临时隐藏页面的绘制内容，恢复可见性后等待稳定帧，重复两次。每次都核对隐藏与恢复的图像确实不同，并要求两次独立重绘逐像素相同。首次帧与重绘有差异时，报告的 `initialPaint` 记录计数、色差及最多八个坐标，并另存首次帧。成品的原版、候选版和离线页面都使用这个过程；跨版本比较继续检查整幅 RGBA。Linux ARM64 曾在 390×720 深色首页的第一张常用工具卡圆角出现一个蓝色通道的差异，坐标 (36, 426)，原版为 80、候选为 79。旧记录中的候选对离线页面也有一个色阶的差异，原版对离线页面相同。[发生差异的运行](https://github.com/suyh1/DevKit/actions/runs/46655144465/job/142670112899)

采集完毕后，脚本依次激活“浏览工具库”和“回到总览”，暂停由实际控件启动的 CSS 过渡，在 0%、25%、50%、75%、100% 读取计算后的位移，并检查页面焦点和非活动区域的 inert 状态。随后模拟系统“减少动态效果”并重走两个方向。每个尺寸与主题的双向轨迹保存在同名 `-motion.json` 文件。候选版本的完整记录须与同机原版相同。

同一窗口还会向总览控件派发滚轮和触摸事件。测试固定手势间隔，逐项比较像素、行、页滚动，内部滚动到边缘后的继续操作，编辑区、多指、斜向、取消和反向滑动，以及翻页后的焦点和 inert 状态。原版和候选分别运行，再比较完整记录。

工具库卡片在完整桌面程序中另行采集。以下两条命令分别运行原版和候选版，从列表切换到卡片，观察入场、触点倾斜、松开、旋转描边、背光和进入详情。每组各运行一次普通动效和减少动态效果。输出为 `card-motion-*.json`。

Windows 和 macOS 的云端显示器高度有限，工作流以 `DEVKIT_UI_COMPACT_DISPLAY=1` 在 960×560 和 390×560 采集完整原生窗口。Linux 虚拟显示器和标准本机采集使用 1080×720 和 390×720。原版与候选版使用同机的字体和渲染设置，各自加载对应版本的实际页面。独立的工具卡动效轨迹测试通过 Chromium 调试协议固定逻辑视口。

```sh
node rust/ui-reference/capture.mjs --cards-motion 1080-light 390-dark
node rust/ui-reference/capture.mjs --candidate --cards-motion 1080-light 390-dark
```

运行 `node rust/ui-reference/dev/controls-motion.cjs`，用原版和候选版的实际搜索面板、监控图表、窄屏导航抽屉和操作按钮比较中途数值。运行 `node rust/ui-home/dev/skeleton.cjs`，在宽窄屏和明暗主题对照三种骨架屏闪动的 0、640 毫秒两个相位。控件测试覆盖选取的时间点与手势，连续帧率、触摸硬件延迟以及独立 Rust 桌面渲染器需另行验证。

Windows 对照记录中，工具库默认列表直接出现，切到卡片视图才交错入场。打开工具时测到 380 毫秒共享元素展开；关闭唯一任务返回时，两版都将键盘焦点还给来源卡片，随后 36 帧均未出现反向共享元素转场。监控图活动点随输入吸附，数字滚动；两版活动点的动画名和滤镜均为 `none`。这些状态与交互规范中的部分描述存在差别，保真检查以固定提交的实际行为为准。

每次采集都会从另一个独立离线 Chromium 会话打开导出的 HTML，检查没有外部请求，比较所有标记矩形及整窗 RGB 像素。结果保存在 JSON 的 `offline` 字段；发现明显像素差异或矩形偏移时还会保存 `-offline.png` 供检查。该比较检验的是静态首页导出质量。与不同渲染引擎的对照应使用同组 PNG、HTML 和 JSON。

用 `node rust/ui-reference/verify-home.cjs` 在同机替换默认首页的 `.home-launch` 区域。脚本运行 Cargo 导出 Rust 组件，逐个核对区域位置和整窗像素，将结果写入 `artifacts/rust-ui-fidelity/rust-section-parity.json`。外围窗口和侧栏取自同组基线。该命令验证 Rust 的页面输出在同一引擎中的显示结果；独立渲染器另用 [Blitz 检查器](../ui-render-check) 对照。
