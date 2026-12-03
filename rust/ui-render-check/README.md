# 原版页面的 Blitz 渲染对照

此独立检查器以单个离线 HTML 为输入。页面使用已捕获的原版 DOM、按原顺序内联的 CSS、SVG 及 data URL 资源。Blitz 解析 HTML、计算样式与布局。绘制图层中含有颜色矩阵或分量传递滤镜时，检查器使用 Tiny-Skia；其余画面继续使用 Vello CPU。两种后端均以 DPR 1 绘制固定大小的 PNG。程序原样使用文档中的 `data-theme`，命令参数同时给媒体查询设置浅色或深色偏好。系统字体从运行检查的主机取得。

在仓库根目录运行以下命令。构建需 Rust 工具链及供 Stylo 生成 CSS 属性表的 Python 3，设置 `PYTHON3` 可选择解释器路径。

```sh
cargo run --locked --manifest-path rust/ui-render-check/Cargo.toml -- artifacts/rust-ui-fidelity/original-1080-light.html 1080 720 light artifacts/rust-ui-fidelity/blitz-1080-light.png '.home-launch' '.smart-open textarea' '.home-bento-card'
```

可选的 CSS 选择器会输出各匹配项的序号及 x、y、宽、高，单位为 CSS 像素。外部资源请求会报告错误并终止。四份原版 HTML 均只请求了一份内联 WebP。相同主机两次运行 390 深色的 PNG SHA-256 相同。

## 首页验证

Windows 上以相同的系统字体、窗口尺寸、DPR 和主题，对照原版 Electron 和 Blitz。每个关键矩形比较 x、y、宽、高四个值。明显色差列统计 RGB 至少一个通道相差超过 16 的像素比例。

| 画面 | 四个值均相差至多 1px | 最大矩形分量差 | RGB 完全相同 | 明显色差 |
| --- | ---: | ---: | ---: | ---: |
| 1080×720 浅色 | 13/33 | 23.03px | 48.43% | 9.64% |
| 1080×720 深色 | 13/33 | 23.03px | 37.09% | 35.17% |
| 390×720 浅色 | 8/31 | 189.88px | 24.31% | 25.40% |
| 390×720 深色 | 8/31 | 189.88px | 20.24% | 39.30% |

