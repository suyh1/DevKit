# Apple Design 实施与验收记录

对照 [本机工具方案](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md)、[共享栏目方案](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/workspaces.md) 和[平台验收矩阵](acceptance.md)。以下记录对应 Electron/React 的 main 分支。

**最终自动验收通过。** 实现提交 `42f29bd` 的完整回归在 Windows x64、Linux amd64、Linux ARM64 和 macOS Apple Silicon 上均通过，独立 Node.js 服务 ZIP 也通过构建校验。Windows 运行了 108 个本机工具、独立共享栏目、访客授权、原生剪贴板和终端输入，并在打包产物上复测 API、局域网共享和浏览器门户。人工设备验收范围列在文末。[最终完整回归与各平台产物](https://github.com/suyh1/DevKit/actions/runs/47395561175)

## 本机工具

Windows x64 的 Electron 从工具库逐项新建任务。文本任务使用各自的样例，核对实际剪贴板、下载字节、发送给下一工具的输入和过期状态。文件工具读取实际格式的文件。图形工具和色彩工具操作预览或导出控件。下表列出每个工具的实测范围。

| 工具 | ID | 已执行的窗口检查 |
| --- | --- | --- |
| 双表业务键对账 | [reconcile](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L11) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L19) |
| CSV 数据体检 | [csv-health](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L17) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L30) |
| 分类数据透视 | [pivot](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L23) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L31) |
| JSON 字段映射 | [json-map](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L29) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L34) |
| 稳定替名脱敏 | [pseudonym](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L35) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L35) |
| 多语言资源校对 | [i18n-diff](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L41) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L106) |
| Spring 配置覆盖溯源 | [spring-config](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L47) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L86) |
| Excel 工作簿检查 | [excel-inspect](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L53) | 格式样本读取、实际产物或报告检查 |
| Parquet 数据查看 | [parquet-view](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L59) | 格式样本读取、实际产物或报告检查 |
| ZIP 清单与比较 | [zip-inventory](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L65) | 格式样本读取、实际产物或报告检查 |
| SQLite 数据库离线查看器 | [sqlite-inspect](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L71) | 格式样本读取、实际产物或报告检查 |
| JSON 格式化 | [json](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L77) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/tools.test.ts#L6) |
| JSON ↔ YAML | [yaml](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L83) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/practical.test.ts#L9) |
| XML 格式化 | [xml](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L89) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/extended.test.ts#L22) |
| CSV 转 JSON | [csv-json](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L95) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/practical.test.ts#L32) |
| JSON 转 CSV | [json-csv](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L101) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/utilities.test.ts#L42) |
| JSON 路径提取 | [json-path](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L107) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/developer.test.ts#L30) |
| JSON Schema 生成与校验 | [json-schema](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L113) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/developer.test.ts#L38) |
| 批量 Mock 数据 | [mock-data](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L119) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/feature-expansion.test.ts#L12) |
| .env ↔ JSON | [env](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L125) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/developer.test.ts#L89) |
| Properties ↔ JSON | [properties](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L131) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/developer.test.ts#L96) |
| JSON Lines ↔ JSON 数组 | [json-lines](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L137) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/offline-tools.test.ts#L58) |
| Markdown 表格转换 | [markdown-table](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L143) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/offline-tools.test.ts#L70) |
| MyBatis 日志还原 SQL | [mybatis-sql](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L151) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L42) |
| PostgreSQL 执行计划 | [pg-plan](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L157) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L55) |
| Maven 依赖来源 | [maven-path](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L163) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L54) |
| Git 忽略规则解释 | [git-ignore](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L169) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L87) |
| npm 依赖版本比较 | [npm-lock-diff](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L175) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L88) |
| Git 中文更新说明 | [changelog](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L181) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L91) |
| SBOM 组件比较 | [sbom-diff](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L187) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L89) |
| Protobuf 字段兼容性 | [proto-diff](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L193) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L90) |
| JS/TS 语法模板检索 | [ast-search](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L199) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L105) |
| Java 线程栈分析 | [thread-dump](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L205) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L52) |
| GC 停顿时间线 | [gc-pauses](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L211) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L53) |
| Source Map 堆栈定位 | [source-map](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L217) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L56) |
| HAR 请求瀑布 | [har-waterfall](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L223) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L58) |
| OpenAPI 兼容性比较 | [openapi-diff](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L229) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L84) |
| CPU 采样火焰图 | [cpu-profile](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L235) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L57) |
| 构建体积归因 | [bundle-size](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L241) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L59) |
| HTTP 缓存计算 | [http-cache](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L247) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L94) |
| Cookie 发送条件 | [cookie-context](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L253) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L95) |
| JAR 内容检查 | [jar-inspect](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L259) | 格式样本读取、实际产物或报告检查 |
| 国产/多数据库 SQL 方言对照转换 | [sql-dialect](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L265) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/extra-tools.test.ts#L150) |
| JSON 转类型 | [json-code](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L271) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/type-samples.test.ts#L19) |
| 类型转 JSON | [type-json](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L277) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/type-samples.test.ts#L8) |
| SQL 格式化 | [sql](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L283) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/practical.test.ts#L49) |
| 前端代码格式化 | [code-format](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L289) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/developer.test.ts#L19) |
| HTTP 请求代码生成 | [http-code](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L295) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/developer.test.ts#L58) |
| HTTP 状态码速查 | [http-status](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L301) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/developer.test.ts#L123) |
| SemVer 版本范围检查 | [semver](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L307) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/offline-tools.test.ts#L77) |
| 中文乱码诊断修复 | [encoding-repair](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L315) | 格式样本读取、实际产物或报告检查 |
| 文件签名识别 | [file-signature](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L321) | 格式样本读取、实际产物或报告检查 |
| HTTP 原始报文 / Multipart / SSE 拆解器 | [http-raw](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L327) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/extra-tools.test.ts#L159) |
| Base64 编解码 | [base64](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L333) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/tools.test.ts#L41) |
| GZip 压缩与解压 | [gzip](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L339) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/extended.test.ts#L39) |
| URL 编解码 | [url](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L345) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/tools.test.ts#L48) |
| HTML 实体转换 | [html](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L351) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/utilities.test.ts#L37) |
| URL 解析 | [url-inspect](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L357) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/practical.test.ts#L65) |
| Query 参数转换 | [query-string](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L363) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/developer.test.ts#L49) |
| Unicode 转义 | [unicode](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L369) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/developer.test.ts#L111) |
| 离线二维码生成 | [qr-code](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L375) | 二维码生成、读取导出 PNG、解码和容量提示 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/offline-tools.test.ts#L84) |
| 隐形字符定位 | [invisible](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L383) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L108) |
| Markdown 文档体检 | [markdown-lint](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L389) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L107) |
| 模板批量渲染生成器 | [template-render](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L395) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/extra-tools.test.ts#L172) |
| 离线日志文件结构化分析 | [log-analyze](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L401) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/extra-tools.test.ts#L184) |
| 路由与通配符匹配测试 | [route-match](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L407) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/extra-tools.test.ts#L190) |
| 敏感信息与密钥泄露扫描 | [secret-scan](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L413) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/extra-tools.test.ts#L204) |
| 文本与 JSON 差异 | [diff](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L419) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/practical.test.ts#L58) |
| 正则测试 | [regex](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L425) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/tools.test.ts#L73) |
| 文本与命名转换 | [text](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L431) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/utilities.test.ts#L28) |
| 文本统计 | [text-stats](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L437) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/extended.test.ts#L90) |
| 时间区间集合 | [intervals](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L445) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L99) |
| 重复日程预览 | [rrule](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L451) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L98) |
| GeoJSON 离线地图 | [geojson-map](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L457) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L100) |
| 多坐标系离线转换 | [coord-convert](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L463) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/extra-tools.test.ts#L217) |
| 时间戳转换 | [timestamp](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L469) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/offline-tools.test.ts#L50) |
| 进制转换 | [radix](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L475) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/utilities.test.ts#L22) |
| Cron 表达式预览 | [cron](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L481) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/developer.test.ts#L75) |
| IPv4 子网计算 | [ipv4](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L487) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/extended.test.ts#L53) |
| 经纬度工具 | [geo-coordinates](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L493) | 专用经纬度工作台打开、格式转换及相关交互用例 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/geography.test.ts#L130) |
| 证书与域名检查 | [cert-inspect](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L501) | 格式样本读取、实际产物或报告检查 |
| 雪花 ID（Snowflake）解析与生成 | [snowflake](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L507) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/extra-tools.test.ts#L222) |
| CORS / CSP 安全策略检查与模拟 | [cors-csp](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L513) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/extra-tools.test.ts#L229) |
| TOTP / HOTP 动态口令调试 | [otp-debug](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L519) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/extra-tools.test.ts#L243) |
| 哈希计算 | [hash](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L525) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/tools.test.ts#L62) |
| 随机密码生成 | [password](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L531) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/practical.test.ts#L71) |
| JWT 解码 | [jwt](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L537) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/utilities.test.ts#L13) |
| UUID 生成 | [uuid](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L543) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/tools.test.ts#L66) |
| ULID 生成与解析 | [ulid](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L549) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/extended.test.ts#L77) |
| HMAC 签名 | [hmac](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L555) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/developer.test.ts#L105) |
| chmod 权限换算 | [chmod](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L561) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/extended.test.ts#L67) |
| 设计令牌转换 | [tokens](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L569) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L109) |
| SVG 图像优化 | [svg-optimize](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L575) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L112) |
| CSS Grid 布局 | [css-grid](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L581) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/analysis/analysis.test.ts#L110) |
| Mermaid 离线绘图 | [mermaid-diagram](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L587) | 样例运行、逐字复制、导出及新任务输入核对 |
| 截图像素对比 | [pixel-diff](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L593) | 格式样本读取、实际产物或报告检查 |
| 图片压缩对照 | [image-compress](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L599) | 格式样本读取、实际产物或报告检查 |
| 站点图标包 | [favicon-kit](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L605) | 格式样本读取、实际产物或报告检查 |
| 字体文件检查器 | [font-inspect](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L611) | 格式样本读取、实际产物或报告检查 |
| 取色器 | [color-picker](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L617) | 修改颜色、核对复制或对比结果、非法输入与结果失效 |
| 颜色格式转换 | [color-convert](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L623) | 修改颜色、核对复制或对比结果、非法输入与结果失效 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/colors.test.ts#L83) |
| 调色板与色阶 | [color-palette](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L629) | 修改颜色、核对复制或对比结果、非法输入与结果失效 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/colors.test.ts#L84) |
| 渐变生成器 | [color-gradient](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L635) | 修改颜色、核对复制或对比结果、非法输入与结果失效 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/colors.test.ts#L85) |
| 颜色对比度 | [color-contrast](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L641) | 修改颜色、核对复制或对比结果、非法输入与结果失效 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/colors.test.ts#L86) |
| 混色与插值 | [color-mix](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L647) | 修改颜色、核对复制或对比结果、非法输入与结果失效 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/colors.test.ts#L87) |
| CSS 单位换算 | [css-unit](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L653) | 样例运行、逐字复制、导出及新任务输入核对 · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/developer.test.ts#L116) |
| CSS Flex 布局预览 | [css-flex](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L659) | 调整容器宽度、检查布局和 CSS · [运算用例](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/src/offline-tools.test.ts#L85) |
| CSS 动效曲线与阴影可视化 | [css-motion-shadow](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/docs/design/apple-design/tools.md?plain=1#L665) | 切换曲线和阴影、套用预设、删除一层、复制 CSS |

复测入口为 [工具窗口回归](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workflows-smoke.cjs)、[交接与导出](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/interaction-audit-smoke.cjs)、[文件样本](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/analysis-file-smoke.cjs) 和[专题分析](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/analysis-workflows-smoke.cjs)。逐页结果位于运行目录 `artifacts/electron-smoke/workflow-report.json`。

## 共享栏目与流程

23 个栏目均通过桌面 1340 和窄屏 390 CSS 像素的入口及水平溢出检查。窗口实际宽度随 Windows 像素换算有个位数差异，JSON 记录包含请求宽度和实际宽度。每页有两张独立截图。数据库、配置密钥、容器、发布审计、运维手册和网络诊断另以 2 条和 200 条目录数据，从首末项打开详情并检查窄屏返回焦点。

下表依次对应批准清单的 73 行。窗口截图记录页面布局。专题列列出可重跑的相关用例，其断言范围以用例正文为准。

| 栏目 | 方案中的页面与操作 | 复核入口 |
| --- | --- | --- |
| 项目中心 | 目录上方已有档案、分组、状态、排序、网格/列表和批量操作 | [projects](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/projects-smoke.cjs) |
| 项目中心 | 新建、编辑、复制项目均会处理 URL 模板、Query 和默认启用 | [projects](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/projects-smoke.cjs) |
| 项目中心 | 档案编辑含环境变量和项目地址预览，导入有合并/替换，快照支持创建与恢复 | [projects](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/projects-smoke.cjs) |
| 项目中心 | 2–4 份已保存档案共用对照表 | [projects](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/projects-smoke.cjs) |
| 项目中心 | 项目汇集服务、监控、API、Nginx 等资源链接和运行状态 | [projects](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/projects-smoke.cjs) |
| Git 仓库管理 | 仓库登记、选择、文件变更、仓库引用与远端同步共用一页 | [git-workspace](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/git-workspace-smoke.cjs) |
| Git 仓库管理 | 未暂存/已暂存支持多选、批量操作和路径筛选，差异预览可逐块审阅 | [git-workspace](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/git-workspace-smoke.cjs) |
| Git 仓库管理 | 提交说明、修改上次提交、撤销及推送预览已有独立步骤 | [git-workspace](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/git-workspace-smoke.cjs) |
| Git 仓库管理 | 提交图、文件历史路径、引用类型、比较起点和分页并存 | [git-workspace](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/git-workspace-smoke.cjs) |
| Git 仓库管理 | 比较、分块取舍和贮藏记录分别有视图 | [git-workspace](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/git-workspace-smoke.cjs) |
| Git 仓库管理 | 逐仓库设置默认权限与访客例外 | [git-workspace](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/git-workspace-smoke.cjs) |
| 团队环境配置与密钥中心 | 配置集、项目和环境筛选、变量行、显隐和复制共享编辑区 | [workspace-pages](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| 团队环境配置与密钥中心 | 对比表、版本及 .env/JSON 导出涉及不同环境与明文权限 | [workspace-pages](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| 待办清单 | 清单目录、原始文本、任务工具、归档和发布设置并存 | [sharing-settings](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/sharing-settings-smoke.cjs) |
| 待办清单 | 大纲、分组、子任务、验收、续做点、引用和视图由文本衍生 | [sharing-settings](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/sharing-settings-smoke.cjs) |
| 发布单与操作审计中心 | 发布单含版本、项目、分支/Tag、核查清单、发布说明、回滚预案 | [workspace-pages](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| 发布单与操作审计中心 | 时间线列时间、操作者、模块动作、详情和结果 | [workspace-pages](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| HTTP 调试 | “接口项目／快速请求”内另有请求集合与会话历史 | [api](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/api-smoke.cjs) |
| HTTP 调试 | 表单编辑请求，包含参数、鉴权和正文类型 | [api](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/api-smoke.cjs) |
| HTTP 调试 | API 项目选择、接口目录、设计/文档/调试、项目设置与导入共享上下文 | [api](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/api-smoke.cjs) |
| HTTP 调试 | 基本信息、路径/Query/Header/Cookie 参数、鉴权、请求体与响应定义分段编辑 | [api](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/api-smoke.cjs) |
| HTTP 调试 | 文档展示约束、Schema 和响应示例 | [api](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/api-smoke.cjs) |
| HTTP 调试 | 项目元信息、接口目录及环境变量同页 | [api](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/api-smoke.cjs) |
| HTTP 调试 | 执行前参数与最终请求预览、响应正文/头、采用响应示例已有入口 | [api](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/api-smoke.cjs) |
| HTTP 调试 | 集合步骤可设置预期状态、提取变量，顺序发送并校验 | [api](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/api-smoke.cjs) |
| 接口模拟服务 | 接口目录、项目基础地址、接口设置及调用地址共用详情 | [collaboration](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/collaboration-smoke.cjs) |
| 接口模拟服务 | 每接口含响应场景和匹配条件 | [collaboration](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/collaboration-smoke.cjs) |
| 接口模拟服务 | 响应格式、生成视图、预览参数、模板及字段规则分散在场景详情 | [collaboration](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/collaboration-smoke.cjs) |
| 接口模拟服务 | 初始模板、初始条数、恢复数据和开放写入共处 | [collaboration](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/collaboration-smoke.cjs) |
| 接口模拟服务 | 可查看调用头、命中原因与重放 | [collaboration](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/collaboration-smoke.cjs) |
| 数据库与缓存工作台 | 连接档案按引擎填写文件、主机、端口和认证 | [workspace-pages](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| 数据库与缓存工作台 | Redis Key 浏览、SQL 表结构浏览共用详情 | [workspace-pages](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| 数据库与缓存工作台 | Redis 命令台与 SQL 查询台都有执行、收藏及结果分页 | [workspace-pages](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| 服务管理 | 主机清单、服务目录与不同运行类型共用服务管理 | [jar](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/jar-smoke.cjs) |
| 服务管理 | 日志与可输入控制台以不同入口打开 | [jar](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/jar-smoke.cjs) |
| 服务管理 | 替换流程含来源选择、原文件、备份和运行状态 | [jar](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/jar-smoke.cjs) |
| 服务管理 | 运行设置含健康检查、环境档案、重启与日志策略，系统自启另有对话框 | [jar](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/jar-smoke.cjs) |
| Nginx 配置 | 新建/登记、主机选择、主文件、附属文件和运行目录依赖实例来源 | [nginx](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/nginx-smoke.cjs) |
| Nginx 配置 | 字段配置、全文编辑、多配置文件和草稿共用实例详情 | [nginx](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/nginx-smoke.cjs) |
| Nginx 配置 | 影响图、变更预览、备份及检查并应用形成连续流程 | [nginx](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/nginx-smoke.cjs) |
| Nginx 配置 | 实例日志视图、运行状态与启停控件各有入口 | [nginx](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/nginx-smoke.cjs) |
| 容器与 Compose 管理 | Compose 编排与本机容器两视图，登记含绝对目录和文件名 | [workspace-pages](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| 容器与 Compose 管理 | 容器行含镜像、状态、端口与日志，栈和单容器均可启停 | [workspace-pages](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| 定时任务调度中心 | 调度任务、执行历史、任务编辑及系统片段各有入口 | [workspace-pages](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| 定时任务调度中心 | 任务表内有状态、计划、下次执行和运行操作 | [workspace-pages](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| 监控中心 | 列表、状态筛选、检测样本、事件时间线和立即检测共存 | [monitor](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/monitor-smoke.cjs) |
| 监控中心 | HTTP/TCP、自定义或关联来源、维护窗口、Webhook、启用定时检测同表单 | [monitor](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/monitor-smoke.cjs) |
| 日志中心 | 主机筛选、来源列表、故障前后 5 分钟入口及四窗独立流 | [logs](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/logs-smoke.cjs) |
| 日志中心 | 关键词／正则、级别、主机脱敏、复制筛选内容与导出有界原始范围 | [logs](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/logs-smoke.cjs) |
| 局域网主机 | 连接清单、主机库、分组标签、发现与导入都有独立状态 | [inventory-navigation](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/inventory-navigation-smoke.cjs) |
| 局域网主机 | 不同协议的账号、串口参数、加密、终端和起始目录各有条件字段 | [inventory-navigation](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/inventory-navigation-smoke.cjs) |
| 局域网主机 | 主机发现、批量导入、旧版 SSH 导入与跳板档案均有专门界面 | [inventory-navigation](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/inventory-navigation-smoke.cjs) |
| 局域网主机 | 终端、远程桌面、文本剪贴板与会话标签各占独立区域 | [inventory-navigation](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/inventory-navigation-smoke.cjs) |
| 局域网主机 | 本地/远端两栏、传输队列、记录及冲突对话框并存 | [inventory-navigation](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/inventory-navigation-smoke.cjs) |
| 网络与本机环境诊断 | Hosts 方案编辑、保存、启用并应用到系统与当前系统内容同页 | [workspace-pages](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| 网络与本机环境诊断 | 端口视图列端口、协议、监听地址、进程名及终止入口 | [workspace-pages](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| 跨网互联 | 跨网互联有服务转发、原 IP 互通、经 A 访问局域网，模式及 A 的能力检测影响表单 | [sharing-settings](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/sharing-settings-smoke.cjs) |
| 跨网互联 | 互通方案涉及 A/B/C、安装位置、SSH 档案与验证 | [sharing-settings](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/sharing-settings-smoke.cjs) |
| 跨网互联 | 网段、接入方式、连通验证和导出设备配置共享区域 | [sharing-settings](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/sharing-settings-smoke.cjs) |
| 开发文档管理 | 开发文档管理共用知识库外壳，内含 Linux 手册、自建文档和收藏 | [development-docs](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/development-docs-smoke.cjs) |
| 开发文档管理 | 有章节目录及正文；长命令和外部引用可能很长 | [development-docs](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/development-docs-smoke.cjs) |
| 团队知识库 | 文件夹、项目标签筛选、草稿、反向引用与正文共享入口 | [inventory-navigation](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/inventory-navigation-smoke.cjs) |
| 团队知识库 | 独立写作、Markdown 预览、资源批量引用以及本地草稿恢复 | [inventory-navigation](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/inventory-navigation-smoke.cjs) |
| 团队知识库 | 历史版与当前版可比较并恢复 | [inventory-navigation](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/inventory-navigation-smoke.cjs) |
| 运维脚本库与参数化手册 | 模板库含风险等级、动态参数、命令预览、执行与输出 | [workspace-pages](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| 运维脚本库与参数化手册 | 模板编辑含名称、分类、风险、脚本及参数定义 | [workspace-pages](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) |
| 局域网快传 | 在线直传与主机暂存有各自的文件、文本/链接、密码和有效期 | [collaboration](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/collaboration-smoke.cjs) |
| 局域网快传 | 收件箱按类型/状态筛选，直传、取件、复制与保存有不同动作 | [collaboration](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/collaboration-smoke.cjs) |
| 局域网快传 | 独立快传链接、短地址、二维码及发布者取件密码是不同入口 | [collaboration](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/collaboration-smoke.cjs) |
| 本机文件共享管理 | 主机管理与访客下载有不同页面，清单按状态筛选，详情有范围与多个地址 | [sharing-settings](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/sharing-settings-smoke.cjs) |
| 本机文件共享管理 | 编辑支持文件、文件夹、端口、下次恢复、独立访问和发布到门户 | [sharing-settings](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/sharing-settings-smoke.cjs) |
| 截图协作白板 | 画板库支持截图或空白尺寸、搜索、协作绘图和原图对照 | [collaboration](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/collaboration-smoke.cjs) |
| 截图协作白板 | 原图分界、线宽、标注记录、撤销个人上一笔、管理画板与导出并存 | [collaboration](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/collaboration-smoke.cjs) |

[全部栏目入口与目录详情回归](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workspace-pages-smoke.cjs) 生成 `artifacts/electron-smoke/workspace-pages.json`，截图以 `workspace-栏目名称-宽度.png` 命名。

## 专项核对

| 对象 | 输入与操作 | 本地结果 |
| --- | --- | --- |
| 双表对账 | 对订单与商品组成的业务键排序，再从金额变更打开详情 | 订单 001 的左表值 18 和右表值 19 对应到正确源记录 |
| 脱敏副本及配置覆盖 | 替名后查看预览，展开 Spring 配置键 | 预览只列选定字段；同一键可以看到基础配置、Profile 和变量覆盖 |
| 导航与主题 | 顶部及侧栏切换按组、自定义；拖动、键盘排序、取消和重载。检查主题、缩放和减少动态 | 快捷入口、保存顺序和键盘返回检查通过，生成导航和主题截图 |
| 长目录 | 2 条小样本，以及 100 个服务、300 个日志来源、100 个 Nginx 实例、50 台主机，打开首末项后返回 | 宽窄窗口中对象、可见行和键盘焦点符合断言 |
| 配置集权限 | 请求单键明文，尝试读取历史或无权导出；另用临时 Hosts 文件先预览，预览后修改文件再提交 | 历史摘要无明文；原文件变化会拒绝写入；重新预览后保存到测试文件 |
| 浏览器协作 | 独立访客登录，检查只读和可编辑界面，文件下载、快传与画板 | 仅在当前访问权限内显示操作；测试使用本机临时服务及样本文件 |

确认来源包括 [主题与导航](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/design-smoke.cjs)、[库存与焦点](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/inventory-navigation-smoke.cjs)、[共享协作](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/collaboration-smoke.cjs) 和[服务端权限回归](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/server/ops-workspaces.check.mjs)。

## 外壳及独立入口

| 入口 | 复测方式 |
| --- | --- |
| 总览、分类、快捷打开、收藏、任务条和工作区恢复 | [导航、排序与焦点](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/navigation-smoke.cjs)、[主题、缩放、减少动态与外观](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/design-smoke.cjs)、[工作区保存及恢复](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/interaction-audit-smoke.cjs) |
| 工具标题、参数、文件拖入、结果、查询和流程编辑 | [本机工作流](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/workflows-smoke.cjs)、[格式、样例与各类扩展](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/analysis-workflows-smoke.cjs) |
| 设置、配置与共享权限 | [设置及访客权限预设](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/sharing-settings-smoke.cjs)、[项目、档案、快照与访客会话](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/projects-smoke.cjs) |
| 关闭、托盘、独立运维窗口 | [关闭、表单放弃与存储锁](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/close-smoke.cjs)、[服务及远程控制台](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/jar-smoke.cjs) |
| 浏览器门户、独立快传和只读文件目录 | [门户浏览器控件](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/portal-smoke.cjs)、[跨窗口文件收发](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/collaboration-smoke.cjs)、[目录和 ZIP 下载](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/electron/sharing-settings-smoke.cjs) |

## 可复核的执行结果

| 检查 | 本地结果 |
| --- | --- |
| TypeScript 与 Vite 生产构建 | 通过 |
| 工具、转换与组件单元测试 | 33 个测试文件，449 项通过 |
| 文档生成和一致性 | 8 项通过，生成后再次检查一致 |
| 项目、Git、运维数据与打包规则 | 项目 23 项、Git 3 项、运维 4 项、打包规则 5 项通过 |
| Windows Electron | 108 个工具逐项打开并运行，23 个共享栏目分别在 1340 px 和 390 px 窗口打开 |
| HTTP 服务与访客权限 | 65 项中 62 项通过、3 项按运行环境跳过。包含访客鉴权、共享数据并发与文档内容。 |
| 桌面与局域网服务 | 20 项通过，包括断开 SSH 后的服务状态恢复。 |
| 外观与导航 | 12 套主题分别检查浅色和深色，另测键盘焦点、200% 缩放、减少动态及强制颜色 |

GitHub Actions 的手动完整回归为四个桌面目标分别保存共享栏目截图和数据量检查记录。表格中的本地数量仅统计本次实际运行的对应套件。

窗口复核发现并修复了三个只看数据断言不容易发现的问题。XML 漏闭合标签能跳回原文；窄屏门户收起分组标签，为栏目标题保留空间；Linux 验收环境安装中文字体，并在导航抽屉完全收起后保存窄屏截图。Debian 安装包同时推荐中文字体。

## 四平台窗口实测

在实现提交 `f0998d3` 的[完整回归](https://github.com/suyh1/DevKit/actions/runs/47380692302)中，四个桌面运行器均已完成共享栏目检查。每个平台包含 23 个栏目在 1340 px 和 390 px 的 46 张截图，另有 6 个双栏目录各以 200 条记录复查两种宽度的首末项。已下载并核对全部 184 张截图对应的文件、栏目名和页面宽度记录。

| 平台 | 窗口与截图 | 对应流水线 |
| --- | --- | --- |
| Windows x64 | 46 / 46 | [窗口步骤与日志](https://github.com/suyh1/DevKit/actions/runs/47380692302/job/145208086839) |
| Linux amd64 | 46 / 46 | [窗口步骤与日志](https://github.com/suyh1/DevKit/actions/runs/47380692302/job/145208086944) |
| Linux ARM64 | 46 / 46 | [窗口步骤与日志](https://github.com/suyh1/DevKit/actions/runs/47380692302/job/145208086833) |
| macOS Apple Silicon | 46 / 46 | [窗口步骤与日志](https://github.com/suyh1/DevKit/actions/runs/47380692302/job/145208086812) |

初次完整回归时，macOS 进程管理器未能核实部分服务的 PID 身份。经批准扩展修复后，Apple Silicon 在 `ea5a6ca` 上重新执行并通过真实 Java 服务启动、停止和重开，共享控制台，独立监督进程，以及可执行程序和 npm 进程树四组检查。系统参数中空格、空参数和中文均保持边界，同一秒内启动的不同进程也能区分。该次回归已完成 macOS 镜像校验。[Apple Silicon 实机日志](https://github.com/suyh1/DevKit/actions/runs/47383359511/job/145217476370)

macOS 的服务身份用例纳入[独立无窗口回归](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/.github/workflows/macos-service-identity.yml)，调整相关代码时自动执行。最终复测共 32 项，其中 29 项通过、3 项按平台跳过；另核实服务进程离开原进程组后会被排除。[针对进程组与身份的复测结果](https://github.com/suyh1/DevKit/actions/runs/47384421778)

访客确认 SSH 指纹后，新会话将键盘焦点送入终端输入区，可立即输入并收到回显。关闭会话仍返回主机列表或余下的会话标签。门户回归通过系统输入事件验证焦点和真实回显；运维清单回归验证从首项、末项进入和返回的位置。

## 验收边界

macOS 验证本机客户端和页面窗口。回环部署测试需要执行 Windows PE 或 Linux ELF 目标程序，由对应系统的运行器验证。

### 真实屏幕阅读器

在 1280 × 800 的有窗口浏览器里运行系统读屏软件，通过 Guidepup 采集操作期间的实际播报文本。以未登录访客打开回环测试主机，聚焦访客名称，按 Tab 进入受保护的口令框并输入测试口令。先提交错误口令，再以正确口令登录并定位“搜索共享资源”。随后打开本机 JSON 格式化工具，先提交无效文本，再改为有效 JSON 并重试。三组记录均包含字段名称、凭据错误、登录后控件和两种处理结果，采集文本中均未出现完整口令。

| 系统与读屏软件 | 浏览器 | 观察到的播报 | 证据 |
| --- | --- | --- | --- |
| Windows x64 · NVDA | Chromium 159 | 读出访客名可留空、口令受保护、凭据错误、“正在处理”“处理失败”和“已完成”。凭据错误在此次操作中读了两遍。 | [NVDA 实际播报](https://github.com/suyh1/DevKit/actions/runs/47402274647/job/145283536890) |
| macOS 15 Apple Silicon · VoiceOver | Chromium 159 | 标识安全输入框，读出凭据错误、JSON 解析错误及“重试”，成功后读出“已完成”。 | [VoiceOver 实际播报](https://github.com/suyh1/DevKit/actions/runs/47402274647/job/145283537329) |
| Ubuntu 26.04 x64 · Orca | Firefox 159 | 标识口令输入框，读出错误提示和登录后搜索按钮，分别播报“正在处理、处理失败”和“正在处理、已完成”。 | [Orca 实际播报](https://github.com/suyh1/DevKit/actions/runs/47402274647/job/145283537552) |

检查范围是读屏软件输出的文字和控件状态。未人工试听发音；Windows 运行器报告当前语音不支持简体中文。以上场景可通过 [Real screen readers 工作流](https://github.com/suyh1/DevKit/blob/5a2ee93e714918fc4efccbe67f0519f68c17ea5c/.github/workflows/screen-readers.yml) 手动复测。

### 移动设备软键盘

本次发布按项目维护者决定跳过真机软键盘验收。键盘弹出后登录按钮是否仍可见、中文候选词确认与软键盘收起后的焦点恢复，均未计入通过项。
