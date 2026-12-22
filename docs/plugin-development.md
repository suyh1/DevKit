# DevKit 插件跨仓库联调

插件开发仅修改 DevKit-Plugins。主程序提供[稳定接口与兼容边界](plugin-boundaries.md)。在本地或 Codex Cloud 验证插件时，从 DevKit 根目录运行 `npm run dev:plugins`。命令读取两个工作目录的当前文件，未提交的代码也生效。每次运行重新构建，无需先发版、改插件版本或手工安装。只运行自己编写或审查过的源码，构建脚本和 Node 工具具有当前用户的权限。

主程序编译、打包和运行均不读取相邻插件源码。跨仓库测试会从已核实来源的仓库构建临时服务和搜索模块。没有相邻仓库时，独立宿主测试只验证平台接口、基础搜索和模拟签名包。完整联调请同时准备两个仓库。修改智能识别和其他插件协同时，在联调命令中同时列出搜索提供方与目标插件的目录名。

## 公共契约 2.0

桌面启动清单中的停用项可标记为 `verificationPending`。它只表示已读到签名声明，不能用于授权、文件访问或判断安装完整性。管理页及恢复核对会重新读取完整清单。启用时仍校验当前安装记录、文件及依赖。

签名目录第二版使用独立的 plugin-catalog-v2 地址。发布者由验签公钥确定。插件声明、分组和局部入口的校验规则见 shared/plugin-contract-v2.mjs。插件仓库固定同版快照。未安装时不注册入口。目录更新独立于本地启用状态，安装时会比对包内声明。用 node --test server/plugin-contract-v2.check.mjs 检查隔离安装、权限、升级和回退。

完整入口键由发布者、逻辑插件、入口组和局部名构成，例如 `publisher/sample/workspaces/editor`。同名的非独占入口可以共存。保存链接、收藏、草稿来源和授权时使用完整身份。短名仅在归属唯一且与历史持有者一致时可用，遇到歧义要重新选择。目录第一版只能用于识别旧安装，更新到受信任的第二版包后才能运行。

## 双栏文件会话

文件驱动可导出 `fileWorkbench = true` 复用双栏浏览与传输队列。仅在实现完整目录列表、目录管理、文件传输和同名冲突处理后启用。未声明时继续使用简版面板。工作台由会话返回的能力决定，协议显示名只用于展示。

宿主在同一会话中串行调用 `transferFile(session, action, value, file, control)`。目录操作为 `file-list`、`file-mkdir`、`file-rename` 和 `file-remove`。`complete: true` 要求列出全部子项，新建目录须返回路径，`merge: true` 仅允许合并同名目录。传输沿用 `file-upload`、`file-download`。网页端只传递已授权的数据流。驱动可通过可选的 `control.signal` 和 `control.progress(bytes)` 接收取消、上报当前文件已传字节数。宿主保留本机路径校验和共享访问控制。

## 桌面框选接口

工具客户端从 `devkit:files`、工作区从 `devkit:v1/files` 取得 `captureRegion()`。仅在用户直接点击时调用，不接受坐标和屏幕 ID。用户拖动确认后返回 PNG Blob，取消返回 null。调用方须保留原内容直到收到有效图片，停用、切换任务或卸载后丢弃过期结果。旧版宿主请先检测方法是否存在，再提示使用系统截图和粘贴。共享页面与独立服务无此能力。

桌面端的框选接口与内置截图工具共享同一取屏内核，调用接口不创建工具任务。工具客户端可在提供 Workbench 的同时声明 imageAction 短按钮文案。用户主动点击后，新任务通过 initialImage 属性收到一份带标注的 PNG File。接收方自行校验图片，插件未启用时不显示该操作，图像不写入任务选项。

## 一次性准备

两个仓库分别检出到同一父目录下的 `DevKit` 与 `DevKit-Plugins`。在 Codex Cloud 环境里把这两个 GitHub 仓库都选上，新任务开始后确认分支和提交。若目录不同，在运行时将 `DEVKIT_PLUGINS_REPO` 设为插件仓库的路径。使用 Node.js 24，在两边分别安装锁定的依赖。

```sh
# 从 DevKit 根目录开始，适用于 Linux 云端
(cd ../DevKit-Plugins && npm ci --ignore-scripts --no-audit)
npm ci --ignore-scripts --no-audit
npm run dev:plugins -- --changed
```

