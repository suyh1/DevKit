# Linux 离线安装与兼容性

[English](kylin-offline-install.en.md)

先检查发行版的原生包数据库、架构和图形会话。系统装有某个命令并不足以判断使用哪个包。请将示例中的 `VERSION` 换成下载版本。

| 操作系统 | 原生包 | 兼容性边界 |
|---|---|---|
| 麒麟桌面及其他 dpkg 系统 | `DevKit_VERSION-1_amd64.deb` 或 `DevKit_VERSION-1_arm64.deb` | 桌面 ARM64 的原构建别名 `bundle:kylin` 保持不变 |
| 麒麟高级服务器 V10、openEuler、RHEL、Rocky 及其他由 RPM 管理的发行版 | `DevKit-VERSION-1.x86_64.rpm` 或 `DevKit-VERSION-1.aarch64.rpm` | RPM 按 glibc 2.28 构建，逐版本、补丁、架构和图形环境验收 |
| 无桌面的服务器 | 不直接运行 Electron | 可按需单独部署 Node.js 24 独立服务。其依赖独立核验 |

## 先识别系统

```sh
cat /etc/os-release
uname -m
getconf GNU_LIBC_VERSION
rpm --eval '%{_arch}'
rpm -q glibc
rpm -q --whatprovides 'libc.so.6(GLIBC_2.28)(64bit)'
```

上述 rpm 命令仅用于 RPM 系统。Electron 45 的 4.1.1 双架构主程序引用到 GLIBC_2.25，`resources/app.asar.unpacked/xcap.node` 的 `gettid` 需要 GLIBC_2.30。主程序 `ldd` 没有缺库不能证明可启动。新 RPM 单独从同版本源码构建截图模块，目标为原生 glibc 2.28。原 DEB 保留 npm 预编译模块及其 2.30 要求。麒麟 V10、RHEL 8/9、Rocky 8/9 和 openEuler 的各补丁版本仍要验证 GTK 3、NSS、NSPR、ATK、GBM/驱动、声音、打印、中文字体、图形会话及 SELinux。未做实机认证。

## 离线预检 RPM 主机的 glibc

从包含新检查的可信源码中单独复制 `scripts/check-kylin.sh` 到离线主机。保留示例中的相对路径，以普通用户运行。此模式只读核验 glibc，无需联网、安装 DevKit 或解包 RPM。

```sh
sh scripts/check-kylin.sh --rpm-preflight
```

- 运行中的 glibc 必须至少为 2.28，RPM 数据库中须有与本机架构及运行版本完全匹配的 glibc 记录。其他架构的记录不参与判断。
- 若本机架构有多条记录，预检会发出警告并核对实际使用的 libc 和动态加载器。两个文件的 SHA-256 必须同时匹配同一条符合条件的 glibc RPM 记录。例如，aarch64 上同时登记 ky10 的 2.28 和 el9 的 2.34，实际运行 2.34 时，两份摘要都须匹配同一条 aarch64 的 2.34 记录。通过后仍需核查其余依赖、目录冲突和图形环境，建议管理员复核混装原因。
- 核验失败或无法确认文件来源时，停止安装。保留预检完整输出、`getconf GNU_LIBC_VERSION`、`rpm -q glibc`、`rpm -V glibc` 和实际 libc、加载器路径的 `rpm -qf` 结果，交管理员核查。请勿删除 glibc 记录、覆盖系统库、伪造依赖、跳过安装脚本或关闭 Chromium 沙箱。

**已发布的 4.2.4 RPM 仍会拒绝同架构多条 glibc 记录。** 更新源码或单独运行预检不会改变旧包内的 `%pre`。只有包含新检查的构建才会在安装时执行上述策略。离线机器请一并准备对应的新 RPM 和校验文件。

## glibc 2.28 隔离验证范围

用 4.1.1 的 Electron 45 运行文件和重新编译的截图模块逐个检查 ELF。两个架构各 7 个 ELF 的最高 GLIBC 要求均降至 2.28。原模块在两个 2.28 环境中均无法加载。新模块通过 X11 虚拟屏的原生截图和 DevKit 接口比对，每帧 1280 × 720 像素全部匹配。

- x86_64 在 Debian 10 的 glibc 2.28 用户空间打开 DevKit 主窗口，验证了渲染器沙箱、上下文隔离、选区截图和滚动截图。
- aarch64 通过 QEMU 用户态运行 ARM64 Electron 的 Node 模式，验证加载和 X11 截图。尚未验证 ARM64 桌面渲染器和沙箱。

这些检查没有安装 RPM。麒麟原生 4.19 内核、系统图形库、SELinux 和完整安装生命周期须在目标机另行验收。

## 误装 DEB 与冲突

1. 完全退出 DevKit，核对 `dpkg --audit`、`dpkg-query -W devkit`、`dpkg-query -L devkit`、`rpm -q devkit`、`rpm -qf /usr/bin/devkit` 与 `readlink /usr/bin/devkit`。发现双重归属、同名外部文件、符号链接、未知来源或损坏数据库时停止。
2. 在其他目录保留可恢复快照，覆盖 `/opt/devkit/configs`、`/opt/devkit/official-plugins`、用户的 Electron 数据目录、离线库、业务目录和包管理记录。记录权限和属主，验证备份可读。不要把旧程序目录整体覆盖到新版本。
3. 仅在管理员核实 DEB 独占、备份完整且维护脚本安全时，由管理员使用原 dpkg 的正常移除流程处理未完成安装及残留配置状态。不要手工删除目录、强制覆盖、自动修复依赖或在两个包管理器间交替卸载。RPM 不执行 dpkg，发现未清理的记录、中断状态或非受管入口会拒绝安装。`rpm --test` 不会运行安装脚本。

