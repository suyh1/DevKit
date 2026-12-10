export const requireMacNatAnchor = `
pf_main_nat=$(pfctl -s nat 2>/dev/null)
if ! printf '%s\\n' "$pf_main_nat" | grep -Fq 'nat-anchor "com.apple/*"'; then
  pf_main_rules=$(pfctl -s rules 2>/dev/null)
  if [ -n "$pf_main_nat" ] || [ -n "$pf_main_rules" ]; then
    echo '现有 PF 规则未引用 com.apple/* 的 NAT 锚点。请由管理员核对主规则集后重试。' >&2
    exit 1
  fi
  pfctl -nf /etc/pf.conf
  pfctl -f /etc/pf.conf
  pfctl -s nat 2>/dev/null | grep -Fq 'nat-anchor "com.apple/*"' || {
    echo 'PF 主规则集缺少 com.apple/* 的 NAT 锚点。' >&2; exit 1;
  }
fi
`;

// Both exported scripts complete their read-only checks before the first write.
export function gatewayForwarding(addresses, tunnel) {
  const ips = [...new Set(tunnel ? [...addresses, tunnel.address] : addresses)];
  const linux = `#!/bin/sh
set -efu
pending=''
for address in ${ips.join(' ')}; do
  found=$(ip -o -4 address show to "$address/32")
  dev=$(printf '%s\\n' "$found" | awk 'NR==1 {sub(/@.*/, "", $2); dev=$2} END {if(NR==1) print dev}')
  test -n "$dev" || { echo "未找到 A 的接口地址 $address" >&2; exit 1; }
${tunnel ? `  if [ "$address" = '${tunnel.address}' ] && [ "$dev" != devkit-a ]; then echo '请先启用本次导出的 devkit-a 隧道' >&2; exit 1; fi\n` : ''}  state=$(sysctl -n "net/ipv4/conf/$dev/forwarding")
  case "$state" in
    1) ;;
    0) case " $pending " in *" $dev "*) ;; *) pending="$pending $dev";; esac;;
    *) echo "无法读取 $dev 的转发状态" >&2; exit 1;;
  esac
done
${tunnel ? `nat_rule() { iptables -w -t nat "$1" POSTROUTING -s ${tunnel.network} ! -o devkit-a -j MASQUERADE; }
fwd_out() { iptables -w -t filter "$1" FORWARD -i devkit-a -j ACCEPT; }
fwd_in() { iptables -w -t filter "$1" FORWARD -o devkit-a -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT; }
iptables -w -t nat -S POSTROUTING >/dev/null
iptables -w -t filter -S FORWARD >/dev/null
need_nat=0; need_fwd_out=0; need_fwd_in=0
if nat_rule -C 2>/dev/null; then :; else rc=$?; [ "$rc" -eq 1 ] || exit "$rc"; need_nat=1; fi
if fwd_out -C 2>/dev/null; then :; else rc=$?; [ "$rc" -eq 1 ] || exit "$rc"; need_fwd_out=1; fi
if fwd_in -C 2>/dev/null; then :; else rc=$?; [ "$rc" -eq 1 ] || exit "$rc"; need_fwd_in=1; fi
` : ''}changed=''
added_nat=0; added_fwd_out=0; added_fwd_in=0
rollback() {
${tunnel ? `  [ "$added_fwd_in" = 1 ] && fwd_in -D 2>/dev/null || true
  [ "$added_fwd_out" = 1 ] && fwd_out -D 2>/dev/null || true
  [ "$added_nat" = 1 ] && nat_rule -D 2>/dev/null || true
` : ''}  for dev in $changed; do
    sysctl -qw "net/ipv4/conf/$dev/forwarding=0" || echo "请复核 $dev 的转发状态" >&2
  done
}
trap rollback EXIT
trap 'exit 1' HUP INT TERM
for dev in $pending; do
  state=$(sysctl -n "net/ipv4/conf/$dev/forwarding")
  if [ "$state" = 0 ]; then
    changed="$dev $changed"
    sysctl -qw "net/ipv4/conf/$dev/forwarding=1"
  fi
done
${tunnel ? `if [ "$need_nat" = 1 ]; then nat_rule -A; added_nat=1; fi
if [ "$need_fwd_out" = 1 ]; then fwd_out -I; added_fwd_out=1; fi
if [ "$need_fwd_in" = 1 ]; then fwd_in -I; added_fwd_in=1; fi
` : ''}trap - EXIT HUP INT TERM
`;
  const windows = `$ErrorActionPreference = 'Stop'
$pending = @{}
$persistent = @(Get-NetIPInterface -PolicyStore PersistentStore | Where-Object AddressFamily -eq IPv4)
foreach ($address in @(${ips.map(ip => "'" + ip + "'").join(', ')})) {
  $ip = @(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $address -ErrorAction Stop)
  if ($ip.Count -ne 1) { throw "请核对 A 的接口地址 $address" }
${tunnel ? `  if ($address -eq '${tunnel.address}' -and $ip[0].InterfaceAlias -ne 'devkit-a') { throw '请先启用本次导出的 devkit-a 隧道' }\n` : ''}  $idx = [int]$ip[0].InterfaceIndex
  $active = (Get-NetIPInterface -AddressFamily IPv4 -InterfaceIndex $idx -PolicyStore ActiveStore).Forwarding
  $saved = ($persistent | Where-Object InterfaceIndex -eq $idx).Forwarding
  if ($null -eq $saved) { $saved = 'Disabled' }
  if ($active -notin 'Enabled','Disabled' -or $saved -notin 'Enabled','Disabled') { throw "无法读取接口 $idx 的转发状态" }
  if ($active -ne 'Enabled' -or $saved -ne 'Enabled') { $pending[$idx] = @{ active=[string]$active; saved=[string]$saved } }
}
${tunnel ? `$nat = @(Get-NetNat -ErrorAction Stop)
if ($nat.Count -and !($nat | Where-Object InternalIPInterfaceAddressPrefix -eq '${tunnel.network}')) { throw '已有其他 WinNAT，请先规划源 NAT 或回程路由。' }
` : ''}$changed = [Collections.Generic.List[int]]::new()
try {
  foreach ($idx in $pending.Keys) {
    $changed.Add($idx)
    if ($pending[$idx].saved -eq 'Enabled') {
      Set-NetIPInterface -AddressFamily IPv4 -InterfaceIndex $idx -PolicyStore ActiveStore -Forwarding Enabled
    } else { Set-NetIPInterface -AddressFamily IPv4 -InterfaceIndex $idx -Forwarding Enabled }
  }
${tunnel ? `  if (!$nat.Count) { New-NetNat -Name 'DevKit-Gateway' -InternalIPInterfaceAddressPrefix '${tunnel.network}' -ErrorAction Stop | Out-Null }\n` : ''}} catch {
  $failure = $_
  $changed.Reverse()
  foreach ($idx in $changed) {
    $old = $pending[$idx]
    try {
      if ($old.saved -ne 'Enabled') { Set-NetIPInterface -AddressFamily IPv4 -InterfaceIndex $idx -Forwarding $old.saved }
      if ($old.active -ne $old.saved) { Set-NetIPInterface -AddressFamily IPv4 -InterfaceIndex $idx -PolicyStore ActiveStore -Forwarding $old.active }
    } catch { Write-Warning "撤回接口 $idx 失败，请复核转发状态" }
  }
  throw $failure
}
`;
  const macos = `#!/bin/sh
set -efu
umask 077
state=/var/run/devkit-gateway-export
if ! mkdir "$state"; then echo '已有手动部署记录，请先运行 rollback-macos.sh。' >&2; exit 1; fi
rollback() {
  /bin/sh "$rollback_script" || echo '自动撤回失败，请重试 rollback-macos.sh。' >&2
}
rollback_script="$(cd "$(dirname "$0")" && pwd)/rollback-macos.sh"
trap rollback EXIT
trap 'exit 1' HUP INT TERM
for address in ${ips.join(' ')}; do
  ifconfig -a | grep -Fq "inet $address " || { echo "未找到 A 的接口地址 $address" >&2; exit 1; }
done
before=$(sysctl -n net.inet.ip.forwarding)
printf '%s\\n' "$before" > "$state/forwarding"
if [ "$before" = 0 ]; then
  sysctl -qw net.inet.ip.forwarding=1
fi
${tunnel ? `utun=$(cat /var/run/wireguard/devkit-a.name 2>/dev/null || true)
rules="$state/pf.nat"
: > "$rules"
for iface in $(ifconfig -l); do
  case "$iface" in lo*|"$utun") continue;; esac
  if ifconfig "$iface" 2>/dev/null | grep -q 'inet '; then
    printf 'nat on %s inet from %s to any -> (%s)\\n' "$iface" '${tunnel.network}' "$iface" >> "$rules"
  fi
