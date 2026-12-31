# Offline installation on Linux

[简体中文](kylin-offline-install.md)

Choose by the **native package database** and `uname -m`. On dpkg-managed Kylin Desktop use `DevKit_VERSION-1_amd64.deb` or `DevKit_VERSION-1_arm64.deb`. On RPM-managed Kylin Advanced Server V10, openEuler, RHEL or Rocky Linux use `DevKit-VERSION-1.x86_64.rpm` or `DevKit-VERSION-1.aarch64.rpm`. A graphical desktop session is required for Electron. The Node.js 24 standalone server has separate requirements.

## Before installation

- Inspect `/etc/os-release`, `getconf GNU_LIBC_VERSION`, `rpm --eval '%{_arch}'`, `rpm -q glibc` and the versions provided by the active loader. Electron 45 in the two 4.1.1 packages imports up to GLIBC_2.25. The native XCap addon imports GLIBC_2.30. Checking the main binary alone misses this dependency. DEBs still ship that npm module. The new RPMs target glibc 2.28 by building the addon separately from the same upstream revision. Neither 2.28 nor 2.34 alone establishes OS compatibility. Validate each OS, architecture, GTK 3, NSS, graphics stack and security policy independently.
- Quit DevKit. Back up and verify `/opt/devkit/configs`, `/opt/devkit/official-plugins`, user profiles, offline libraries and external business data with their ownership. Keep a known-good previous package. After an accidental DEB installation, inspect `dpkg --audit`, `dpkg-query -W devkit`, the package file list and RPM ownership. Stop on conflicting ownership or an unknown command link. Only an administrator who has verified exclusive ownership and safe package scripts should resolve the incomplete transaction with its original package manager. The RPM never runs dpkg.

## Offline glibc preflight on RPM systems

Copy just `scripts/check-kylin.sh` from a trusted source revision that includes the new check. Keep the relative path shown below and run it as a regular user on the offline host. This read-only mode checks glibc alone. It requires no network access, installed DevKit or extracted RPM.

```sh
sh scripts/check-kylin.sh --rpm-preflight
```

- The active glibc must be at least 2.28. An installed glibc RPM record must match both the native architecture and the exact runtime version. Records for other architectures do not count.
- Multiple native records trigger a warning and an additional check of the active libc and dynamic loader. The SHA-256 digests of both files must match the same qualifying glibc RPM record. For example, on aarch64 with both ky10 2.28 and el9 2.34 records and a 2.34 runtime, both digests must match a single aarch64 2.34 record. If the check passes, continue with dependency, path conflict and desktop checks. Ask an administrator to review why the records coexist.
- If verification fails or file ownership cannot be established, stop the installation. Give the administrator the full preflight output, the results of `getconf GNU_LIBC_VERSION`, `rpm -q glibc` and `rpm -V glibc`, and the `rpm -qf` results for the actual libc and loader paths. Never delete glibc records, replace system libraries, bypass dependencies or installation scripts, or disable the Chromium sandbox.

**The published 4.2.4 RPM still rejects multiple native glibc records.** Updating the source or running the standalone check cannot change the old package's `%pre` script. Only builds containing the new check apply this policy during installation. Bring the updated RPM and its matching checksums to the offline host.

## Scope of glibc 2.28 checks

We inspected seven ELF files per architecture with the 4.1.1 Electron 45 runtime and the rebuilt addon. The highest required GLIBC version fell to 2.28 on both architectures. The original addon failed to load on both 2.28 systems. Both the native API and the DevKit adapter captured all 1280 × 720 pixels of the virtual X11 reference frame correctly.

- On x86_64 we opened the DevKit window in a Debian 10 glibc 2.28 user space and verified renderer sandboxing, context isolation, region capture and scrolling capture.
- On aarch64 we verified loading and X11 capture with ARM64 Electron in Node mode under QEMU user-mode emulation. ARM64 desktop rendering and sandboxing remain unverified.

These tests did not install an RPM. Test the complete package lifecycle, Kylin 4.19 kernel, system graphics libraries and SELinux policy on the target machine.

## Local transaction

Replace VERSION with the release number. Obtain the RPM and the matching SHA256SUMS through a trusted channel. Check the exact file appears once, validate the digest and verify the signature if required by your organization. A checksum does not authenticate the publisher.

```sh
pkg=DevKit-VERSION-1.x86_64.rpm
test "$(awk -v p="$pkg" '$2==p{n++}END{print n+0}' SHA256SUMS)" = 1 &&
  awk -v p="$pkg" '$2==p' SHA256SUMS | sha256sum --strict --check -
rpm -K "$pkg"
rpm -qpR "$pkg"
rpm -qp --scripts "$pkg"
rpm -Uvh --test "$pkg"
```

Only after successful checks should an administrator run `sudo rpm -Uvh "$pkg"`. A test transaction does not run scriptlets. Missing dependencies must be resolved separately with approved matching offline media. The RPM neither adds repositories nor upgrades OS libraries. Back up before a same-version reinstall with `--replacepkgs`, removal with `sudo rpm -e devkit` or a controlled rollback to a verified compatible package. User data is outside the package inventory.

Use the desktop menu or `/usr/bin/devkit` as the designated non-root user. If setup cannot identify that account, ask the administrator to assign only the two new private data directories to it. Never recursively change application ownership. Check the root-owned 4755 sandbox helper, `/usr/share/doc/devkit/runtime-report.json`, `sh scripts/check-kylin.sh`, `devkit plugin list --json` and desktop screenshots and plugin loading. Investigate nosuid mounts and SELinux failures before use.

Linux builds use `npm run bundle:linux:rpm:x64` or `npm run bundle:linux:rpm:arm64`. The legacy `bundle:kylin` still builds the ARM64 DEB. `bundle:kylin:server:arm64` builds the aarch64 RPM. Use `npm run test:rpm` and `python3 scripts/verify-rpm.py <package>`. The build, extracted payload check and release verification all reject GLIBC requirements above 2.28, including native modules. Verify runtime-loaded drivers separately.

On each native Linux build host install a C compiler, pkg-config, development libraries for D-Bus, XCB and XCB RandR, and the pinned toolchain below. This example builds the addon alone. The installation host needs none of these build tools.

```sh
work=$(mktemp -d)
rustup toolchain install 1.94.0 --profile minimal
python3 -m pip install --no-deps --require-hashes --target "$work/tools" -r build/linux/xcap/zig-requirements.txt
export PATH="$work/tools/ziglang:$PATH"
case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) exit 1 ;; esac
python3 scripts/build-rpm-xcap.py "$arch" "$work/xcap.node"
```

The RPM builder verifies the SHA-256 of node-screenshots 0.2.8 at `c74c32b1944731eba5d492682e06d4b241ad5cd9` and reads only the six Rust sources. Upstream has no Cargo.lock. The reviewed manifest and dependency checksums in `build/linux/xcap/` pin xcap 0.4.1 and narrow image codecs to PNG, JPEG and BMP. Rust 1.94.0 compiles with the lockfile and Zig 0.13.0 targets glibc 2.28 at final link. The ASAR payload must match the fresh build digest. The other desktop formats retain the npm pins. The RPM includes no alternate libc or loader.

The first build downloads verified sources and dependencies. For a separate offline check with cached dependencies use `--archive /path/to/upstream.tar.gz --offline`. Before release test the actual OS, sandbox, N-API loading, area and scrolling captures, multiple displays, X11/XWayland, denied permissions and plugins on both architectures.
