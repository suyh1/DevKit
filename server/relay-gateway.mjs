import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { fail } from './collab-record.mjs';
import { routingAddress } from './relay-routing.mjs';
import { routingManagementSession } from './relay-routing-apply.mjs';

const number = ip => ip.split('.').reduce((n, octet) => n * 256 + Number(octet), 0);
export const ipv4 = n => [24, 16, 8, 0].map(bits => (n >>> bits) & 255).join('.');
export function block(value) {
  const parts = typeof value === 'string' ? value.split('/') : [];
  if (parts.length !== 2 || !isIPv4(parts[0]) || !/^(?:[1-9]|[12]\d|3[0-2])$/.test(parts[1])) return;
  const prefix = Number(parts[1]), size = 2 ** (32 - prefix);
  const start = Math.floor(number(parts[0]) / size) * size;
  return { start, end: start + size - 1, cidr: ipv4(start) + '/' + prefix };
}
export const overlaps = (a, b) => a.start <= b.end && b.start <= a.end;
const reserved = ['0.0.0.0/8', '127.0.0.0/8', '169.254.0.0/16', '224.0.0.0/4', '240.0.0.0/4'].map(block);
export function usableGatewayBlock(cidr) {
  const range = block(cidr);
  return range && !reserved.some(r => overlaps(r, range)) ? range : undefined;
}
export function gatewayNetworks(values) {
  if (!Array.isArray(values) || values.length > 4096) fail(400, '单份配置最多支持 4096 条 IPv4 前缀。');
  return [...new Set(values.map(value => {
    const range = usableGatewayBlock(value);
    if (!range || range.cidr !== value) fail(400, '请填写规范的单播 IPv4 网段，例如 192.168.20.0/24。');
    return value;
  }))];
}

export function hexMaskToPrefix(hex) {
  const match = /^0x([0-9a-f]{8})$/i.exec(String(hex || '').trim());
  if (!match) return;
  const mask = parseInt(match[1], 16) >>> 0;
  let prefix = 0;
  let seenZero = false;
  for (let bit = 31; bit >= 0; bit--) {
    const one = ((mask >>> bit) & 1) === 1;
    if (one) {
      if (seenZero) return;
      prefix++;
    } else seenZero = true;
  }
  return prefix;
}
function expandDarwinDestination(dst, flags) {
  if (dst === 'default') return '0.0.0.0/0';
  const [rawIp, rawPrefix] = dst.split('/');
  const octets = rawIp.split('.');
  if (octets.length < 1 || octets.length > 4 || octets.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return;
  while (octets.length < 4) octets.push('0');
  const ip = octets.join('.');
  if (!isIPv4(ip)) return;
  if (rawPrefix !== undefined) {
    if (!/^(?:[0-9]|[12]\d|3[0-2])$/.test(rawPrefix)) return;
    return block(ip + '/' + rawPrefix)?.cidr || (rawPrefix === '0' ? '0.0.0.0/0' : undefined);
  }
  const len = flags.includes('H') ? 32 : rawIp.split('.').length * 8;
  return block(ip + '/' + len)?.cidr;
}
export function parseDarwinInventory(output) {
  const [mapPart = '', rest = ''] = output.split('---IFCONFIG---');
  const [ifconfigPart = '', netstatPart = ''] = rest.split('---NETSTAT---');
  const named = new Map();
  for (const line of mapPart.split(/\r?\n/)) {
    const match = /^([a-z0-9_-]+)=([a-z0-9._-]+)$/i.exec(line.trim());
    if (match) named.set(match[2], match[1]);
  }
  const managedIfaces = new Set();
  const previousIfaces = new Set();
  for (const [utun, label] of named) {
    if (label === 'devkit-a') previousIfaces.add(utun);
    else if (/^dg[ab][0-9a-f]{12}$/.test(label)) managedIfaces.add(utun);
  }
  const internal = new Set([...managedIfaces, ...previousIfaces]);
  const addresses = [], previous = [], managed = [];
  let current = '', active = false;
  for (const line of ifconfigPart.split(/\r?\n/)) {
    const header = /^([a-z0-9._-]+):\s+flags=[0-9a-fx]+<([^>]*)>/i.exec(line);
    if (header) {
      current = header[1];
      const flags = header[2].split(',');
      active = flags.includes('UP') && !flags.includes('LOOPBACK');
      continue;
    }
    if (!active || !current) continue;
    const inet = /^\s+inet\s+(\d+\.\d+\.\d+\.\d+)\b.*?\bnetmask\s+(0x[0-9a-f]{8})/i.exec(line);
    if (!inet) continue;
    const ip = inet[1], prefix = hexMaskToPrefix(inet[2]);
    if (!isIPv4(ip) || !prefix) continue;
    const cidr = ip + '/' + prefix;
    if (previousIfaces.has(current)) previous.push(cidr);
    else if (managedIfaces.has(current)) managed.push(cidr);
    else addresses.push({ cidr, device: current });
  }
  const routes = [];
  let inTable = false;
  for (const line of netstatPart.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('Destination')) { inTable = true; continue; }
    if (!inTable) continue;
    const cols = trimmed.split(/\s+/);
    if (cols.length < 4) continue;
    const [dst, gw, flags, netif] = cols;
    if (!netif || internal.has(netif) || netif.startsWith('lo') || !flags.includes('U') || flags.includes('R') || flags.includes('B') || flags.includes('W')) continue;
    const network = expandDarwinDestination(dst, flags);
    if (!network) continue;
    const gateway = isIPv4(gw) && !gw.startsWith('127.') ? gw : undefined;
    routes.push({ network, device: netif, ...(gateway && { gateway }), local: !gateway, metric: 0 });
  }
  return { addresses, previous, managed, routes };
}