本次首页验证未通过。两种宽度的外壳、顶栏和底栏位置与原版一致，文本框占位提示在 Blitz 截图中缺失，高度由 74px 变为 93.30px。390px 宽时，原版上下排列常用工具和共享栏目，Blitz 仍将它们并排显示。开启 Stylo 的 `:has()` 能正确解析工作区外边距规则，开启容器查询解析后，当前 Blitz 的容器尺寸查询方法仍直接返回空值。[Blitz 容器尺寸查询实现](https://github.com/DioxusLabs/blitz/blob/1c447cb07a60249eeed942f080e6985224ed61ac/packages/blitz-dom/src/stylo/dom.rs#L717-L724)

上表记录只使用 Vello CPU 时的基线。深色首页背景使用串联的反色、色相旋转和饱和度滤镜；Vello CPU 的适配层只能转换部分单节点滤镜。[Vello CPU 的滤镜转换](https://github.com/DioxusLabs/anyrender/blob/92d2a9ea4f27075f840b6d36a42da8a1ffc1746f/crates/anyrender_vello_cpu/src/filters.rs)

## 深色背景的滤镜对照

检查器读取完成层叠和布局后的绘制指令，根据可见图层所用的滤镜选择栅格化后端，再用该后端绘制原始图形。Tiny-Skia 可顺序执行颜色矩阵和分量传递，能处理原版背景中串联的三个滤镜。选择逻辑适用于其他页面和主题。单测在浅色视口绘制红色方块与黑色背景，核对反色和半透明滤镜叠加得到的青色像素、范围外背景和无滤镜的对照。可运行 `cargo test --locked --manifest-path rust/ui-render-check/Cargo.toml`。[Tiny-Skia 滤镜图执行器](https://github.com/DioxusLabs/anyrender/blob/5d59eaea58a09ed854512d9949c790df8489c29b/crates/anyrender_tiny_skia/src/image_filters/graph.rs)

在同一 Windows 主机用相同的四份原版 HTML 与 Electron 截图逐像素比较。浅色两份 PNG 与 Vello 基线逐字节一致。深色画面的最大布局偏差和文本框高度维持原值；改进集中在背景颜色。

| 画面 | 后端 | RGB 完全相同，前→后 | 明显色差，前→后 |
| --- | --- | ---: | ---: |
| 1080×720 浅色 | Vello CPU | 48.43%→48.43% | 9.64%→9.64% |
| 1080×720 深色 | Tiny-Skia | 37.09%→45.24% | 35.17%→7.58% |
| 390×720 浅色 | Vello CPU | 24.31%→24.31% | 25.40%→25.40% |
| 390×720 深色 | Tiny-Skia | 20.24%→27.46% | 39.30%→22.83% |

## 依赖边界

依赖由本目录的 Cargo.lock 锁定。Blitz 0.3.0-beta.6 固定到包含原生占位文字支持的 Git 提交，首次构建需要下载这份源码。其余绘制依赖为 Stylo 0.24、AnyRender 0.15、Vello CPU 0.19 和 `anyrender_tiny_skia` 0.1.1。后者使用 Rust 的 `tiny-skia` 0.12 软件栅格化。PNG/WebP 解码、WOFF 支持、中文分词及字体整形仍使用原有 Rust 依赖。平台字体发现依赖 Windows DirectWrite、macOS CoreText、Linux Fontconfig。Windows 本机默认 MSVC 开发构建的导入表另含系统 DLL、UCRT、VCRUNTIME140.dll。检查器不随 DevKit 成品分发。

本次实测针对 Windows 离线静态首页。页面交互、输入法、辅助功能和另外三个发布目标仍需要各自的验证。

## 容器查询修复实验

对同版本发布源码的临时副本做了两轮实验，保存原应用的 CSS、DOM、字体和图片输入。第一轮让 Blitz 向 Stylo 返回 Taffy 布局得到的内容盒尺寸，排除内边距、边框及滚动条；尺寸变化后重新匹配容器后代的规则并布局。四组输出与未修改的 Blitz 逐像素相同。检查 Stylo 的 Servo 分支后发现，`@container` 语法、`cqi` 等六个容器长度单位和 `container` 简写还受到 Gecko 专用编译条件限制。[规则解析](https://github.com/servo/stylo/blob/32359dc3f17780ee269980cb7a3a7f8597a1dc0e/style/stylesheets/rule_parser.rs) · [长度单位](https://github.com/servo/stylo/blob/32359dc3f17780ee269980cb7a3a7f8597a1dc0e/style/values/specified/length.rs#L189-L196) · [简写声明](https://github.com/servo/stylo/blob/32359dc3f17780ee269980cb7a3a7f8597a1dc0e/style/properties/shorthands.toml#L211-L214)

第二轮同时允许 Servo 按已有偏好解析上述语法。下表以原版 Electron 为基准，对比未修改的 Blitz 和临时修改后的 Blitz。明显色差的通道阈值仍为 16。

| 画面 | 1px 内矩形数量，前→后 | 最大矩形分量差，前→后 | 明显色差像素，前→后 |
| --- | ---: | ---: | ---: |
| 1080×720 浅色 | 13→11 / 33 | 23.03→22.30px | 9.64%→7.94% |
| 1080×720 深色 | 13→11 / 33 | 23.03→22.30px | 35.17%→34.68% |
| 390×720 浅色 | 8→9 / 31 | 189.88→22.30px | 25.40%→14.05% |
| 390×720 深色 | 8→9 / 31 | 189.88→22.30px | 39.30%→30.93% |

390px 的工具与共享栏目恢复上下排列，内容区的水平起点和“浏览工具库”按钮矩形与原版对齐。仍有文本框占位、固有高度、文字尺寸与深色滤镜差异。四组实验截图使用 `artifacts/rust-ui-fidelity/container-trial-*.png`，对应几何结果使用同名 TSV。

另在同一份 DOM 上依次调整 800→1200→800px 宽度。一个内容宽度为 60%、含内边距与边框的外层容器，其 `50cqi` 子项实测为 240→360→240px；命名内层容器的 300px 查询断点也随之正确切换。但以下独立样例显示，临时方案遇到固有尺寸布局会持续振荡：

```html
<!doctype html>
<style>
  #box { display: inline-grid; container-type: inline-size; }
  #child { width: 280px; }
  @container (width > 100px) { #child { width: 20px; } }
</style>
<div id="box"><div id="child">hello</div></div>
```

把样例另存为 HTML 后，按前述命令传入 `'#box' '#child'` 即可输出矩形。Electron 的容器宽度是 0px，子项宽度是 280px。临时修复中的容器依次量出 280、20、280、20px，直至 16 次的实验保护上限。Taffy 0.16.1 在样式定义中明确注明仍缺少尺寸与行内尺寸包含。这是布局算法的一部分，继续重排或增加迭代次数都不能提供 CSS 要求的隔离。此次实验未引入临时引擎补丁或变更产品依赖。[Taffy 的包含行为](https://github.com/DioxusLabs/taffy/blob/d0ab9cf7344d702d2d24774d31e5237bde989c14/src/style/mod.rs#L524-L536)

## 实际文本框的占位提示与高度

2026-12-01 在 Windows 上重新构建本次变更前后的检查器，用同一份原版 HTML 和原版 Electron 窗口 PNG 测量。两种宽度、两种主题下，Rust 首页识别框的高度均由 93.296875px 恢复为原版的 74px。中文提示使用控件自身的字体和 `::placeholder` 颜色绘制。输入时提示消失，清空后恢复。Blitz 的该项改动仍在上游评审，其公开测试报告中有三项 CSS 用例回退，分别涉及作用域、插槽和伪元素中的属性引用。[锁定的实现](https://github.com/open-pencil/blitz/commit/00653f3e3eafb0589fc00bb3b481f1bbc2a73245) · [上游测试结果](https://github.com/DioxusLabs/blitz/pull/1815)

共享 TextArea 组件使用 `field-sizing: content`。当前 Stylo 的 Servo 构建尚不解析该属性。检查器在这些原版组件上读取实际编辑值或占位提示的已换行布局，将排版高度换算成 CSS 像素，由原样式继续决定边框、内边距、高度上下限和显式高度。测试覆盖普通 textarea 的 rows 尺寸、输入和清空时的可见像素、中文多行长值、DPR 2 下从宽到窄再恢复时的自动换行。[共享控件样式](../../shared/text-controls.css) · [Rust 实现](src/text_area.rs)

| 窗口 | RGB 完全相同，前→后 | 明显色差，前→后 |
| --- | ---: | ---: |
| 1080×720 浅色 | 48.78%→48.26% | 9.66%→9.25% |
| 1080×720 深色 | 43.88%→43.73% | 7.60%→8.32% |
| 390×720 浅色 | 33.07%→31.28% | 25.39%→26.53% |
| 390×720 深色 | 30.12%→28.28% | 22.33%→24.44% |

原版宽屏文本框顶部位于 232.33px，Rust 为 242.23px。首页内容按剩余空间居中，控件变矮也会移动标题与卡片。窄屏时两版文本框的可用宽度不同，提示的自动折行位置随之不同。全窗像素验收仍未通过。

同一构建也重新验证了上文的固有宽度示例。Rust 的 `inline-grid` 容器仍宽 280px，原版宽 0px。锁定的 Blitz 在容器尺寸查询时返回空值，Stylo 的 Servo 容器查询解析改动仍在评审，Taffy 0.16.1 仅实现布局与绘制包含。窄屏栏目仍需修复尺寸包含、查询匹配和重新布局。[Blitz 尺寸查询](https://github.com/open-pencil/blitz/blob/00653f3e3eafb0589fc00bb3b481f1bbc2a73245/packages/blitz-dom/src/stylo/dom.rs#L717-L724) · [Stylo 容器查询](https://github.com/servo/stylo/pull/351) · [Taffy 的实现范围](https://github.com/DioxusLabs/taffy/pull/1128)
