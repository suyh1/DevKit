# 工具和编辑器的行为基线

基线为 DevKit 3.1.2。2026-12-01 在 Windows 工作区运行 `node node_modules/vitest/vitest.mjs run src/nginx-language.test.ts src/developer.test.ts`，两个原版测试文件共 28 项通过。以下两处替代方案尚待 Rust 实现及对照验证。

## 格式化后的文本会被用户复制和保存

[`formatCode`](../../src/developer.ts) 使用本地 Prettier，固定行宽 100、关闭内嵌语言格式化，支持两档缩进、两种引号及 JS/JSX、TS/TSX、HTML、CSS、SCSS。现有测试验证示例输出片段、二次格式化幂等、语法错误和输入上限。进行迁移时，应从原版录制完整结果，包括末尾换行、语法错误文本，以及含 emoji 的 200,000 个 UTF-16 码元边界。[现有用例](../../src/developer.test.ts)

Biome 提供 Rust 格式化器，其上游明确列出对象属性引号、TSX 泛型逗号以及对非法语法的处理差异。可将这些输入加入对照录制，按每种语言检查输出，再决定哪些路径能接入。GitHub 于 2026-12-01 记录约 2.6 万星、当日有推送，仓库标识 Apache-2.0。[上游差异说明](https://biomejs.dev/formatter/differences-with-prettier/) · [项目与许可](https://github.com/biomejs/biome)

## 编辑器的行为跨越语法解析与输入设备

[`CodeEditorView`](../../src/CodeEditorView.tsx) 在运行时切换语言、自动换行、缩进、只读状态及无障碍名称。自定义 Nginx 高亮会区分指令与同名参数，还处理未闭合字符串、CRLF、BOM 和多种变量。迁移时可先重放现有 token 断言，再在真实编辑控件操作中文输入法、切换语言、撤销、只读复制、键盘焦点与大文档滚动。[Nginx 用例](../../src/nginx-language.test.ts) · [CodeMirror DOM 视图](https://github.com/codemirror/view)

Tree-sitter 提供增量语法解析及 Rust 绑定，可评估其语法树和高亮结果。输入法、撤销记录、屏幕阅读器和滚动须由选定的 GUI 组件提供，并分别验证。GitHub 于 2026-12-01 记录约 2.8 万星、当日有推送，项目采用 MIT 许可。随包采用具体语言语法时，应核查对应语法仓库的许可。[Tree-sitter 源码与许可](https://github.com/tree-sitter/tree-sitter)

## 已有的表格分析 Rust 代码

Excel 工作表分析已经经由 WASM 调用 Rust 的 calamine。ExcelJS 在文件分析测试里生成样本。迁移这条路径时可复用 Rust 单元，将原生入口与当前 WASM 入口接到相同文件，比较工作表顺序与可见性、公式缓存、合并区域、日期文本、CSV 换行和百万单元格错误。这样也能验证移除浏览器绑定后调用方接收的报告字段。[分析实现](../tools/src/excel.rs) · [WASM 调用处](../../src/wasm/reports.ts) · [现有测试](../../src/analysis/analysis.test.ts)