done
[ -s "$rules" ] || { echo '未找到可用于 NAT 的物理网卡' >&2; exit 1; }
${requireMacNatAnchor}
pf_output=$(pfctl -E 2>&1)
token=$(printf '%s\\n' "$pf_output" | awk '/^Token[[:space:]]*:/ { print $NF; exit }')
case "$token" in ''|*[!0-9]*) echo "$pf_output" >&2; exit 1;; esac
printf '%s\\n' "$token" > "$state/pf.token"
pfctl -a 'com.apple/devkit-gateway-export' -f "$rules"
` : ''}trap - EXIT HUP INT TERM
`;
  const rollbackMacos = `#!/bin/sh
set -eu
state=/var/run/devkit-gateway-export
[ -d "$state" ] || exit 0
if [ -f "$state/pf.token" ]; then
  pfctl -a 'com.apple/devkit-gateway-export' -F nat
  pfctl -X "$(cat "$state/pf.token")"
  rm -f "$state/pf.token"
fi
if [ -f "$state/forwarding" ] && [ "$(cat "$state/forwarding")" = 0 ]; then
  sysctl -qw net.inet.ip.forwarding=0
fi
rm -f "$state/forwarding" "$state/pf.nat"
rmdir "$state"
`;
  return { 'A/forward.sh': linux, 'A/forward-macos.sh': macos, 'A/rollback-macos.sh': rollbackMacos, 'A/forward.ps1': windows };
}
