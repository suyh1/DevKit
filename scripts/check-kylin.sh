#!/bin/sh
# Read-only check on an ARM64 Debian-family machine after installing the native deb.
set -eu
test "$(dpkg --print-architecture)" = arm64 || { echo 'Linux ARM64 required' >&2; exit 1; }
installed=$(dpkg-query -W -f='${Status} ${Architecture} ${Version}' devkit)
case "$installed" in 'install ok installed arm64 '*) ;; *) echo "Unexpected devkit status: $installed" >&2; exit 1;; esac
if dpkg-query -L devkit | grep -E 'app\.asar|chrome-sandbox|chrome_crashpad_handler' >/dev/null; then
  echo 'Legacy desktop package installed; refusing to launch it.' >&2; exit 1
fi
test -x /usr/bin/devkit
printf 'Installed: %s; %s\n' "$installed" "$(getconf GNU_LIBC_VERSION)"
/usr/bin/devkit --self-check