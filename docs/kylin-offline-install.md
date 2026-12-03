# 麒麟 V10 ARM64：原生桌面离线安装检查

本页适用于**内含 `/usr/bin/devkit` 原生 Rust 程序**的 ARM64 `.deb`，不是旧版基于 Chromium 的包。ARM64 是架构，不是麒麟兼容性认证。Debian/Ubuntu 构建成功不能证明麒麟 V10 的 glibc、图形会话、动态库和字体满足要求。不要强制忽略包依赖、替换系统 glibc 或关闭系统安全措施。

## 在安装前识别包

从同一个可信版本的发行附件取得 `_arm64.deb`、`SHA256SUMS` 和 `release.json`。在校验清单中比对**这一个文件**；若离线机未带其余平台包，不要求核对不存在的文件。下面的 `pkg` 应改为实际文件名：

```sh
pkg=DevKit_版本号-1_arm64.deb
dpkg --print-architecture            # 应为 arm64
getconf GNU_LIBC_VERSION
sha256sum "$pkg"                    # 与 SHA256SUMS 中同名项逐字比对
dpkg-deb -I "$pkg"                  # 查看 Architecture、Version、Depends
dpkg-deb -c "$pkg"                  # 应含 ./usr/bin/devkit、桌面条目和许可文档
```

包内如果含 `app.asar`、`chrome-sandbox` 或整套旧运行时，不要把它当作原生桌面包。当前桌面不含共享服务、浏览器或用于 SSH 的便携 Node。服务器 ZIP 是另一种产物，不能拿来满足桌面包依赖。

## 安装与验收

确认架构、来源、校验值、依赖均匹配后安装。遇到依赖或符号版本错误应停止，由管理员核对兼容的包和系统版本，不要用 `--force-depends` 绕过。

```sh
sudo dpkg -i "$pkg"
dpkg-query -W -f='${Status} ${Architecture} ${Version}\n' devkit
/usr/bin/devkit --self-check
```

也可从同版本仓库带上 `scripts/check-kylin.sh`，运行 `sh ./check-kylin.sh`：脚本检查实际安装的架构、包状态、遗留运行时文件及 `/usr/bin/devkit --self-check`。自检在进程内运行，不代表图形窗口成功。最后以**普通用户**从桌面菜单或运行 `/usr/bin/devkit` 打开窗口，手动检查中文字体、输入、进制转换（十六进制 `FF` → 十进制 `255`）、窄屏滚动与关闭。请记录实际系统、CPU、图形会话及错误输出。

缺库时记录 `cat /etc/os-release`、`uname -m`、`getconf GNU_LIBC_VERSION` 和可信已安装程序的 `ldd /usr/bin/devkit`。没有 `configs/`、共享发布菜单或系统托盘入口不代表安装失败：这些旧桌面功能不在当前原生工作台内。迁移前应单独备份已有业务数据；独立服务的配置见[项目中心](project-center.md)。卸载程序使用 `sudo dpkg -r devkit`。

## 开发者重建

在匹配的 **Linux ARM64** 构建主机上准备 Rust/Cargo、Python 3、Node.js 24、`dpkg-dev` 和系统图形开发库。`npm ci` 后运行 `npm run test:release`、`npm run bundle:linux:arm64`（或 `npm run bundle:kylin`）。`dpkg-shlibdeps` 检查链接依赖，包控制文件另列动态加载的显示库。打包脚本解包成品，核对文件和摘要，再运行自检。目标机是否能离线安装及打开真实窗口，仍按上面的步骤判定。