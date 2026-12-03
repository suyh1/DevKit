# 原版首页 Rust 渲染

`devkit-ui-home` 根据原版工作台的 `Overview.tsx` 生成首页首屏 `.home-launch`。默认收藏来自 `App.tsx`，新用户看到的三个工具按 JSON、时间戳、文本差异排列。共享栏目按 `src/catalog.ts` 中的顺序与置顶配置展示。按钮图标来自原界面实际使用的 Lucide SVG，许可证见 `LICENSE-lucide`。

`shared_card_contents(ids, pinned, apple, open_search)` 生成共享卡片内部的表头与快捷按钮。调用方传入当前可用栏目 ID 并按显示顺序绑定交互。`shared_home_html_with` 还会按总览规则过滤、限量并生成外层容器。`home_launch_html(apple)` 生成默认首屏的初始 DOM，可与原版样式一起用于渲染验证。完整首屏导出只生成静态 HTML，搜索、粘贴、识别和浏览等交互由宿主提供。

在仓库根目录运行以下命令，可将首屏导出到本地，并核对已录制的完整首页。Rust 库与导出工具均无外部依赖。

```sh
cargo run --locked --manifest-path rust/ui-home/Cargo.toml -- --export home-launch.html
cargo test --locked --manifest-path rust/ui-home/Cargo.toml
```

可加 `--apple` 或 `--ctrl` 切换原版快捷键文本。[固定首屏 HTML](dev/default.html) 来自 Windows Electron。历史采集来自提交 `617a1cc00e2e55df90928993c3e7333c575fe8ce`；当时检查了宽窄屏、自定义置顶顺序、指针及键盘触发。如今 Rust 测试直接读取固定数据，不提取旧提交或启动历史应用，不能据此推断当前桌面的首页交互相同。

`skeleton_layouts()` 定义原版编辑器、项目中心与列表三种加载状态的节点、默认提示及无障碍属性。正常前端入口由 React 挂载这些节点。自定义提示保留在宿主文本节点中，空字符串、换行、角括号和孤立 UTF-16 代理码元都能原样传递。

总览和工具库之间的滚轮与触摸翻页由 Rust 的 `DeckGestures` 判断，网页宿主通过首页 Wasm 调用。滚轮手势若已在文本框或页面内滚动，到达边缘后需开始下一次手势才会翻页。宿主提供实际滚动位置、焦点以及 CSS 过渡。上述 Cargo 测试验证滚轮累计距离、手势间隔、过渡冷却和触摸取消。

工具库和全局搜索共用 Rust 的 `ToolIndex`。首次查询从实际工具注册表建立索引，可按中文名称、英文名、用途和别名查找。收藏和最近使用影响同一查询的排序。从工具返回时，工具库仍按打开前的历史顺序显示。历史对照脚本曾检查全库、空结果、缩写、中文空格及收藏和最近使用组合；其未提交的修改保存在 `dev/*.txt`，只作来源记录。

Skeleton 曾与固定提交 `617a1cc` 的 CSS 在 1080×720、390×720 明暗窗口对照，包括提示、辅助技术语义和动画的两个时间点。旧采集器已移除。当前独立原生工作台的整窗验收使用[固定的进制转换基线](../ui-reference/README.md)，不包含首页或 Skeleton。
