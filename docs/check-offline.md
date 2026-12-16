# 在终端和持续集成中执行离线检查

桌面安装版包含 `devkit offline`。命令复用应用内的运行时，不需要另装 Node.js，不打开窗口，不加载个人资料、插件或共享服务。没有网络访问需求。Windows 和 Linux 安装后打开新终端即可使用，macOS 将应用拖入“应用程序”并启动一次以注册命令。同名命令已存在、没有写入权限或直接使用解压目录时，请用完整路径。

| 平台 | 查看可用检查 |
|---|---|
| Windows x64 | 在安装目录使用 `.\bin\devkit.cmd offline list` |
| Linux amd64、ARM64 | `/opt/devkit/bin/devkit offline list` |
| macOS Apple Silicon | `/Applications/DevKit.app/Contents/Resources/bin/devkit offline list` |

独立项目服务 ZIP 不含此命令。在源码目录安装依赖后也可使用 Node.js 24，将下列命令中的 `devkit offline` 换成 `node scripts/check-offline.mjs`。

```sh
devkit offline list
devkit offline example schema | devkit offline check schema -
devkit offline check i18n-diff "输入 数据.json"
devkit offline check openapi-diff < contract.json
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

## 在流水线中判断结果

以下写法会保留原始退出码。持续集成系统可以将 1 标为待修复，将 2 和 3 标为输入或运行环境错误。不要把包含凭据的完整文档写入日志。

```sh
status=0
devkit offline check schema "输入 数据.json" || status=$?
exit "$status"
```

PowerShell 脚本可通过 `$LASTEXITCODE` 读取退出码。Windows PowerShell 旧版的文本管道可能转换非 ASCII 字符，含中文的样本优先使用 UTF-8 文件。

构建时只将计算核心及所需依赖编译为一个模块并放入桌面归档，核对文件摘要和大小上限。安装检查从临时目录运行三个样本，验证管道、超时、非 ASCII 路径、四类退出码、无个人资料写入，并继续核对原有插件命令。手动复查可用 `node scripts/check-installed-offline.mjs "启动器的完整路径"`。仅脚本所在的源码目录需要 Node.js 24。
