# 3.1.3 原生总览对照

对照来自 Linux amd64 的 3.1.3 正式发行包，标签提交为 `26800cea248822db06fb88673bb57712383a070e`，DEB 的 SHA-256 为 `d858e9fb3c173360aba717a4e7ea6b205478c2245bbb10b49a1dc5c2f7349b98`。在全新配置目录启动，使用默认主题、空任务列表、DPR 1 和减少动态效果，捕获窗口内容区。390 像素宽使用视口模拟。六份原图在 [fixtures/overview-3.1.3-linux-x64](fixtures/overview-3.1.3-linux-x64) 中。

候选图由同一 Linux 环境中的 release 构建使用原生 Vello CPU 渲染器输出。下表比较同位置的 8 位 RGB 值。最后一列统计至少一个通道差值大于 8 的像素，便于区分细微混色差异与明显的布局差异。

| 视口 | 主题 | 完全相同的像素 | 完全相同比例 | 通道差值大于 8 |
| --- | --- | ---: | ---: | ---: |
| 1360 × 880 | 浅色 | 509,159 / 1,196,800 | 42.54% | 2.87% |
| 1360 × 880 | 深色 | 269,727 / 1,196,800 | 22.54% | 2.90% |
| 1080 × 720 | 浅色 | 417,306 / 777,600 | 53.67% | 4.04% |
| 1080 × 720 | 深色 | 228,068 / 777,600 | 29.33% | 4.06% |
| 390 × 720 | 浅色 | 151,576 / 280,800 | 53.98% | 8.88% |
| 390 × 720 | 深色 | 113,115 / 280,800 | 40.28% | 8.82% |

原生工具数量、版本号、次要文字的对比度、字体栅格化、背景渐变与部分边框仍有差异。上述数值仅覆盖默认总览。可在仓库根目录复核一组图像，软件要求为 Rust、Python 3 和 Pillow。

```sh
cargo build --release --locked --manifest-path rust/native-workbench/Cargo.toml
rust/native-workbench/target/release/devkit-native-workbench --capture-view overview /tmp/native-home.png 1360 880 light
python rust/ui-reference/compare-render.py rust/ui-reference/fixtures/overview-3.1.3-linux-x64/home-1360-light.png /tmp/native-home.png --difference /tmp/home-difference.png
```

比较器遇到任何 RGB 差异即返回退出码 1。更改宽度、高度、主题及参考文件名可复核其余五组。

## Linux 窗口响应时间

在同一 X11 测试显示器、1360 × 880 窗口和 release 优化模式下，通过 XTest 从偏好设置页点击顶栏搜索，再用 Escape 关闭。每次从点击开始采集，直到对话框区域出现画面变化。两种构建各测五次，读屏开销计入时间。

| 测试构建 | 五次采样（毫秒） | 中位数 |
| --- | --- | ---: |
| 本次调试中保留的 Tiny-Skia 中间构建 | 577、726、672、667、723 | 672 毫秒 |
| Vello CPU 与搜索局部刷新 | 93、61、69、69、51 | 69 毫秒 |

另在原生窗口里把 74,800 个字符粘贴到 Base64 任务，执行转换并翻到第二页。通过系统剪贴板读回的完整输出为 99,736 个字符，与独立编码结果逐字节相同。
