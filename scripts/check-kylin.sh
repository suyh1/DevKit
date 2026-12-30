#!/bin/sh
# Read only. Use ldd only on vendor-verified, installed binaries.
set -eu
export LC_ALL=C
runtime=${1:-/opt/devkit}
arch=$(uname -m)
case "$arch" in x86_64|aarch64) ;; *) echo "Unsupported CPU: $arch" >&2; exit 1 ;; esac
printf 'CPU %s, runtime %s\n' "$arch" "$(getconf GNU_LIBC_VERSION)"
if command -v rpm >/dev/null && rpm -q glibc >/dev/null; then
  echo "RPM database"
  rpm -q glibc
  records=$(rpm -q glibc --qf '%{ARCH} %{VERSION}\n')
  version=$(printf '%s\n' "$records" | awk -v cpu="$arch" '$1==cpu { print $2 }')
  if [ -z "$version" ] || [ "$(getconf GNU_LIBC_VERSION)" != "glibc $version" ]; then
    echo "Ambiguous or mismatched glibc ownership. Ask your administrator to audit rpmdb and the active loader."
    exit 1
  fi
  if [ -e /var/lib/dpkg/status ] && ! awk '
    /^Package: / { devkit=($2=="devkit") }
    devkit && /^Status: / && $4=="not-installed" { devkit=0 }
    devkit && (/^Status: / || /^$/) { conflict=1 }
    END { if (devkit || conflict) exit 1 }
  ' /var/lib/dpkg/status; then
    echo 'Debian devkit record on an RPM host. Back up and resolve the conflicting installation first.'
    exit 1
  fi
elif command -v dpkg-query >/dev/null; then
  dpkg-query -W libc6
else
  echo 'Cannot establish the native package manager.' >&2
  exit 1
fi
test -x "$runtime/devkit" || { echo "Missing executable under $runtime"; exit 1; }
for binary in "$runtime/devkit" "$runtime/chrome-sandbox" "$runtime/chrome_crashpad_handler" "$runtime"/*.so "$runtime"/*.so.* "$runtime/resources/app.asar.unpacked/xcap.node"; do
  test -f "$binary" || { echo "Missing $binary"; exit 1; }
  printf 'Checking %s\n' "$binary"
  result=$(ldd "$binary" 2>&1) || { printf '%s\n' "$result"; exit 1; }
  if printf '%s\n' "$result" | grep -E 'not found|cannot open shared'; then exit 1; fi
done
test "$(stat -c '%u:%g:%a' "$runtime/chrome-sandbox")" = '0:0:4755' || { echo 'Reinstall the original package to restore sandbox ownership and permissions.'; exit 1; }
if command -v findmnt >/dev/null && findmnt -n -o OPTIONS -T "$runtime" | grep -Eq '(^|,)(nosuid|noexec)(,|$)'; then
  echo 'Mount options restrict the sandbox or application. Contact the administrator.'
  exit 1
fi
if [ -z "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then echo 'No graphical session available for a desktop test.'; fi
echo 'Basic library checks passed. Test launch, sandbox, screenshots and plugins as the designated desktop user.'
