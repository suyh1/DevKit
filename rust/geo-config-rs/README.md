# 经纬度配置与缓存签名

本 crate 对应 DevKit 的两个函数。原生调用方在 Cargo 依赖中设置 `default-features = false`，不需要 Node。默认的 `scaffold` 特性供迁移期间通过 N-API 与原版对照使用。[原版配置和签名算法](../../src/geo-config.ts)

- `port::validate_geo_options` 合并默认值、检查选项和精度，并对坐标与半径应用 200 个 UTF-16 码元的上限。
- `geo_signature_utf16(&[u16], options)` 接收编辑器的原始文本。抽取模式把该文本计入缓存签名。孤立高、低代理码元以小写 JSON 转义写出，有效代理对与正常字符原样保留。
- 配置值以 `serde_json::Value` 传入。将原始 UTF-16 配置值传给 `js::utf16_string(&units)` 可保留孤立代理码元。已验证转换、圆周和抽取三个模式，以及 `lon`、`lat`、`centerLon`、`centerLat`、`radius` 的码元长度和错误消息。

扩展属性名可包含未配对代理码元。原生导入使用 `Utf16GeoOptions` 按插入顺序保存 UTF-16 键，用 `validate_utf16_options` 验证，计算签名时调用 `geo_signature_utf16(input, utf8_options(&options))`。验证结果保留扩展键和顺序，数组索引键按数值升序返回，签名只使用当前模式的计算字段。已知属性名均为有效 UTF-8 的调用方可继续使用原有入口。

开发用 N-API 桥先按 JavaScript 对象展开语义获取键值，再按原始 UTF-16 属性名选择参与计算的字段。扩展键 U+D800、U+DFFF 和 U+FFFD 在结果中各自独立。对照测试同时验证 Symbol 键、以 NUL 结尾的键、`__proto__` 数据属性、getter 读取次数以及继承和不可枚举属性的处理。[原版对照用例](tests/utf16.check.mjs)

在仓库根目录运行以下命令，可分别核验原生调用、录制用例和实际 JavaScript 输入。对照用例使用 Node.js 24 加载现有 TypeScript 源文件。

```sh
cargo test --locked --no-default-features --manifest-path rust/geo-config-rs/Cargo.toml
rust-anything gate rust/geo-config-rs
node --test rust/geo-config-rs/tests/utf16.check.mjs
```

现有录制包含 480 项及 25 个抛错输入。UTF-16 对照包括高低代理项、成对 emoji、中文、引号、反斜杠、控制字符及 200/201 个码元的边界。Rust 单元测试另从原生 UTF-16 入口验证同一签名格式。[录制元数据](recorded-from.json) · [原生入口用例](tests/utf16.rs)
