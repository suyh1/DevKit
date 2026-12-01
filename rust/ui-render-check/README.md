# 原版页面的 Blitz 渲染对照

此独立检查器以单个离线 HTML 为输入。页面使用已捕获的原版 DOM、按原顺序内联的 CSS、SVG 及 data URL 资源。Blitz 解析 HTML 和 CSS，Vello CPU 以 DPR 1 绘制固定大小的 PNG。程序原样使用文档中的 `data-theme`，命令参数同时给媒体查询设置浅色或深色偏好。系统字体从运行检查的主机取得。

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

深色首页的背景在 Blitz 中明显偏灰。即使开启 CPU 滤镜功能，其上游后端也不支持原版反色、色相旋转和饱和度换算所需的全部滤镜节点。PNG 与对应矩形清单由检查流程输出至 `artifacts/rust-ui-fidelity/`。[Vello CPU 的滤镜转换](https://github.com/DioxusLabs/anyrender/blob/92d2a9ea4f27075f840b6d36a42da8a1ffc1746f/crates/anyrender_vello_cpu/src/filters.rs)

## 依赖边界

依赖由本目录的 Cargo.lock 锁定。采用 crates.io 的 Blitz 0.3.0-beta.6、Stylo 0.24、AnyRender 0.15 和 Vello CPU 0.19，使用 Rust 的 PNG/WebP 解码、WOFF 支持、中文分词及字体整形。平台字体发现依赖 Windows DirectWrite、macOS CoreText、Linux Fontconfig。Windows 本机默认 MSVC 开发构建的导入表另含系统 DLL、UCRT、VCRUNTIME140.dll。检查器不随 DevKit 成品分发。

本次实测针对 Windows 离线静态首页。页面交互、输入法、辅助功能和另外三个发布目标仍需要各自的验证。
