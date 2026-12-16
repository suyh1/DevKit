# 从源码运行离线检查

在已安装依赖的 DevKit 源码目录使用 Node.js 24。无需启动应用、共享服务或插件。该脚本没有加入安装包、系统 PATH 或独立服务。可在 Windows x64、Linux amd64 / ARM64、macOS Apple Silicon 的源码目录使用同一命令，分别以各平台实测结果为准。

```sh
node scripts/check-offline.mjs list
node scripts/check-offline.mjs example schema | node scripts/check-offline.mjs check schema -
node scripts/check-offline.mjs check i18n-diff "输入 数据.json"
node scripts/check-offline.mjs check openapi-diff < contract.json
```

每个检查都支持 `example` 生成可直接送入 `check` 的样本。Windows PowerShell 请使用文件参数代替最后一行的输入重定向。带空格的路径使用双引号。请用受控目录的本地普通文件或标准输入，不要把正文放进命令行参数。只读取单份 UTF-8 JSON，最大 1 MiB。程序不会解析 URL。使用操作系统挂载的网络盘仍可能引起文件系统访问。

| 检查 | 输入对象 | 结果计数 |
|---|---|---|
| schema | schema 为 2020-12 定义，sample 为样本 | 不合规的样本数 |
| i18n-diff | source 与 target 分别为原文和译文语言包对象 | 键、类型或 ICU 参数有问题的键数 |
| openapi-diff | source 与 target 分别为旧、新 OpenAPI 3 文档对象 | 发现兼容性问题的操作数 |

结果输出一行 JSON。版本 1 的 code 与进程退出码一致。0 表示检查通过，1 表示存在问题，2 表示用法、格式或输入范围不支持，3 表示运行失败或超时。诊断不会输出原文、值或文件内容。默认 10 秒超时，计算线程限制 V8 老生代 128 MiB。此限制不代表整个进程的最大常驻内存。CI 遇到 2 或 3 应停止并检查输入或运行环境。

```json
{"version":1,"code":1,"status":"fail","check":"i18n-diff","count":1,"unit":"key"}
```

运行 `npm test -- src/check-offline.test.ts` 比对桌面计算与命令行，覆盖合规、违规、非法 UTF-8、路径含中文和空格、无效检查名称和超限文件。
