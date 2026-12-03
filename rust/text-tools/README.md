# Base64、URL、Unicode 转义、文本哈希与进制转换

原生工作台调用 `devkit_text_tools::transform_for_workbench(tool, input, option)`。三个参数均为 `&str`，返回 `Result<String, String>`。Base64 和 URL 接受 `encode`、`decode`，哈希接受 `SHA-1`、`SHA-256`、`SHA-384` 和 `SHA-512`，空算法默认 SHA-256。两个上限按 UTF-16 码元计数，分别是输入 2,000,000 和结果 4,000,000。直接调用 `transform` 可获得原始转换函数的输出。

## 原版对照

在仓库根目录运行 `cargo test --locked --manifest-path rust/text-tools/Cargo.toml`，用[已录制的原版输入和结果](cases.jsonl)逐项核对输出和错误消息。大输出比较完整内容的 SHA-256 及 UTF-8 长度。测试不生成新基线，也不启动浏览器或旧桌面；原生程序仅链接 Cargo 的运行依赖。[转换入口](../../src/tools.ts)、[历史工作台 Worker](../../src/tool.worker.ts)

原生文本参数是有效 UTF-8；未配对的 UTF-16 代理码元无法传入此接口。文件 Base64、文件哈希和清单比较使用独立的产品入口。

Unicode 转义使用 `transform_unicode` 接收和返回 UTF-16 码元。解码同时支持四位和花括号形式，错误位置按原始文本的 UTF-16 偏移计数。原工作台、任务配方及直接转换入口都使用随包的 Wasm。原版 JavaScript 转义算法保存在对照测试中。

进制转换使用 `convert_radix` 在 Rust 中解析并格式化二、八、十、十六进制整数，支持正负号及 4096 位输入。工作台、任务配方和直接转换入口共用此实现。进制运算使用 [num-bigint](https://github.com/rust-num/num-bigint)。

历史录制涵盖进制前缀、16 种进制组合、4096 位边界、未配对的 UTF-16 代理项、带百分号的混合文本、错误提示以及输入输出上限。`record.cjs.txt` 和 `record-worker.mjs.txt` 只保留录制来源，不是可执行的更新命令。[浏览器绑定](../text-binding/src/lib.rs)

### 进制结果的窗口对照

原版的 `-0x20000000000001` → `-9007199254740993` 状态保留了两种宽度、两种主题的四份 Windows x64 整窗 PNG 和对应的原始几何/字体元数据。对照当前原生程序的实际帧请运行[进制窗口验收](../ui-reference/README.md)，不能把转换函数测试或旧宿主的运行结果当作像素一致。