## 离线安装、升级与回退

从可信发行页取得同版本的包和 `SHA256SUMS`。在离线设备验证精确文件名唯一、校验和以及组织要求的来源签名。摘要只证明完整性。没有受信任签名时不可宣称已验签。以下为 aarch64 示例。

```sh
pkg=DevKit-VERSION-1.aarch64.rpm
test "$(awk -v p="$pkg" '$2==p{n++}END{print n+0}' SHA256SUMS)" = 1 &&
  awk -v p="$pkg" '$2==p' SHA256SUMS | sha256sum --strict --check -
rpm -K "$pkg"
rpm -qpR "$pkg"
rpm -qp --scripts "$pkg"
rpm -Uvh --test "$pkg"
```

所有检查通过、无未完成事务且依赖已满足，才由管理员执行 `sudo rpm -Uvh "$pkg"`。同版修复先备份并检查 `--replacepkgs` 事务。卸载用 `sudo rpm -e devkit`。回退前检查备份、数据格式和原版摘要，使用已验证的上一版做受控恢复。安装脚本不访问网络、不配置源、不升级基础库。缺依赖时停止，由管理员核对同发行版、同补丁级别的离线介质。dpkg 系统按原流程检查并安装对应 DEB。禁止使用忽略依赖或强制覆盖选项。

程序在 `/opt/devkit`，命令为 `/usr/bin/devkit`，桌面菜单选择 DevKit。只对新建的两个数据目录设置 0700。安装用户无法识别时会提示管理员为指定的单个桌面用户设置这两个目录的所有权。不要递归修改应用目录。升级和卸载不清理用户数据库、插件和站点。以普通用户执行 `devkit plugin list --json`，在桌面检查启动、截图、输入法、插件、托盘和权限。核对 `/usr/share/doc/devkit/runtime-report.json` 和可信仓库的 `sh scripts/check-kylin.sh`。只有 `chrome-sandbox` 设为 root:root 4755，遇到 nosuid 或 SELinux 拒绝应停止并请管理员排查。

## 构建与发布检查

Linux 构建机需要 Node.js 24、Python 3.10+、rpm、rpmbuild、rpm2cpio、cpio、binutils。使用 `npm run bundle:linux:rpm:x64` 或 `npm run bundle:linux:rpm:arm64`，后者也可用 `npm run bundle:kylin:server:arm64`。执行 `npm run test:rpm` 和 `python3 scripts/verify-rpm.py <包>`。构建和复验均逐个读取全部 ELF 的版本需求并检查 RPM 自动依赖。任何 GLIBC 要求超过 2.28 都会中止。另需复查运行时动态加载的驱动和桌面服务。

RPM 新增的工具仅用于构建机。按 CPU 使用对应的 Linux 原生运行器，安装 C 编译器、pkg-config、D-Bus、XCB 和 XCB RandR 开发库。可在构建机使用以下命令准备工具并单独复核原生模块，不生成安装包。使用本地的 `rustup` 和 Python 的 `pip`，临时目录须允许可执行文件。

```sh
work=$(mktemp -d)
rustup toolchain install 1.94.0 --profile minimal
python3 -m pip install --no-deps --require-hashes --target "$work/tools" -r build/linux/xcap/zig-requirements.txt
export PATH="$work/tools/ziglang:$PATH"
case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) exit 1 ;; esac
python3 scripts/build-rpm-xcap.py "$arch" "$work/xcap.node"
```

`node-screenshots` 0.2.8 的上游提交为 `c74c32b1944731eba5d492682e06d4b241ad5cd9`。构建器先核对上游源码包的 SHA-256，只读取六个 Rust 源文件。上游未提供 Cargo.lock，仓库在 `build/linux/xcap/` 维护独立的构建清单和带校验值的锁文件。固定 xcap 0.4.1，仅启用上游接口需要的 PNG、JPEG 与 BMP 编码。Rust 1.94.0 按锁文件编译，Zig 0.13.0 在最终链接阶段选用 glibc 2.28 ABI。完成后对照本次编译摘要核对 ASAR 外的原生模块。DEB、Windows、macOS 沿用原 npm 锁文件与逐架构摘要。发行包不携带 Rust、Zig、替代的 libc 或加载器。

首次构建须下载经校验的源文件和构建依赖。已有工具和完整 Cargo 缓存时，独立检查可追加 `--archive /path/to/upstream.tar.gz --offline`。在目标机器上安装 RPM 无须联网或安装编译工具。正式发行前逐架构验证 N-API、普通与区域截图、长截图、多显示器、X11/XWayland、拒绝授权、沙箱和插件，再核对六个桌面包、独立 ZIP 和五份证明材料。仅有 ELF 检查无法证明具体系统通过验收。