export async function gatewayInventory(host) {
  if (host.platform === 'win32') {
    const json = await host.run(`
      $up=@{}
      $managed=@(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -match '^dg[ab][0-9a-f]{12}$' } | ForEach-Object { "$($_.IPAddress)/$($_.PrefixLength)" })
      Get-NetIPInterface -AddressFamily IPv4 | Where-Object { $_.ConnectionState -eq 'Connected' -and $_.InterfaceAlias -ne 'devkit-a' -and $_.InterfaceAlias -notmatch '^dg[ab][0-9a-f]{12}$' } | ForEach-Object { $up[[int]$_.InterfaceIndex]=[long]$_.InterfaceMetric }
      $activeIPs=@(Get-NetIPAddress -AddressFamily IPv4 | Where-Object AddressState -eq Preferred)
      $ips=@($activeIPs | Where-Object { $up.ContainsKey([int]$_.InterfaceIndex) } | ForEach-Object { @{ cidr="$($_.IPAddress)/$($_.PrefixLength)"; device=[string]$_.InterfaceIndex } })
      $previous=@($activeIPs | Where-Object InterfaceAlias -eq 'devkit-a' | ForEach-Object { "$($_.IPAddress)/$($_.PrefixLength)" })
      $routes=@(Get-NetRoute -AddressFamily IPv4 -PolicyStore ActiveStore | Where-Object { $up.ContainsKey([int]$_.InterfaceIndex) } | ForEach-Object {
        @{ network=$_.DestinationPrefix; device=[string]$_.InterfaceIndex; gateway=$_.NextHop; local=($_.Protocol -eq 'Local'); metric=([long]$_.RouteMetric + $up[[int]$_.InterfaceIndex]) }
      })
      @{ addresses=$ips; routes=$routes; previous=$previous; managed=$managed } | ConvertTo-Json -Depth 4 -Compress`);
    return JSON.parse(json);
  }
  if (host.platform === 'darwin') {
    const output = await host.run(`
      for f in /var/run/wireguard/devkit-a.name /var/run/wireguard/dg[ab]*.name; do
        [ -f "$f" ] && printf '%s=%s\\n' "$(basename "$f" .name)" "$(cat "$f" 2>/dev/null || true)"
      done
      printf '%s\\n' '---IFCONFIG---'
      ifconfig -a
      printf '%s\\n' '---NETSTAT---'
      netstat -rn -f inet`);
    return parseDarwinInventory(output);
  }
  const links = JSON.parse(await host.run('ip -j -4 address show up'));
  const managed = links.filter(link => /^dg[ab][0-9a-f]{12}$/.test(link.ifname));
  const internal = new Set(['devkit-a',...managed.map(link => link.ifname)]);
  const addresses = links.filter(link => !internal.has(link.ifname)).flatMap(link => (link.addr_info || []).filter(a => a.family === 'inet' && a.scope === 'global')
    .map(a => ({ cidr:a.local + '/' + a.prefixlen, device:link.ifname })));
  const routes = JSON.parse(await host.run('ip -j -4 route show table main'));
  const previous = (links.find(l => l.ifname === 'devkit-a')?.addr_info ?? []).map(a => a.local + '/' + a.prefixlen);
  return { addresses, previous, managed:managed.flatMap(l => (l.addr_info ?? []).map(a => a.local + '/' + a.prefixlen)), routes: routes.filter(r => (!r.type || r.type === 'unicast') && !r.flags?.includes('linkdown'))
    .flatMap(r => (r.nexthops || r.multipath || [r]).filter(hop => !internal.has(hop.dev) && !hop.flags?.includes('linkdown')).map(hop => ({
      network:r.dst === 'default' ? '0.0.0.0/0' : isIPv4(r.dst) ? r.dst + '/32' : r.dst,
      device:hop.dev, gateway:hop.gateway, metric:r.metric || 0,
    }))) };
}

