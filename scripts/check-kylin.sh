#!/bin/sh
# Read only. Use ldd only on vendor-verified, installed binaries.
set -eu
export LC_ALL=C
runtime=${1:-/opt/devkit}

# This same check runs in the RPM before the payload is available.
# BEGIN RPM GLIBC
check_rpm_glibc() (
  set -eu
  export LC_ALL=C
  unset LD_PRELOAD LD_LIBRARY_PATH LD_AUDIT LD_TRACE_LOADED_OBJECTS
  stop() { echo "DevKit: $*" >&2; exit 1; }
  cpu=$(rpm --eval '%{_arch}') || stop "cannot determine native RPM architecture"
  case "$cpu" in
    x86_64) interp=/lib64/ld-linux-x86-64.so.2 ;;
    aarch64) interp=/lib/ld-linux-aarch64.so.1 ;;
    *) stop "unsupported RPM architecture: $cpu" ;;
  esac
  runtime=$(getconf GNU_LIBC_VERSION) || stop "cannot determine running glibc"
  version=$(printf '%s\n' "$runtime" | awk '
    NR == 1 && /^glibc [0-9]+\.[0-9]+$/ {
      split($2, v, "[.]")
      if (v[1]+0 > 2 || (v[1]+0 == 2 && v[2]+0 >= 28)) valid=$2
    }
    END { if (NR != 1 || !valid) exit 1; print valid }
  ') || stop "expected glibc 2.28 or later, got: $runtime"

  records=$(rpm -q glibc --qf '%{ARCH} %{VERSION}\n') || stop "cannot query glibc RPM records"
  count=$(printf '%s\n' "$records" | awk -v cpu="$cpu" -v ver="$version" '
    $1 == cpu {
      n++
      # Compare as strings: awk treats 2.30 and 2.3 as the same number.
      if (NF == 2 && "v"$2 == "v"ver) matched=1
    }
    END { if (!matched) exit 1; print n }
  ') || stop "no $cpu glibc RPM record matches $runtime. Check rpm -q glibc and getconf GNU_LIBC_VERSION."
  [ "$count" -gt 1 ] || exit 0
  echo "DevKit: WARNING: $count $cpu glibc records, running $runtime. Checking libc and loader against RPM digests." >&2

  # Trace a system executable, never the incoming files or a previous DevKit.
  trace=$(LD_TRACE_LOADED_OBJECTS=1 getconf GNU_LIBC_VERSION) || stop "cannot trace system getconf"
  libc=$(printf '%s\n' "$trace" | awk '
    $1 == "libc.so.6" && $2 == "=>" && $3 ~ /^\// { path=$3; n++ }
    END { if (n != 1) exit 1; print path }
  ') || stop "cannot identify the active libc.so.6"
  loader=$(printf '%s\n' "$trace" | awk '
    $1 ~ /^\/.*\/ld[^/]*\.so(\.[0-9]+)?$/ { path=$1; n++ }
    END { if (n != 1) exit 1; print path }
  ') || stop "cannot identify the active glibc loader"
  [ "$loader" -ef "$interp" ] || stop "system loader $loader differs from $interp"
  libc=$(readlink -e "$libc") || stop "cannot resolve libc.so.6"
  loader=$(readlink -e "$loader") || stop "cannot resolve $interp"
  hashes=$(sha256sum "$libc" "$loader") || stop "cannot hash $libc and $loader"

  # One header must account for BOTH real files. An inactive package can
  # still own the public symlinks or advertise symbols it no longer supplies.
  files=$(rpm -q glibc --qf 'pkg %{ARCH} %{VERSION} %{RELEASE}\n[%{FILEDIGESTS} %{FILENAMES}\n]') ||
    stop "cannot read glibc RPM file digests"
  release=$(printf '%s\n' "$hashes" "$files" | awk -v cpu="$cpu" -v ver="$version" '
    # Normalize usr-merged paths once per input line.
    NR <= 2 {
      if (NF != 2 || length($1) != 64 || $1 !~ /^[0-9a-f]+$/) exit 1
      sub(/^\/usr\/lib/, "/lib", $2)
      digest[NR]=$1; path[NR]=$2; next
    }
    $1 == "pkg" {
      active=($2 == cpu && "v"$3 == "v"ver && NF == 4)
      rel=$4; c=ld=0; next
    }
    active && NF == 2 {
      # RPM can list /lib64 while readlink resolves /usr/lib64 on usr-merged hosts.
      sub(/^\/usr\/lib/, "/lib", $2)
      if ($2 == path[1] && $1 == digest[1]) c=1
      if ($2 == path[2] && $1 == digest[2]) ld=1
      if (c && ld) found=rel
    }
    END { if (found == "") exit 1; print found }
  ') || stop "cannot verify $libc and $loader against one $cpu $runtime RPM. Ask an administrator to audit glibc."
  echo "DevKit: verified glibc-$version-$release.$cpu (libc and loader). Please review the extra RPM records." >&2
)
# END RPM GLIBC

if [ "$runtime" = --rpm-preflight ]; then
  check_rpm_glibc
  echo "DevKit: RPM glibc preflight passed."
  exit 0
fi
arch=$(uname -m)
case "$arch" in x86_64|aarch64) ;; *) echo "Unsupported CPU: $arch" >&2; exit 1 ;; esac
printf 'CPU %s, runtime %s\n' "$arch" "$(getconf GNU_LIBC_VERSION)"
if command -v rpm >/dev/null && rpm -q glibc >/dev/null; then
  echo "RPM database"
  rpm -q glibc
  check_rpm_glibc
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
