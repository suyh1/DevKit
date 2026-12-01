# DevKit 的 Rust 模块

`rust-build` 的[全项目迁移清单](MAP.md)记录原生库、桌面、独立服务和远端助手的进度。新增的[经纬度配置](geo-config-rs)和[剪贴板文本校验](clipboard-formats-rs)提供原生库入口。开发期间使用 rust-anything 对照 TypeScript 的输入、输出和错误。共享服务的 [Rust 迁移入口](app)目前仅供本机重放原版 HTTP 行为。

`tools` 负责 SQLite、Excel 和 JSONL 路径汇总，`hash` 提供分块 SHA-256，`ssh-agent` 实现远端工作区的请求分派、分帧和关闭等待。三个模块编译为 WebAssembly。浏览器和 Electron 使用随包的本地模块，SSH 部署把对应模块发送给远端已有的 Node 平台适配器。构建产物与源码一同提交，四个桌面发行目标使用相同字节。

## 重新生成

`devkit-hash` 同时提供供原生 Rust 调用的 `rlib`。原生调用者通过 `FileHash::new()`、`update(&[u8])`、`finish()` 计算相同的小写十六进制 SHA-256。原生目标只依赖 SHA-256 实现；Cargo 为 Wasm 构建启用浏览器绑定。在仓库根目录运行 `cargo test --locked --manifest-path rust/Cargo.toml -p devkit-hash` 可验证空文件及跨块二进制输入。

在仓库根目录使用 Rust stable、Clang（含 WebAssembly 目标）和与 Cargo.lock 匹配的 wasm-bindgen CLI。Linux 构建示例如下。

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
npm run build:rust
npm run build
npx vitest run src/analysis/analysis.test.ts src/analysis/extra-tools.test.ts src/analysis/rust-files.test.ts
node --test server/ssh-agent.check.mjs
```

若 Clang 在单独的工具链目录中，通过 `CC_wasm32_unknown_unknown` 指向该可执行文件。桌面端与独立服务的用户无需安装构建工具链。

## 行为验证

迁移时使用 rust-anything 5.1.0 的 `app record` 和 `app replay`，针对旧实现记录空文件及 Unicode 哈希、含隐藏表与公式的工作簿、普通 SQLite 表、JSONL 路径汇总以及 SSH 的 EOF、release 和缺少日志权限响应。`WITHOUT ROWID` 的回归用例采用 SQLite 引擎生成的复合主键表。前端和 SSH 另有直接使用分发模块的自动化测试。

## 单机测量

在 Linux x64 和 Node.js 24.22.1 下，通过应用的文件分析和摘要入口，对比 3.1.1 提交 `04adbb2` 与随包的 Rust/Wasm 模块。每项先预热，再交替运行新旧实现各七次，每次核对完整输出。表内为中位耗时，包含文件读取和报告生成。

| 输入和操作 | 迁移前 | 迁移后 |
| --- | ---: | ---: |
| 128 MiB 文件，分块计算 SHA-256 | 717.22 ms | 438.10 ms |
| 1,800 行 × 10 列 XLSX，含公式及合并区域，导出检查报告 | 604.32 ms | 17.34 ms |
| 200,000 条 JSONL，按请求路径归组并统计延迟 | 215.38 ms | 141.42 ms |

SQLite 的验证重点是复合主键、整数精度和分页正确性。SSH 仍使用随包的远端 Node 运行时执行系统操作，三个目标的压缩运行时合计约 122 MiB。本次测量范围为上述三项操作，整机启动与空闲内存尚无对照数据。
