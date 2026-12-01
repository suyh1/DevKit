# 剪贴板文本限制

[原生库](native/Cargo.toml)仅使用 Rust 标准库。对 UTF-8 文本调用 `check_text_str`，对系统或浏览器给出的原始 UTF-16 码元调用 `check_text_utf16`。两者均返回与[原函数](../../src/clipboard-formats.ts)相同的中文提示，允许粘贴时返回空字符串。

桌面 VNC 上限为 4 MiB，计入 UTF-8 文本字节。网页端的 256 KiB 缓冲区要容纳末尾空字符，RDP 还需检查 UTF-16 转换后的占用。两项都超限时，先报告 UTF-8。未成对的代理码元按 TextEncoder 的替换规则计入 UTF-8 长度，并在 UTF-16 中占一个码元。

桌面 VNC、网页 VNC 和网页 RDP 的文本剪贴板面板与直接粘贴均通过[浏览器绑定](../clipboard-binding)调用同一个 `check_text_utf16`。网关超限后的提示也复用该入口。WebAssembly 随应用内嵌，在本机进行校验。

## 开发验证

在仓库根目录运行下列命令。外层 crate 和 N-API 绑定供 rust-anything 重放原版录制，应用可直接依赖内层原生库。

```sh
cargo test --locked --manifest-path rust/clipboard-formats-rs/native/Cargo.toml
node rust/clipboard-formats-rs/check-boundaries.mjs
node rust/clipboard-binding/dev/check.cjs
rust-anything build rust/clipboard-formats-rs
rust-anything diff rust/clipboard-formats-rs
rust-anything gate rust/clipboard-formats-rs
```

对照脚本用 Node.js 24 运行原版，并将同一段 UTF-16 原始字节交给 Rust，覆盖阈值、中文、代理对、未配对代理码元、内嵌 NUL 和两种缓冲区同时超限。rust-anything 自动生成的 N-API 包装会拒绝未配对代理码元，原生库的 UTF-16 入口直接覆盖这一输入。

会话检查在离线 Electron 页面加载真实的 `SessionClipboard`、`bindRemoteClipboard` 和随包 Wasm，以本地替身接收发送回调。七组输入分别经过“读取本机文本”、“发送到远端”和受信的 Ctrl+V 事件，验证截断边界、提示和实际交给宿主的字符串。
