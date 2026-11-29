// Multiple desktops can share one gateway. The last owner restores the original
// active forwarding state. Pre-enabled interfaces are left entirely alone.
export function forwardingLease(platform, op, action, init, state, add, undo) {
  if (op.transient) return init + '\n' + ({ state, owned:state, add, undo })[action];
  if (!/^[a-f0-9-]{36}$/.test(op.owner)) throw Error('转发部署标记无效。');
  if (platform === 'win32') {
    const subkey = "SOFTWARE\\DevKit-Gateway-" + op.ip;
    const key = "HKLM:\\" + subkey;
    const identity = `$key='${key}'; $subkey='${subkey}'; $owner='${op.owner}'\n`;
    const setup = identity + `$before=& { ${state} }
$owners=@()
if (Test-Path -LiteralPath $key) { $owners=@((Get-Item -LiteralPath $key).GetValueNames()) }
`;
    const inspect = `if ($owners -contains $owner) { if ($before -eq 'present') { 'present' } else { 'partial' } }
elseif ($owners.Count) { 'missing' } else { $before }`;
    if (action === 'owned') return identity + "if ((Test-Path -LiteralPath $key) -and ((Get-Item -LiteralPath $key).GetValueNames() -contains $owner)) { 'present' } else { 'missing' }";
    if (action === 'state') return init + '\n' + setup + inspect;
    const change = action === 'add' ? `
if (!$owners.Count -and $before -eq 'present') { return }
if (!(Test-Path -LiteralPath $key)) {
  $rk=[Microsoft.Win32.RegistryKey]::OpenBaseKey('LocalMachine','Default').CreateSubKey($subkey,$true,[Microsoft.Win32.RegistryOptions]::Volatile)
  $rk.Dispose()
}
New-ItemProperty -LiteralPath $key -Name $owner -PropertyType DWord -Value 1 -Force | Out-Null
if ($before -ne 'present') { ${add} }` : `
if ($owners -contains $owner) {
  if ($owners.Count -eq 1) {
    if ($before -eq 'present') { ${undo} }
    Remove-Item -LiteralPath $key
  } else { Remove-ItemProperty -LiteralPath $key -Name $owner }
}`;
    return init + `
$mutex=[Threading.Mutex]::new($false,'Global\\DevKit-Gateway-${op.ip}')
try {
  try { $locked=$mutex.WaitOne(15000) } catch [Threading.AbandonedMutexException] { $locked=$true }
  if (!$locked) { throw '网关接口正在被另一部署修改，请稍后重试' }
  try { ${setup}${change} } finally { $mutex.ReleaseMutex() }
} finally { $mutex.Dispose() }`;
  }
  if (platform === 'darwin') {
    const setup = `lease=/var/run/devkit-fwd-darwin
owner="$lease/${op.owner}"
before=$( ${state} )
`;
    if (action === 'owned') return `if [ -f /var/run/devkit-fwd-darwin/${op.owner} ]; then echo present; else echo missing; fi`;
    if (action === 'state') return init + '\n' + setup + `
if [ -f "$owner" ]; then
  if [ "$before" = present ]; then echo present; else echo partial; fi
elif [ -d "$lease" ]; then echo missing
else echo "$before"; fi`;
    const change = action === 'add' ? `
if [ ! -d "$lease" ] && [ "$before" = present ]; then exit 0; fi
mkdir -p -m 755 "$lease"
touch "$owner"
if [ "$before" != present ]; then ${add}; fi` : `
if [ -f "$owner" ]; then
  set -- "$lease"/*
  if [ "$#" = 1 ] && [ "$before" = present ]; then ${undo}; fi
  rm -- "$owner"
  if [ "$#" = 1 ]; then rmdir "$lease"; fi
fi`;
    return init + `
lock=/var/run/devkit-fwd.lock
tries=0
while ! mkdir "$lock" 2>/dev/null; do
  tries=$((tries + 1))
  [ "$tries" -lt 75 ] || { echo '网关接口正在被另一部署修改，请稍后重试' >&2; exit 1; }
  sleep 0.2
done
trap 'rmdir "$lock" 2>/dev/null || true' EXIT
` + setup + change;
  }
  const setup = `lease=/run/devkit-fwd-${op.ip}
owner="$lease/${op.owner}"
before=$( ${state} )
`;
  if (action === 'owned') return `if [ -f /run/devkit-fwd-${op.ip}/${op.owner} ]; then echo present; else echo missing; fi`;
  if (action === 'state') return init + '\n' + setup + `
if [ -f "$owner" ]; then
  if [ "$before" = present ]; then echo present; else echo partial; fi
elif [ -d "$lease" ]; then echo missing
else echo "$before"; fi`;
  const change = action === 'add' ? `
if [ ! -d "$lease" ] && [ "$before" = present ]; then exit 0; fi
mkdir -p -m 755 "$lease"
touch "$owner"
if [ "$before" != present ]; then ${add}; fi` : `
if [ -f "$owner" ]; then
  set -- "$lease"/*
  if [ "$#" = 1 ] && [ "$before" = present ]; then ${undo}; fi
  rm -- "$owner"
  if [ "$#" = 1 ]; then rmdir "$lease"; fi
fi`;
  return init + '\nexec 9</run\nflock -x -w 15 9\n' + setup + change;
}