export async function discoverGateway(input, lan, access, interfaces = networkInterfaces(), connect = routingManagementSession) {
  if (!access.desktopAdmin && !access.routingDiscovery) fail(403, '读取 A 的网段需要编辑和检测权限。');
  const a = routingAddress(input.a, ' A ');
  const local = Object.values(interfaces).some(records => records?.some(r => r.address === a));
  let profile;
  if (!local) {
    if (!access.desktopAdmin && !access.sshAllowed) fail(403, '读取远程 A 的路由表需要远程主机与终端的 SSH 终端权限。');
    const matches = (await lan?.hostRequest('list') || []).filter(h => h.mode === 'ssh' && h.address === a && h.fingerprint);
    profile = input.profile && access.desktopAdmin ? matches.find(h => h.id === input.profile) : matches.length === 1 && matches[0];
    if (!profile) {
      if (!access.desktopAdmin) fail(409, '请在桌面为 A 确认唯一的 SSH 管理档案。');
      return { profiles: matches.map(({ id, name, user, port }) => ({ id, label: name + ' · ' + user + ':' + port })) };
    }
  }
  access.authorize?.();
  const host = await connect(lan, profile?.id, { elevated: false, maxOutput: 2 * 1024 * 1024 });
  try {
    const snapshot = await gatewaySnapshot(a, host);
    access.authorize?.();
    return { ...snapshot, ...(access.desktopAdmin && { local, profile:profile?.id }) };
  } finally { host.close(); }
}

export async function gatewaySnapshot(a, host) {
  const { addresses, routes, previous, managed } = await gatewayInventory(host);
  const links = addresses.filter(link => usableGatewayBlock(link.cidr)).map(({cidr,device}) => ({
    address: cidr.split('/')[0], network: block(cidr).cidr, device,
  }));
  const connected = new Set(links.map(l => l.device + ':' + l.network));
  const paths = routes.filter(r => (usableGatewayBlock(r.network) || r.network === '0.0.0.0/0') &&
    (!r.local || connected.has(r.device + ':' + r.network))).map(({network,device,gateway,metric}) => ({
    network, device, ...(gateway && gateway !== '0.0.0.0' && { gateway }), metric,
  }));
  const networks = [...new Set([...links.map(l => l.network), ...paths.map(r => r.network).filter(n => n !== '0.0.0.0/0')])];
  const previousTunnel = previous?.find(cidr => cidr.endsWith('/29') && usableGatewayBlock(cidr));
  const occupiedTunnels = (managed ?? []).map(cidr => usableGatewayBlock(cidr)?.cidr).filter(Boolean);
  return { a, links, ...(occupiedTunnels.length && { occupiedTunnels }), networks: gatewayNetworks(networks), routes:paths, ...(previousTunnel && { previousTunnel:block(previousTunnel).cidr }) };
}
