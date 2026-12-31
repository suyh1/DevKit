#!/usr/bin/env bash
# Installer integration in a throwaway native-architecture container only.
set -euo pipefail
package=$(realpath "$1")
test -f "$package"
case "${2:-8}" in
  8) base=rockylinux/rockylinux:8@sha256:e8a49c5403b687db05d4d67333fa45808fbe74f36e683cec7abb1f7d0f2338c6; glibc=2.28 ;;
  9) base=rockylinux/rockylinux:9@sha256:bb5755f96bec05ff26165e779ec843d7167544be9e50770508f307019a6d05c4; glibc=2.34 ;;
  *) echo 'Select Rocky 8 or 9' >&2; exit 2 ;;
esac
image=devkit-rpm-check-$$
trap 'docker image rm "$image" >/dev/null 2>&1 || true' EXIT
# Network access is confined to creating the test OS from Rocky's own repos.
# The image contains no DevKit binaries and downloads no local RPM.
docker build --build-arg BASE="$base" -t "$image" - <<'IMAGE'
ARG BASE
FROM ${BASE}
RUN dnf install -y --setopt=install_weak_deps=False gtk3 alsa-lib nss mesa-libgbm cups-libs libxkbcommon libXrandr libXfixes libXdamage libXcomposite libxkbcommon-x11 libXext libxcb at-spi2-core systemd-libs gawk shadow-utils util-linux && dnf clean all && useradd -m -u 1102 tester
IMAGE
docker run --rm --network none -e EXPECT_GLIBC="$glibc" -i --mount "type=bind,src=$package,dst=/sample.rpm,readonly" "$image" bash -seu <<'TEST'
test "$(getconf GNU_LIBC_VERSION)" = "glibc $EXPECT_GLIBC"
export SUDO_UID=1102
rpm -Uvh --test /sample.rpm
# Exercise the exact pre-install script on the real loader and RPM digests.
# Model a stale extra record in the query output only. Never alter rpmdb.
rpm -qp --qf '%{PREIN}\n' /sample.rpm > /tmp/devkit-pre.sh
(
  other=2.28
  if [ "$EXPECT_GLIBC" = 2.28 ]; then other=2.34; fi
  rpm() {
    if [ "$1" = -q ] && [ "$2" = glibc ] && [ "$3" = --qf ]; then
      case "$4" in
        *FILEDIGESTS*) printf 'pkg %s %s inactive\n' "$(uname -m)" "$other" ;;
        *) printf '%s %s\n' "$(uname -m)" "$other" ;;
      esac
    fi
    command rpm "$@"
  }
  . /tmp/devkit-pre.sh
) 2> /tmp/devkit-pre.log
cat /tmp/devkit-pre.log
grep -Fq "verified glibc-$EXPECT_GLIBC-" /tmp/devkit-pre.log
# A test transaction runs no scriptlets. Verify preflight failures explicitly.
printf original > /usr/bin/devkit
if rpm -Uvh /sample.rpm; then exit 1; fi
test "$(cat /usr/bin/devkit)" = original
rm /usr/bin/devkit
mkdir -p /var/lib/dpkg
printf 'Package: devkit\nStatus: install ok unpacked\n' >/var/lib/dpkg/status
if rpm -Uvh /sample.rpm; then exit 1; fi
rm /var/lib/dpkg/status
before=$(rpm -q glibc)
sources=$(sha256sum /etc/yum.repos.d/*)
rpm -Uvh /sample.rpm
test "$(stat -c '%u:%g:%a' /opt/devkit/chrome-sandbox)" = 0:0:4755
test "$(readlink /usr/bin/devkit)" = /opt/devkit/bin/devkit
test -f /usr/share/applications/devkit.desktop
for data in /opt/devkit/configs /opt/devkit/official-plugins; do
  test "$(stat -c '%a' "$data")" = 700
  # Some RPM versions discard SUDO_UID. Exercise the documented admin fallback.
  if [ "$(stat -c %u "$data")" = 0 ]; then chown tester "$data"; fi
  runuser -u tester -- sh -c 'printf preserved > "$1/.sentinel"' sh "$data"
done
runuser -u tester -- devkit plugin list --json
runuser -u tester -- env ELECTRON_RUN_AS_NODE=1 /opt/devkit/devkit -e "
  const { Monitor, Image } = require('/opt/devkit/resources/app.asar.unpacked/xcap.node');
  for (const method of [Monitor.all, Monitor.prototype.captureImage, Image.prototype.toRaw]) {
    if (typeof method !== 'function') throw new Error('Invalid DevKit screenshot API');
  }
"
rpm -Uvh --replacepkgs /sample.rpm
rpm -V devkit
rpm -e devkit
test ! -e /usr/bin/devkit && test ! -L /usr/bin/devkit
test ! -e /opt/devkit/devkit
rpm -Uvh /sample.rpm
for data in /opt/devkit/configs /opt/devkit/official-plugins; do
  test "$(stat -c '%u:%a' "$data")" = 1102:700
  test "$(cat "$data/.sentinel")" = preserved
done
test "$before" = "$(rpm -q glibc)"
test "$sources" = "$(sha256sum /etc/yum.repos.d/*)"
TEST