将下文的 `<directory>` 换成插件在 `plugins/` 下的实际目录名。第一条联调命令核对本次生成的插件包、签名清单、安装摘要和入口归属，正常时会列出插件 ID、版本和 SHA-256。它不需要显示器或 Electron 二进制。需要界面测试时，在有网络的准备阶段额外执行 `npm rebuild electron` 和 `node -p "require('electron')"`，并在 Linux 安装 Electron 系统依赖、Xvfb 和中文字体。无图形桌面时运行 `xvfb-run -a npm run dev:plugins -- --smoke <directory>`。

## 自动联调

两仓准备好后，在任一仓库正常运行 `npm test`，通过后会自动在主程序中检查插件库 `plugins/` 下未提交的新增和修改。已暂存文件也算在内。校验失败会使测试命令失败。没有相关改动、未找到配套仓库或缺少另一仓库的依赖时，终端会说明跳过原因。禁用 npm 生命周期脚本时不会触发 `posttest`。此时可直接运行下方命令。

从 DevKit-Plugins 发起时会查找同级的 `DevKit` 或 `toolkit`。自动发现会核对 GitHub 来源。使用自己的分支仓库或其他目录结构时，显式设置受信任的绝对路径 `DEVKIT_HOST_REPO` 和 `DEVKIT_PLUGINS_REPO`。两仓的 `AGENTS.md` 提醒 Codex 在提交前联调，并在需要界面验证时加跑 Electron。普通测试不会在保存文件时弹出窗口。

## 按修改范围选择

| 场景 | 在 DevKit 中执行 |
| --- | --- |
| 自动检查插件仓库中已暂存、未暂存及新建的插件文件 | `npm run dev:plugins -- --changed` |
| 只检查指定插件，可一次指定多个 | `npm run dev:plugins -- <directory>` |
| 打开共享栏目、执行工具示例并检查结果状态 | `npm run dev:plugins -- --smoke <directory>` |
| 亲自操作插件界面，关闭预览后清理本次配置 | `npm run dev:plugins -- --desktop <directory>` |
| 指定插件源码位置（PowerShell） | `$env:DEVKIT_PLUGINS_REPO = 'D:\code\DevKit-Plugins'` |

- 参数使用插件仓库 `plugins/` 下的**目录名**。目录名不一定等于工具入口 ID。平台分包使用逻辑包目录名，不附加平台后缀。
- `--smoke` 对所选插件的工作区和工具检查 390 和 1360 像素宽度下的可见性及横向溢出。SQLite 还会用含虚拟生成列和追加默认列的数据库，对照预览值和实际导出的 CSV。
- `--changed` 比较插件仓库的工作目录和 HEAD，只识别 `plugins/<目录>/` 下的文件。可与手工指定的 ID 或 `--smoke` 一起使用。已经提交的修改、只改宿主、修改公共 SDK 等场景，请显式指定受影响插件。整个目录已删除时无法再构建该插件。
- 联调使用当前源码的快照。修改后重新执行命令。如果有多个相互依赖的插件，请在同一次命令中列出。旧版脚本、缺包、重复完整入口键、独占冲突、摘要不符都会报错，修正后直接重试。不会拿发布包顶替本次源码。
- 传入串口插件时校验全部目标，按 Windows x64、Linux amd64、Linux ARM64、macOS Apple Silicon 选择本机驱动。SSH 运行时保留不同远端目标，首次构建可能要下载 Node.js 发行包，离线可预设 `DEVKIT_SSH_NODE_DIST_DIR`。注册检查不等同于真实串口、网络和远端执行测试。

## 试用未发布的新插件

