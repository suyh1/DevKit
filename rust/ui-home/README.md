# 原版首页 Rust 渲染

`devkit-ui-home` 根据原版工作台的 `Overview.tsx` 生成首页首屏 `.home-launch`。默认收藏来自 `App.tsx`，新用户看到的三个工具按 JSON、时间戳、文本差异排列。共享栏目按 `src/catalog.ts` 中的顺序与置顶配置展示。按钮图标来自原界面实际使用的 Lucide SVG，许可证见 `LICENSE-lucide`。

`shared_card_contents(ids, pinned, apple, open_search)` 生成共享卡片内部的表头与快捷按钮。调用方传入当前可用栏目 ID 并按显示顺序绑定交互。`shared_home_html_with` 还会按总览规则过滤、限量并生成外层容器。`home_launch_html(apple)` 生成默认首屏的初始 DOM，可与原版样式一起用于渲染验证。完整首屏导出只生成静态 HTML，搜索、粘贴、识别和浏览等交互由宿主提供。

在仓库根目录运行以下命令，可将首屏导出到本地，并核对已录制的完整首页。Rust 库与导出工具均无外部依赖。

```sh
cargo run --locked --manifest-path rust/ui-home/Cargo.toml -- --export home-launch.html
cargo test --locked --manifest-path rust/ui-home/Cargo.toml
```

可加 `--apple` 或 `--ctrl` 切换原版快捷键文本。开发对照脚本 `node rust/ui-home/dev/capture.cjs` 会用已有项目依赖在隐藏的 Electron 窗口中挂载原版总览，比较八组共享卡片和两种快捷键的完整首屏。若已按 `rust/ui-reference/README.md` 采集完整窗口，脚本还会比对 1080、390 像素宽的明暗主题记录。仓库中的完整首屏基准来自 Windows Electron；Apple 快捷键通过原组件的平台参数验证。独立挂载时 Headless UI 生成的文本域 ID 与完整应用不同，对照脚本将该项统一为完整窗口的真实 ID。原版改动后，可在复核原版源码与完整窗口记录后用 `--write` 更新图标、注册表和基准 HTML。

对照脚本通过 `git show 617a1cc00e2e55df90928993c3e7333c575fe8ce:src/Overview.tsx` 取得迁移前组件，本地 Git 历史需包含此提交。Vite 分别挂载该组件与当前使用 Rust/Wasm 的真实宿主。脚本在桌面与窄屏分别检查六项自定义置顶顺序，点击首项图标子节点、末项文本和搜索快捷键，再用 Enter 和空格触发对应按钮，核对宿主回调收到的目标栏目。

`skeleton_layouts()` 定义原版编辑器、项目中心与列表三种加载状态的节点、默认提示及无障碍属性。正常前端入口由 React 挂载这些节点。自定义提示保留在宿主文本节点中，空字符串、换行、角括号和孤立 UTF-16 代理码元都能原样传递。

总览和工具库之间的滚轮与触摸翻页由 Rust 的 `DeckGestures` 判断。桌面和浏览器工作台通过随包的首页 Wasm 调用同一个实现。滚轮手势若已在文本框或页面内滚动，到达边缘后需开始下一次手势才会翻页。原版宿主继续提供实际滚动位置、焦点以及 CSS 过渡。运行 `cargo test --locked --manifest-path rust/ui-home/Cargo.toml` 验证滚轮累计距离、手势间隔、过渡冷却和触摸取消。

运行 `node rust/ui-home/dev/skeleton.cjs` 可与固定提交 `617a1cc` 的 Skeleton 和 CSS 对照。验证覆盖 1080×720、390×720 的浅色及深色窗口，检查默认和自定义提示的 DOM、辅助技术语义、矩形、更新时的根节点身份，以及闪动动画在 0 和 640 毫秒时的窗口像素。
