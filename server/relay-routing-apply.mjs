import { execFile } from 'node:child_process';
import { windowsElevation } from './relay-gateway-elevation.mjs';
import { Readable } from 'node:stream';
import { sshExec } from './ssh-exec.mjs';
import { normalizeRouting } from './relay-routing.mjs';
import { pingDirection } from './relay-routing-verify.mjs';
import { buildRoutingBatch } from './relay-routing-batch.mjs';

const roles = ['A', 'B', 'C'];
function localCommand(file, args, { input, timeout, maxBuffer = 65536 }) {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { windowsHide: true, timeout, maxBuffer }, (err, stdout, stderr) => {
      if (err?.killed) reject(new Error('系统路由命令超时（' + timeout / 1000 + ' 秒）。'));
      else if (err) {
        const cancelled = /__DEVKIT_ELEVATION_CANCELLED__|\(-128\)/.test(stderr) ||
          (process.platform === 'linux' && err.code === 126 && /polkit|pkexec|authentication|not authorized/i.test(stderr));
        reject(cancelled ? Object.assign(new Error('已取消管理员授权。'), { code: 'DEVKIT_ELEVATION_CANCELLED' })
          : new Error(stderr.trim() || err.message));
      }
      else resolve(stdout.trim());
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
export async function routingManagementSession(lan, id, { elevated = true, interactive = false, maxOutput } = {}) {
  const remote = id ? await lan.routingSession(id) : null;
  const platform = remote?.platform || process.platform;
  // Windows can spend the first query starting the NetTCPIP CIM provider.
  const defaultTimeout = platform === 'win32' ? 45000 : 15000;
  if (!['linux', 'win32', 'darwin'].includes(platform)) { remote?.client.destroy(); throw new Error('自动配置支持 Windows、Linux 和 macOS。'); }
  return {
    platform, batchLocal: interactive && !remote, close: () => remote?.client.destroy(),
    run(script, { timeout = defaultTimeout, privileged = elevated } = {}) {
      if (platform === 'win32') {
        // Put the body on stdin to keep private configs out of process listings and avoid cmd.exe's length limit.
        const input = Buffer.from(script, 'utf8').toString('base64');
        const invoke = interactive && privileged && !remote ? windowsElevation : '& ([ScriptBlock]::Create($body))';
        const command = "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $ProgressPreference='SilentlyContinue'; $ErrorActionPreference='Stop'; try { $body=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())); " + invoke + " } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }";
        const args = ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(command,'utf16le').toString('base64')];
        return remote ? sshExec(remote.client, 'powershell.exe ' + args.join(' '), { input:Readable.from([input]), timeout, maxOutput }) : localCommand('powershell.exe', args, { input, timeout:interactive && privileged ? 0 : timeout, maxBuffer:maxOutput });
      }
      const pathPrelude = platform === 'darwin' ? 'export PATH=/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/local/sbin:/usr/sbin:/sbin:$PATH\n' : '';
      const input = 'set -eu\nexport LC_ALL=C\n' + pathPrelude + script + '\n';
      const darwinElevate = `if sudo -n true 2>/dev/null; then exec sudo -n /bin/sh -s; else tmp=$(mktemp "\${TMPDIR:-/tmp}/devkit-elevate.XXXXXX"); chmod 600 "$tmp"; trap 'rm -f "$tmp"' EXIT; cat > "$tmp"; osascript -e 'on run argv' -e 'do shell script "/bin/sh " & quoted form of (item 1 of argv) with administrator privileges' -e 'end run' "$tmp"; fi`;
      const linuxElevate = 'if sudo -n true 2>/dev/null; then exec sudo -n /bin/sh -s; else exec pkexec /bin/sh -s; fi';
      const sudoRemote = "if ! sudo -n /bin/sh -c 'exit 0' 2>/dev/null; then echo '远程 SSH 账号无法非交互执行管理员操作。请使用管理员档案或改用导出的手动部署脚本。' >&2; exit 1; fi; exec sudo -n /bin/sh -s";
      const elevate = interactive && !remote ? (platform === 'darwin' ? darwinElevate : linuxElevate) : sudoRemote;
      const command = privileged ? 'if [ "$(id -u)" = 0 ]; then exec /bin/sh -s; else ' + elevate + '; fi' : 'exec /bin/sh -s';
      return remote ? sshExec(remote.client, command, { input: Readable.from([input]), timeout, maxOutput }) : localCommand('sh', ['-c', command], { input, timeout: interactive && privileged ? 0 : timeout, maxBuffer:maxOutput });
    },
  };
}
function linuxDevice(ip) {
  return `dev=$(ip -o -4 addr show to ${ip}/32 | awk 'NR==1 {sub(/@.*/, "", $2); print $2}'); [ -n "$dev" ] || { echo '设备没有方案中的地址 ${ip}' >&2; exit 1; }`;
}
function checkedFile(label, prefix, path, contents) {
  const init = prefix + '\nfile=' + path + '\nexpected=' + contents;
  return { label, init,
    state: 'if [ ! -e "$file" ]; then echo missing; elif [ -f "$file" ] && [ ! -L "$file" ] && [ "$(cat "$file")" = "$expected" ]; then echo present; else echo "已有冲突配置 $file" >&2; exit 1; fi',
    add: 'mkdir -p "$(dirname "$file")"; (set -C; printf "%s\\n" "$expected" > "$file")',
    undo: '[ ! -f "$file" ] || { [ "$(cat "$file")" = "$expected" ] && rm -- "$file"; }',
  };
}
function linuxOperations(plan, role) {
  if (role === 'A') return [...new Set([plan.ab,plan.ac])].flatMap(ip => {
    const init = linuxDevice(ip);
    return [
      checkedFile(ip + ' 转发持久配置', init, '"/etc/sysctl.d/95-devkit-route-' + ip + '.conf"', '"net/ipv4/conf/$dev/forwarding=1"'),
      { label: ip + ' IPv4 转发', init, state: 'case "$(cat /proc/sys/net/ipv4/conf/"$dev"/forwarding)" in 1) echo present;; 0) echo missing;; *) exit 1;; esac',
        add: 'sysctl -qw "net/ipv4/conf/$dev/forwarding=1"', undo: 'sysctl -qw "net/ipv4/conf/$dev/forwarding=0"' },
    ];
  });
  const local = role === 'B' ? plan.b : plan.c, peer = role === 'B' ? plan.c : plan.b, gateway = role === 'B' ? plan.ab : plan.ac;
  const init = linuxDevice(local) + `
hop=$(ip -4 route get ${gateway} from ${local} | head -1)
case " $hop " in *" via "*) echo 'A 必须是本链路可达的下一跳' >&2; exit 1;; esac
case " $hop " in *" dev $dev "*) ;; *) echo '下一跳与本机接口不匹配' >&2; exit 1;; esac`;
  const route = `${peer}/32 via ${gateway} dev "$dev" src ${local}`;
  const nmRoute = `"${peer}/32 ${gateway}"`;
  const networkConfig = `
uuid=
if command -v nmcli >/dev/null; then
  uuid=$(nmcli -t -f UUID,DEVICE connection show --active 2>/dev/null | awk -F: -v dev="$dev" '$2 == dev { print $1; exit }')
fi
if ! printf '%s' "$uuid" | grep -Eq '^[a-fA-F0-9-]{36}$'; then
  uuid=
  network=$(networkctl status --no-pager "$dev" 2>/dev/null | sed -n 's/^.*Network File: //p' | head -1)
  case "$network" in /*.network) ;; *) echo '此接口需要 NetworkManager 或 systemd-networkd 管理才能自动持久化路由' >&2; exit 1;; esac
  file="/etc/systemd/network/$(basename "$network").d/95-devkit-${peer}.conf"
  expected='[Route]
Destination=${peer}/32
Gateway=${gateway}
PreferredSource=${local}'
fi`;
  const cfg = checkedFile('保存主机路由', '', '"$file"', '"$expected"');
  return [
    { label:'保存主机路由', init: init + networkConfig,
      state: `if [ -n "$uuid" ]; then
  saved=$(nmcli -g ipv4.routes connection show uuid "$uuid")
  entries=$(printf '%s\\n' "$saved" | sed -E 's/\\\\,/,/g; s/\\{[[:space:]]*ip[[:space:]]*=[[:space:]]*([^,}]+),[[:space:]]*nh[[:space:]]*=[[:space:]]*([^,}]+)[^}]*\\}/\\1 \\2/g' | tr ',;|' '\\n' | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//' | grep -v '^$' || true)
  matches=$(printf '%s\\n' "$entries" | awk -v p='${peer}/32' '$1 == p { print $1 " " $2 }')
  if [ "$matches" = '${peer}/32 ${gateway}' ]; then echo present
  elif [ -n "$matches" ]; then echo '已有持久路由，请核对下一跳' >&2; exit 1
  else echo missing; fi
else ${cfg.state}; fi`,
      add: `if [ -n "$uuid" ]; then nmcli connection modify uuid "$uuid" +ipv4.routes ${nmRoute}; else ${cfg.add}; fi`,
      undo: `if [ -n "$uuid" ]; then nmcli connection modify uuid "$uuid" -ipv4.routes ${nmRoute}; else ${cfg.undo}; fi` },
    { label:'启用主机路由', init,
      state: `line=$(ip -4 route show exact ${peer}/32); if [ -z "$line" ]; then echo missing; else case " $line " in *" via ${gateway} dev $dev "*) echo present;; *) echo '现有主机路由与方案冲突' >&2; exit 1;; esac; fi`,
      add: 'ip -4 route add ' + route, undo: 'ip -4 route del ' + route },
  ];
}
function darwinOperations(plan, role) {
  if (role === 'A') {
    const ips = [...new Set([plan.ab, plan.ac])];
    const checkIps = ips.map(ip => `ifconfig -a | grep -Fq "inet ${ip} " || { echo '设备没有方案中的地址 ${ip}' >&2; exit 1; }`).join('\n');
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>com.devkit.route-forward</string>
<key>ProgramArguments</key><array><string>/usr/sbin/sysctl</string><string>-w</string><string>net.inet.ip.forwarding=1</string></array>
<key>RunAtLoad</key><true/>
</dict></plist>`;
    return [
      checkedFile('IPv4 转发持久配置', checkIps, '"/Library/LaunchDaemons/com.devkit.route-forward.plist"', "'" + plist + "'"),
      { label: 'IPv4 转发', init: checkIps,
        state: 'case "$(sysctl -n net.inet.ip.forwarding)" in 1) echo present;; 0) echo missing;; *) exit 1;; esac',
        add: 'sysctl -qw net.inet.ip.forwarding=1', undo: 'sysctl -qw net.inet.ip.forwarding=0' },
    ];
  }
  const local = role === 'B' ? plan.b : plan.c, peer = role === 'B' ? plan.c : plan.b, gateway = role === 'B' ? plan.ab : plan.ac;
  const init = `ifconfig -a | grep -Fq "inet ${local} " || { echo '设备没有方案中的地址 ${local}' >&2; exit 1; }
hop=$(route -n get ${gateway} 2>/dev/null)
if printf '%s\\n' "$hop" | grep -q 'gateway:'; then echo 'A 必须是本链路可达的下一跳' >&2; exit 1; fi`;
  const label = `com.devkit.route-${peer}`;
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>/sbin/route</string><string>-n</string><string>add</string><string>-host</string><string>${peer}</string><string>${gateway}</string></array>
<key>RunAtLoad</key><true/>
</dict></plist>`;
  return [
    checkedFile('保存主机路由', init, `"/Library/LaunchDaemons/${label}.plist"`, "'" + plist + "'"),
    { label: '启用主机路由', init,
      state: `exact=$(route -n get -host ${peer} 2>/dev/null || true)
dest=$(printf '%s\\n' "$exact" | awk '/destination:/ { print $2; exit }')
gw=$(printf '%s\\n' "$exact" | awk '/gateway:/ { print $2; exit }')
if [ "$dest" = '${peer}' ]; then
  if [ "$gw" = '${gateway}' ]; then echo present
  else echo '现有主机路由与方案冲突' >&2; exit 1; fi
else echo missing; fi`,
      add: `route -n add -host ${peer} ${gateway} >/dev/null`,
      undo: `route -n delete -host ${peer} ${gateway} >/dev/null` },
  ];
}
function windowsOperations(plan, role) {
  const admin = `if (!([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw '需要管理员权限' }`;
  function index(ip) { return `$idx=(Get-NetIPAddress -AddressFamily IPv4 -IPAddress '${ip}' -ErrorAction Stop).InterfaceIndex`; }
  if (role === 'A') return [...new Set([plan.ab, plan.ac])].map(ip => {
    const args = '-InterfaceIndex $idx -AddressFamily IPv4';
    return { label: ip + ' IPv4 转发', init:index(ip),
      state: `$a=(Get-NetIPInterface ${args} -PolicyStore ActiveStore).Forwarding; $p=(Get-NetIPInterface -PolicyStore PersistentStore | Where-Object { $_.InterfaceIndex -eq $idx -and $_.AddressFamily -eq 'IPv4' }).Forwarding; if ($null -eq $p) { $p='Disabled' }; if ($a -ne $p) { throw '活动和持久转发状态不同，请核对接口配置' }; if ($a -eq 'Enabled') { 'present' } else { 'missing' }`,
      add: admin + '\nSet-NetIPInterface ' + args + ' -Forwarding Enabled', undo: admin + '\nSet-NetIPInterface ' + args + ' -Forwarding Disabled' };
  });
  const local = role === 'B' ? plan.b : plan.c, peer = role === 'B' ? plan.c : plan.b, via = role === 'B' ? plan.ab : plan.ac;
  const args = `-DestinationPrefix '${peer}/32' -InterfaceIndex $idx -NextHop '${via}'`;
  const init = index(local) + `\n$hop=Find-NetRoute -LocalIPAddress '${local}' -RemoteIPAddress '${via}' | Where-Object { $_.PSObject.Properties['NextHop'] }; if ($hop.NextHop -ne '0.0.0.0' -or $hop.InterfaceIndex -ne $idx) { throw 'A 必须是本链路可达的下一跳' }`;
  return [{ label:'持久主机路由', init,
    state: `$states = foreach ($store in 'ActiveStore','PersistentStore') { $r=@(Get-NetRoute -PolicyStore $store | Where-Object DestinationPrefix -eq '${peer}/32'); if (!$r.Count) { 'missing' } elseif ($r.Count -eq 1 -and $r[0].NextHop -eq '${via}' -and $r[0].InterfaceIndex -eq $idx) { 'present' } else { throw '现有主机路由与方案冲突' } }; if ($states[0] -ne $states[1]) { throw '活动和持久路由不一致' }; $states[0]`,
    add: admin + '\nNew-NetRoute ' + args + ' | Out-Null', undo: admin + '\nRemove-NetRoute ' + args + ' -Confirm:$false' }];
}

export function routingUndoSteps(plan) {
  const platforms = [['undoLinux', linuxOperations], ['undoWindows', windowsOperations], ['undoMacos', darwinOperations]];
  return Object.fromEntries(roles.map(role => [role, Object.fromEntries(platforms.map(([key, make]) => [
    key, make(plan, role).reverse().map(op => '# ' + op.label + '\n' + op.init + '\n' + op.undo).join('\n\n'),
  ]))]));
}

function batchRouting(host, operations, action) {
  return host.run(buildRoutingBatch(host.platform, operations, action, (_platform, op, phase) => op.script(phase === 'owned' ? 'state' : phase)), { privileged: true });
}

// The caller selects every management identity. All three preflights complete before the first write.
export async function applyRouting(input, profiles, lan, connect = routingManagementSession, { receipt, saveReceipt } = {}) {
  const plan = normalizeRouting(input), sessions = [], operations = [], added = [];
  const rollback = !!receipt?.length;
  const owned = [...(receipt || [])];
  const localBatches = new Set();
  let current = '', writing = false;
  try {
    for (const role of roles) {
      if (rollback && !owned.some(entry => entry.label.startsWith(role + ' · '))) continue;
      current = role;
      const id = role === plan.role ? undefined : profiles?.[role];
      if (role !== plan.role && !/^[a-f0-9-]{36}$/.test(id || '')) throw new Error('请选择该设备已确认指纹的 SSH 档案。');
      const host = await connect(lan, id, { interactive: !id });
      sessions.push(host);
      const ops = host.platform === 'win32' ? windowsOperations : host.platform === 'darwin' ? darwinOperations : linuxOperations;
      for (const op of ops(plan, role)) {
        const script = key => op.init + '\n' + op[key];
        const run = key => host.run(script(key), { privileged: key !== 'state' });
        current = role + ' · ' + op.label;
        if (!rollback) {
          const state = await run('state');
          if (!['missing','present'].includes(state)) throw new Error('无法确认当前配置。');
        }
        operations.push({ role, label: current, platform: host.platform, host, script, run });
      }
    }
    if (rollback) {
      const failures = [];
      for (const entry of [...owned].reverse()) {
        const op = operations.find(candidate => candidate.label === entry.label && candidate.platform === entry.platform);
        try {
          if (!op) throw new Error('设备系统或操作已变化。');
          if (op.host.batchLocal) {
            if (localBatches.has(op.role)) continue;
            localBatches.add(op.role);
            const group = [...owned].reverse().map(item => operations.find(candidate =>
              candidate.label === item.label && candidate.platform === item.platform)).filter(candidate => candidate?.role === op.role);
            await batchRouting(op.host, group, 'undo');
            for (const candidate of group) owned.splice(owned.findIndex(item => item.label === candidate.label), 1);
            await saveReceipt(owned);
            continue;
          }
          if (await op.run('state') === 'present') await op.run('undo');
          if (await op.run('state') !== 'missing') throw new Error('仍检测到本次配置。');
          owned.splice(owned.indexOf(entry), 1);
          await saveReceipt(owned);
        } catch (error) { failures.push(entry.label + '：' + error.message); }
      }
      if (failures.length) throw new Error('部分路由未撤回，可重试。' + failures.join('；'));
      return '已撤回 DevKit 本次添加的持久设置和路由。';
    }
    for (const op of operations) {
      current = op.label;
      if (op.host.batchLocal) {
        if (localBatches.has(op.role)) continue;
        localBatches.add(op.role);
        const group = [];
        for (const candidate of operations.filter(item => item.role === op.role)) {
          const state = await candidate.run('state');
          if (state === 'missing') group.push(candidate);
          else if (state !== 'present') throw new Error('配置状态发生变化。');
        }
        if (!group.length) continue;
        const entries = group.map(item => ({ label: item.label, platform: item.platform }));
        owned.push(...entries);
        await saveReceipt?.(owned);
        writing = true;
        try {
          const output = await batchRouting(op.host, group, 'add');
          writing = false;
          const indices = new Set([...output.matchAll(/^DEVKIT_ADDED (\d+)\r?$/gm)].map(match => Number(match[1])));
          group.forEach((item, i) => {
            if (indices.has(i)) added.push(item);
            else owned.splice(owned.indexOf(entries[i]), 1);
          });
          await saveReceipt?.(owned);
        } catch (error) {
          if (error.code === 'DEVKIT_ELEVATION_CANCELLED') {
            writing = false;
            for (const entry of entries) owned.splice(owned.indexOf(entry), 1);
            await saveReceipt?.(owned);
          }
          throw error;
        }
        continue;
      }
      const state = await op.run('state');
      if (state === 'present') continue;
      if (state !== 'missing') throw new Error('配置状态发生变化。');
      owned.push({ label: op.label, platform: op.platform });
      await saveReceipt?.(owned);
      writing = true;
      await op.run('add');
      writing = false;
      added.push(op);
      if (await op.run('state') !== 'present') throw new Error('应用后未读到预期配置。');
    }
    const checks = await Promise.all(['B','C'].map((from,i) => pingDirection(plan, from, sessions[i+1])));
    return [added.length ? '三台设备的路由配置已应用并复核。' : '三台设备的持久配置已就绪。',
      ...checks.map(row => row.from + ' → ' + row.to + '（' + plan[row.to.toLowerCase()] + '）：' + row.message)].join('\n');

  } catch (error) {
    const failures = [];
    for (const op of added.reverse()) {
      try {
        await op.run('undo');
        if (await op.run('state') !== 'missing') throw new Error();
        const index = owned.findIndex(entry => entry.label === op.label);
        if (index >= 0) owned.splice(index, 1);
        await saveReceipt?.(owned);
      } catch { failures.push(op.label); }
    }
    throw new Error(current + '：' + error.message + (writing ? '。写入返回失败，请复核此项的最终状态' : '') + (failures.length ? '。撤回未确认：' + failures.join('、') : added.length ? '。已撤回本次已确认的更改。' : ''));
  } finally { for (const host of sessions) host.close(); }
}