在插件仓库中参考 [demo-upper](https://github.com/suyh1/DevKit-Plugins/tree/main/examples/demo-upper) 和 [demo-panel](https://github.com/suyh1/DevKit-Plugins/tree/main/examples/demo-panel)。将自己的目录放在 `plugins/<id>/` 下，目录名和 `plugin.json` 中的 ID 保持一致。首次试用无需登记发行版本。下面假定已按[插件开发手册](https://github.com/suyh1/DevKit-Plugins/blob/main/docs/development.zh-CN.md)将示例复制到独立开发副本的 `plugins/` 下。

```sh
npm run dev:plugins -- demo-upper --run demo-upper hello
npm run dev:plugins -- --smoke demo-upper demo-panel
```

第一条会从临时安装目录启动文本工具，结果应为 `HELLO`。`--run` 后依次提供工具 ID 和一个输入字符串，适合不依赖浏览器且可使用空选项的文本工具。不要在命令行输入密钥。第二条实测新工具和工作区，检查 390 和 1360 像素下的可见性及横向溢出。

正式安装和隔离联调使用同一套入口注册逻辑。请按[接口与版本对照表](plugin-boundaries.md#兼容范围)填写声明。主程序给文本工具提供通用输入、输出和 `hello` 示例，给工作区提供桌面栏目。不会自动注册服务端操作或授予共享权限。复杂界面可由插件的工作区提供。主程序按既有接口开放服务、协议和原生能力。内置入口和重复的完整入口键受保护，同名非独占入口按完整键分别打开。

**正式接入**时还要核对工具与栏目注册、总览匹配、权限和实际数据流程。宿主从正在运行的签名版本读取入口，插件只在插件仓库提交并按[发布流程](https://github.com/suyh1/DevKit-Plugins/blob/main/docs/development.zh-CN.md)升版和签名。

## 隔离与回归

每次运行都在系统临时目录创建独立的包、宿主副本、安装记录和设置。开发清单使用本轮生成的临时密钥签名，私钥只在内存中存在。主程序仍按自身公钥检查正式清单。联调不写入正式安装、`dist/`、版本锁或测试包缓存。正常结束或受控失败后清理本轮目录。手动预览中主动操作的外部文件、服务和设备仍会受到实际影响。

`npm run test:dev-plugins` 可在主仓库单独执行。两个仓库都准备好时，设置 `DEVKIT_TEST_CROSS_REPO=1` 可自动在独立副本中创建全新示例、修改同版源码并比较结果，无需手动复制示例。再设置 `DEVKIT_TEST_CROSS_REPO_UI=1` 会实际渲染修改后的工作区和全新入口。

```sh
DEVKIT_TEST_CROSS_REPO=1 DEVKIT_TEST_CROSS_REPO_UI=1 xvfb-run -a npm run test:dev-plugins
```

## English

Use `publisher/logical-id/group/local-id` for saved links and references. Independent providers may share a local name. A short link only works if it resolves uniquely and still belongs to its original owner. Legacy catalogs can identify an installation, but activation requires a signed format 2 package.

With both checkouts ready, a successful `npm test` in either repository triggers headless checks for uncommitted plugin edits through `posttest`. Failures propagate to npm. Missing checkouts, missing dependencies or clean plugin sources produce a skip message. Use the explicit commands below if lifecycle scripts are disabled. The plugin checkout looks for a sibling named DevKit or toolkit. For a trusted fork or custom layout, set `DEVKIT_HOST_REPO` and `DEVKIT_PLUGINS_REPO` to the absolute checkout paths.

Check out DevKit and DevKit-Plugins side by side on Node.js 24. Run `npm ci --ignore-scripts` in each checkout. Set `DEVKIT_PLUGINS_REPO` to the plugin checkout if needed. Replace `<directory>` with the folder name under `plugins/`. In DevKit, run `npm run dev:plugins -- <directory>` for headless builds, signature, installation and registration checks. Use `--changed` for staged, unstaged and untracked files under `plugins/`. Specify IDs for committed edits and changes to the SDK or host. Run again after each edit. Use only trusted source code.

For Electron, prepare the binary with `npm rebuild electron` and `node -p "require('electron')"`. Use `npm run dev:plugins -- --desktop --changed` for manual testing. On headless Linux, install Electron system dependencies, Chinese fonts and Xvfb, then run `xvfb-run -a npm run dev:plugins -- --smoke <directory>`. The session uses an isolated profile. External operations performed in the preview still affect real resources.

Installed packages and isolated previews register text workers, workspace panels and overview commands through the same signed declarations. See the [plugin guide](https://github.com/suyh1/DevKit-Plugins/blob/main/docs/development.md) for examples. After copying the sample plugins, `npm run dev:plugins -- demo-upper --run demo-upper hello` returns `HELLO`. For an automated test in a disposable checkout, set `DEVKIT_TEST_CROSS_REPO=1` and run `npm run test:dev-plugins`. Include `DEVKIT_TEST_CROSS_REPO_UI=1` to test actual rendering. Desktop entries do not grant service permissions or native access.

Each run signs its own test catalog with an ephemeral key. Release keys, public catalogs, normal profiles and build output remain separate. Hardware and remote runtimes require additional testing on their targets. Keep plugin source, documentation, tests and releases in DevKit-Plugins.

## 空宿主和离线验证

桌面包和独立服务 ZIP 均不附带插件目录。新配置在首次获取目录前的插件列表为空。离线验证使用同一发布批次的签名清单和安装包。主程序以临时密钥和虚构包独立测试。历史签名样本与原始交付回归由插件仓库 tests/fixtures 和 tests/delivery.host.mjs 维护，仅跨仓测试使用。开发联调的密钥随隔离环境销毁。

使用 node scripts/dev-regression.mjs sharing-settings 检查独立会话中的共享授权、草稿恢复及协作。使用 npm run dev:plugins -- --smoke 加上受影响的目录名检查工作区、示例和布局。输出中的注册、实际运行以及未连接设备分开记录。

### Declarative desktop layouts

Each signed UI entry has one slot, layoutVersion 1 and a layout JSON file under the package root. The public SDK validates the component, variant and exact ordered list of child mounts. The host keeps ownership of the mounted content, permissions and actions. It rejects unknown keys, missing mounts and executable content. Only desktop is implemented for these layout slots.

| Slot | Component | Variants | Required children | Selection |
| --- | --- | --- | --- | --- |
| shell.layout | frame | left, right | navigation, content, status | replace |
| shell.navigation | navigation | compact, spacious, top, floating | entries | replace |
| overview.layout | overview | columns, stack | search, actions | replace |
| overview.widgets | toolLinks | history, favorites | title, links | append |
| tool.card | card | accent, plain | icon, title, description, actions | replace |
| shell.status | counter | opened, running | label, value | append |

The toolLinks layout requires an integer limit of 1–8. Its signed entry must request read access with the exact variant. The application filters unavailable tools and binds consent to publisher, package, entry, slot and package digest. A changed payload requires new consent. Navigation and frame settings have separate scopes. Escape, cancellation, a 30-second timeout or a failed save discard the window preview.

To offer a combined preview, declare entries for two or more slots in the same signed UI package. Preferences lists the current and proposed entries for each area. Users may keep any current area, pick one replacement per slot and append widgets or status items. Entries requiring data access start unchecked. After applying the preview, users can undo the change. Removing a package clears its local selection and consent. Disabling it preserves the selection for reactivation.

Top and floating navigation switch to a drawer on narrow screens. Arrow keys move between categories. Space opens the status menu, Home and End move to its first and last items, and Escape closes it. If an individual mount fails, use the recovery prompt to retry or disable that entry. Ctrl+Shift+F12 opens the emergency fallback for the entire appearance.

### Browser theme access

An enabled theme is private by default. Use Preferences → Appearance on the desktop or run `node server/start.mjs --plugins theme-access <package-id> <entry-id> <portal|transfer|both|none>` in a standalone service. Only the matching theme name, entry ID and validated palettes are returned. Installation of a replacement package requires a new decision. Each browser stores separate portal and quick transfer preferences. The quick transfer endpoint requires the link's session cookie and a same-origin POST.

### Session toolbar mounts

A workspace package can bind a contributed feature to a named component in its UI bundle. A featureViews entry declares slot, mount (terminal.toolbar) and component. The host supplies only a buffer view, a selection callback and a notification callback for this toolbar. An explicit matching portalAccess rule for lan-hosts with the terminal grant is required to mount it in guest sessions. Revocation removes the registration. Operators must trust the package publisher before installing workspace code.

### 配置说明与恢复提示

在签名清单的 `configGuide` 中声明目录名 `folder`、用途 `title`、文件名到说明的映射 `files` 和可选的 `restoreNotice`。这些字段只用于展示，不提供读写权限。目录最多 8 个，每个目录最多 24 条文件说明。插件自行处理旧数据文件的识别与冲突。配置面板读取实际安装的版本，启动时更新配置目录的 README.txt。

### 本地签名包与桌面回归

在主程序根目录运行 `node scripts/dev-regression.mjs <模式>`。每次均在隔离目录中生成测试签名和桌面工作台，真实用户配置保持不变。业务样例和断言在插件仓库的 `scripts/desktop/` 中维护。

- `portal` 使用本机回环网页，验证访客权限、安装前后会话入口、文件收发及断连。这个模式不验证其他设备的网络连接。
- `suite <名称>` 加载资源及工作区，运行插件仓库 scripts/desktop 对应的测试模块。模块接收桌面窗口和证据输出目录。
- `logs` 覆盖日志及协作、桌面与窄屏焦点、强制颜色和并发草稿。
- `config-restart` 从无插件的配置恢复，验证自动重启、备份及三种插件来源，目录响应来自本次签名包。
- `design` 检查导航、搜索和主题。保留系统透明度偏好，并模拟普通与减少透明度两种状态。
