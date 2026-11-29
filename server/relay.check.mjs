import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import ssh from 'ssh2';
import { createLanWorkspaces } from './lan-workspaces.mjs';
import http from 'node:http';
import { once } from 'node:events';
import { routingProfiles } from '../shared/routing-profiles.mjs';
import { createRelay } from './relay.mjs';
import { tcp } from './relay-transport.mjs';
import { discoverRouting } from './relay-routing-discovery.mjs';
import { applyRouting } from './relay-routing-apply.mjs';
import { verifyRouting } from './relay-routing-verify.mjs';
import { block, discoverGateway, overlaps } from './relay-gateway.mjs';
import { gatewayFiles, gatewayArchive } from './relay-gateway-config.mjs';
import JSZip from 'jszip';

async function bind(server) {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return server.address().port;
}
async function freePort() {
  const server = net.createServer();
  const port = await bind(server);
  await new Promise(resolve => server.close(resolve));
  return port;
}
function fixture() {
  const relay = createRelay(undefined, () => {});
  let rows = [];
  return { ...relay, call(action, input) { return relay.request({ rows, action, input, access: { owner:'test' }, commit: async next => { rows = next; } }); } };
}
const routingPlan = { kind:'routing', name:'互通', role:'A', ab:'192.0.2.1', b:'192.0.2.2', ac:'192.0.2.5', c:'192.0.2.6' };

test('one hub address discovers connected and routed LANs without probing hosts or trusting a guest profile override', async () => {
  const a = '192.0.2.1';
  const profile = { mode:'ssh', address:a, fingerprint:'verified', id:'trusted' };
  const lan = { hostRequest:async () => [profile, { ...profile, id:'unverified', fingerprint:'' }] };
  const calls = [];
  const connect = async (_lan, id, { elevated }) => {
    assert.equal(id, 'trusted'); assert.equal(elevated,false);
    return { platform:'linux', close() {}, async run(command) {
      calls.push(command);
      return command.includes('address show') ? JSON.stringify([{ ifname:'eth0', addr_info:[{ family:'inet',scope:'global', local:a,prefixlen:24 }] }]) :
        JSON.stringify([{ dst:'default',gateway:'192.0.2.254',dev:'eth0' },{ dst:'192.0.2.0/24',dev:'eth0' },{ dst:'198.51.100.0/24', gateway:'192.0.2.5',dev:'eth0' },{ dst:'10.5.0.6',dev:'eth1' },
          { dst:'239.0.0.0/8' },{ dst:'10.0.0.0/8',type:'blackhole' }]);
    }};
  };
  const request = access => discoverGateway({ a,profile:'unverified', desktopAdmin:true },lan,access,{},connect);
  await assert.rejects(request({}),/权限/);
  await assert.rejects(request({ routingDiscovery:true }),/终端权限/);
  assert.equal(calls.length,0);
  assert.deepEqual(await request({ routingDiscovery:true, sshAllowed:true }),{
    a, links:[{ address:a, network:'192.0.2.0/24', device:'eth0' }], networks:['192.0.2.0/24','198.51.100.0/24','10.5.0.6/32'],
    routes:[{ network:'0.0.0.0/0',device:'eth0',gateway:'192.0.2.254',metric:0 },
      { network:'192.0.2.0/24',device:'eth0',metric:0 },{ network:'198.51.100.0/24',device:'eth0',gateway:'192.0.2.5',metric:0 },
      { network:'10.5.0.6/32',device:'eth1',metric:0 }],
  });
  assert.equal(calls.length,2);
});

test('gateway packages route whole prefixes and keep WireGuard endpoint, private keys and local exceptions separate', async () => {
  const a = '192.0.2.1', first = '192.0.2.0/24', second = '198.51.100.0/24';
  const plan = { a, links:[{ address:a,network:first },{ address:'198.51.100.2',network:second }], networks:[first,second,'10.77.0.0/16'] };
  const direct = gatewayFiles({ ...plan, mode:'direct' });
  assert.ok(direct['via-' + a + '/routes.sh'].includes(second));
  assert.ok(!direct['via-' + a + '/routes.sh'].includes(first));
  assert.ok(direct['via-198.51.100.2/routes.ps1'].includes(first));
  const args = { ...plan,mode:'tunnel',local:{ B:[second] } };
  const files = gatewayFiles(args);
  const [hub,b,c] = ['A','B','C'].map(role => files[role + '/devkit-' + role.toLowerCase() + '.conf']);
  const privateKeys = [hub,b,c].map(conf => conf.match(/PrivateKey = (\S+)/)[1]);
  assert.equal(new Set(privateKeys).size,3);
  for (const [i,conf] of [hub,b,c].entries()) {
    assert.equal(Buffer.from(privateKeys[i],'base64').length,32);
    assert.ok(!privateKeys.some((k,j) => j !== i && conf.includes(k)));
  }
  for (const [i,conf] of [b,c].entries()) {
    const ranges = conf.match(/AllowedIPs = (.*)/)[1].split(', ').map(block);
    const covers = ip => ranges.some(r => overlaps(r,block(ip + '/32')));
    assert.equal(covers(a),false); assert.equal(covers('192.0.2.50'),true);
    assert.equal(covers('198.51.100.203'),i===1); assert.equal(covers('10.77.252.19'),true);
    assert.equal(covers('8.8.8.8'),false);
    assert.match(conf,/Endpoint = 192\.0\.2\.1:51820/);
  }
  assert.doesNotMatch(hub,/Address = 10\.77\./);
  assert.match(files['A/forward.sh'],/MASQUERADE/);
  assert.match(files['A/forward.ps1'],/New-NetNat/);
  const chunks = [];
  for await (const chunk of await gatewayArchive(args)) chunks.push(chunk);
  const zip = await JSZip.loadAsync(Buffer.concat(chunks));
  assert.deepEqual(Object.keys(zip.files).sort(),Object.keys(files).sort());
  for (const networks of [['0.0.0.0/0'],['192.0.2.4/24'],['192.0.2.0/24; id'],[]])
    assert.throws(() => gatewayFiles({ ...args, networks }));
});

test('routing plans validate endpoints, share both host routes and reserve writes for the trusted desktop', async () => {
  const relay = fixture();
  for (const c of ['0.0.0.0','127.0.0.1','224.1.2.3',routingPlan.b,'192.0.2.6/24','$(id)'])
    await assert.rejects(relay.call('save',{ ...routingPlan, c }));
  const ref = await relay.call('save',routingPlan);
  const [saved] = await relay.call('list');
  assert.match(saved.steps.B.linux,/192\.0\.2\.6\/32 via 192\.0\.2\.1/);
  assert.match(saved.steps.C.windows,/'192\.0\.2\.2\/32'.*'192\.0\.2\.5'/);
  await assert.rejects(relay.call('apply',{ ...ref, desktopAdmin:true }),/桌面/);
  await assert.rejects(relay.call('verify',{ ...ref, routingControl:true, sshAllowed:true }),/权限/);
  await assert.rejects(relay.call('start',{ ...ref, mode:'direct' }));
  await relay.call('remove',ref);
});

test('directional checks validate ports, isolate missing credentials and test TCP even when ping has no reply', async () => {
  const plan = { ...routingPlan, role:'B' };
  const access = { routingControl:true, sshAllowed:false };
  let closed = 0, opened = 0, calls = 0;
  const connect = async (_lan,id,options) => {
    assert.equal(id,undefined); assert.equal(options.elevated,false); opened++;
    return { platform:'linux', close() { closed++; }, async run(script) {
      calls++;
      assert.ok(script.includes(plan.c));
      if (script.includes('ping -n')) return 'no-reply';
      assert.ok(script.includes('/dev/tcp/' + plan.c + '/443'));
      return 'connected';
    }};
  };
  for (const ports of [{ C:[22,80] }, { B:0 }, { C:65536 }, { A:22 }, { B:'22' }])
    await assert.rejects(verifyRouting(plan,ports,null,access,connect), /端口/);
  assert.equal(opened,0);
  const [forward,reverse] = await verifyRouting(plan,{ C:443 },null,access,connect);
  assert.equal(forward.status,'no-reply'); assert.equal(forward.tcp.status,'connected');
  assert.equal(reverse.status,'unverified'); assert.match(reverse.message,/权限/);
  assert.equal(calls,2); assert.equal(closed,1);
});

test('interface discovery keeps independent results and only uses the pinned profile for A', async () => {
  const ips = { a:'10.9.0.1', b:'10.1.0.2', c:'10.2.0.2' };
  const local = { eth0:[{ address:ips.b }] }, profile = { id:'a'.repeat(36), mode:'ssh', address:ips.a, fingerprint:'trusted' };
  const lan = { hostRequest:async () => [profile, { ...profile, fingerprint:'' }] };
  let closed = false;
  const connect = async (_lan, id, options) => {
    assert.equal(id,profile.id); assert.equal(options.elevated,false);
    return { platform:'linux', close:() => { closed = true; }, run:async script => {
      if (script.endsWith(ips.c)) return JSON.stringify([{ dev:'eth1', gateway:'10.1.0.9', prefsrc:'10.1.0.1' }]);
      if (script.includes('fibmatch')) return '[{"dev":"eth1"}]';
      if (script.includes('addr show')) return '2: eth1@if4 inet 10.1.0.1/24 scope global eth1';
      return '[{"dev":"eth1","prefsrc":"10.1.0.1"}]';
    } };
  };
  const found = await discoverRouting(ips,lan,local,connect);
  assert.equal(found.role,'B'); assert.equal(found.ab.ip,'10.1.0.1'); assert.ok(found.ac.reason); assert.ok(closed);
  assert.ok((await discoverRouting(ips,lan,{})).reason);
  assert.ok((await discoverRouting(ips,null,local)).ab.reason);
  const duplicates = { hostRequest:async () => [profile, { ...profile, id:'d'.repeat(36) }] };
  assert.equal((await discoverRouting(ips,duplicates,local)).candidates.length,2);
  assert.equal((await discoverRouting({ ...ips, profileA:profile.id },duplicates,local,connect)).ab.ip,'10.1.0.1');
  await assert.rejects(discoverRouting({ ...ips, b:'10.1.0.2; echo' },lan,local));
  await assert.rejects(fixture().call('discover',ips),/权限/);
});

test('three-address drafts can be resumed without publishing incomplete routes', async () => {
  const relay = fixture();
  const draft = { kind:'routing', pending:true, name:'两台电脑互访', a:routingPlan.ab, b:routingPlan.b, c:routingPlan.c };
  await assert.rejects(relay.call('save',{ ...draft, b:draft.a }), /不同/);
  await assert.rejects(relay.call('save',{ ...draft, c:'abc' }), /设备 C/);
  const ref = await relay.call('save',draft);
  const [{ created, ...pending }] = await relay.call('list');
  assert.ok(created);
  assert.deepEqual(pending, { ...draft, ...ref });
  for (const operation of ['apply','detect','start']) await assert.rejects(relay.call(operation,ref),/草稿/);
  const saved = await relay.call('save',{ ...routingPlan, ...ref });
  assert.equal(saved.id,ref.id);
  assert.ok((await relay.call('list'))[0].steps.A);
  await assert.rejects(relay.call('save',{ ...draft, ...saved }),/草稿/);
});

test('shared discovery ignores caller-supplied installation and account overrides and hides host profiles', async () => {
  const relay = createRelay({ hostRequest:() => { throw Error('unexpected host access'); } }, () => {});
  const input = { a:'192.0.2.1', b:'192.0.2.2', c:'192.0.2.3', role:'A', profileA:'chosen', desktopAdmin:true };
  const request = access => relay.request({ rows:[], action:'discover', input, access });
  await assert.rejects(request({}), /权限/);
  assert.deepEqual(await request({ routingDiscovery:true, sshAllowed:false }), { role:undefined, ab:{}, ac:{} });
});

test('peer management profiles follow the chosen hub for either endpoint installation', () => {
  const addresses = { A:['10.0.0.1'], B:['10.0.0.2'], C:['10.0.0.3'] };
  const profile = (id,device,jumpHostId) => ({ id, address:addresses[device][0], mode:'ssh', fingerprint:'pinned', jumpHostId });
  const hub = profile('hub','A'), second = profile('second','A');
  for (const [local,peer] of [['B','C'],['C','B']]) {
    const direct = profile('direct',peer), viaHub = profile('via-hub',peer,hub.id), viaSecond = profile('via-second',peer,second.id);
    const peers = [direct,viaHub,viaSecond], hosts = [hub,...peers];
    assert.equal(routingProfiles(hosts,local,addresses).profiles[peer],viaHub.id);
    assert.deepEqual(routingProfiles([hub,direct,viaSecond],local,addresses).matching[peer],[]);
    assert.equal(routingProfiles([hub,second,...peers],local,addresses).profiles[peer],undefined);
    assert.equal(routingProfiles([hub,second,...peers],local,addresses,{A:second.id,[peer]:viaHub.id}).profiles[peer],viaSecond.id);
    assert.equal(routingProfiles([direct], 'A',addresses).profiles[peer],direct.id);
  }
});

test('desktop SSH enrollment confirms identity before password login and commits only verified credentials', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'devkit-enroll-'));
  const lan = await createLanWorkspaces(directory), password = randomUUID();
  const hostKey = generateKeyPairSync('rsa',{ modulusLength:2048, privateKeyEncoding:{ format:'pem', type:'pkcs1' }, publicKeyEncoding:{ format:'pem', type:'spki' } }).privateKey;
  let logins = 0;
  const server = new ssh.Server({ hostKeys:[hostKey] }, client => {
    client.on('error',() => {});
    client.on('tcpip',(accept,reject,info) => {
      if (info.destIP === 'inside.fixture.invalid' && info.destPort === port) relaySocket(accept(),port);
      else reject();
    });
    client.on('request',(accept,reject,name) => {
      if (name === 'tcpip-forward' || name === 'cancel-tcpip-forward') accept();
      else reject?.();
    });
    client.on('authentication',auth => {
      if (auth.method === 'password') logins++;
      if (auth.method === 'password' && auth.password === password && auth.username === 'operator') auth.accept();
      else auth.reject(['password']);
    });
  });
  const port = await bind(server);
  t.after(async () => { lan.close(); await new Promise(resolve => server.close(resolve)); await rm(directory,{ recursive:true, force:true }); });
  const draft = { name:'A', address:'127.0.0.1', user:'operator', port, platform:'linux' };
  await assert.rejects(lan.hostRequest('routing-fingerprint',draft,null,{ token:'guest',ensureCurrent() {} }),/桌面/);
  const { fingerprint } = await lan.hostRequest('routing-fingerprint',draft);
  assert.match(fingerprint,/^SHA256:/);
  await assert.rejects(lan.hostRequest('routing-enroll',{ ...draft,password,fingerprint:'SHA256:' + 'x'.repeat(43) }),/指纹/);
  assert.equal(logins,0);
  await assert.rejects(lan.hostRequest('routing-enroll',{ ...draft,fingerprint,password:'incorrect' }),/身份验证失败/);
  assert.deepEqual(await lan.hostRequest('list'),[]);
  const [pending] = await lan.hostRequest('save',{ ...draft,mode:'ssh',auth:'password' });
  const saved = await lan.hostRequest('routing-enroll',{ ...draft,id:pending.id,revision:pending.revision,password,fingerprint });
  assert.equal(saved.id,pending.id); assert.equal(saved.fingerprint,fingerprint); assert.ok(saved.hasPassword);
  await assert.rejects(lan.hostRequest('routing-enroll',{ ...draft,id:pending.id,revision:pending.revision,password,fingerprint }),/变化/);
  await lan.hostRequest('remove',saved.id);
  const created = await lan.hostRequest('routing-enroll',{ ...draft,password,fingerprint });
  assert.equal(created.password,undefined); assert.equal(created.secret,undefined);
  assert.equal((await lan.hostRequest('list')).length,1);
  assert.ok(!(await readFile(path.join(directory,'lan-hosts','connections.json'),'utf8')).includes(password));
  const client = await lan.routingSession(created.id); client.client.end();
  await t.test('service probes follow the verified SSH jump in both forwarding directions', async () => {
    const hub = 'inside.fixture.invalid';
    const hosts = await lan.hostRequest('save',{ ...draft,address:hub,mode:'ssh',auth:'password',password,jumpHostId:created.id });
    const privateId = hosts.find(h => h.address === hub).id;
    const trust = await lan.hostRequest('test',{ id:privateId });
    await lan.hostRequest('test',{ id:privateId, fingerprint:trust.fingerprint });
    const relay = createRelay(lan,() => {});
    try {
      for (const role of ['B','C']) {
        const rule = { id:'probe', revision:1, role, hub, sshPort:port, user:'operator', bind:'192.0.2.1', source:'192.0.2.2',
          listenPort:2222, target:role === 'B' ? hub : '127.0.0.1', targetPort:port, httpPort:port, socksPort:port };
        const results = await relay.request({ rows:[rule],action:'detect',input:rule,access:{ desktopAdmin:true } });
        const result = results.find(r => r.mode === (role === 'B' ? 'ssh' : 'reverse'));
        assert.ok(result.ok,result.message);
      }
    } finally { relay.close(); }
  });
});

test('routing runs every preflight before writing and rolls back only its successful changes', async () => {
  const ids = { B:'b'.repeat(36), C:'c'.repeat(36) };
  for (const when of ['preflight','apply']) {
    const changes = [], live = new Set(['A1']);
    let n = 0;
    const connect = async () => {
      const role = ['A','B','C'][n++];
      return { platform:'win32', close() {}, async run(script) {
        const key = role === 'A' ? (script.includes(routingPlan.ab) ? 'A1' : 'A2') : role;
        if (script.includes("'missing'")) {
          if (role === 'C' && when === 'preflight') throw new Error('冲突');
          return live.has(key) ? 'present' : 'missing';
        }
        if (script.includes('Remove-NetRoute') || script.includes('-Forwarding Disabled')) { live.delete(key); changes.push('-' + key); return ''; }
        if (role === 'C') throw new Error('拒绝写入');
        live.add(key); changes.push('+' + key); return '';
      }};
    };
    await assert.rejects(applyRouting(routingPlan,ids,null,connect),/C/);
    assert.deepEqual(changes, when === 'preflight' ? [] : ['+A2','+B','-B','-A2']);
    assert.deepEqual([...live],['A1']);
  }
});

function relaySocket(client, targetPort) {
  const remote = net.connect(targetPort, '127.0.0.1');
  remote.on('error', () => client.destroy());
  client.on('error', () => remote.destroy());
  client.pipe(remote); remote.pipe(client);
  client.on('close', () => remote.destroy());
}

test('capabilities negotiate a fixed target through HTTP CONNECT and SOCKS5 and keep TCP bytes intact', async t => {
  const echo = net.createServer(s => s.pipe(s)), targetPort = await bind(echo);
  const httpProxy = http.createServer(), httpPort = await bind(httpProxy);
  httpProxy.on('connect',(req, socket) => {
    if (req.url !== '127.0.0.1:' + targetPort) return socket.destroy();
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    relaySocket(socket, targetPort);
  });
  const socksProxy = net.createServer(s => {
    s.once('data', () => {
      s.write(Buffer.from([5,0]));
      s.once('data', request => {
        if (request.readUInt16BE(request.length - 2) !== targetPort) return s.destroy();
        s.write(Buffer.from([5,0,0,1,127,0,0,1,0,0]));
        relaySocket(s, targetPort);
      });
    });
  }), socksPort = await bind(socksProxy);
  const fixtureData = fixture();
  t.after(() => { fixtureData.close(); httpProxy.close(); socksProxy.close(); echo.close(); });
  const listenPort = await freePort(), sshPort = await freePort();
  const rule = await fixtureData.call('save',{ role:'B', name:'echo', hub:'127.0.0.1', target:'127.0.0.1', targetPort, listenPort, bind:'127.0.0.1', sshPort, httpPort, socksPort });
  const report = await fixtureData.call('detect',rule);
  assert.deepEqual(report.filter(result => result.ok).map(result => result.mode), ['direct','http','socks']);
  for (const mode of ['direct','http','socks']) {
    await fixtureData.call('start',{ ...rule, mode });
    const socket = await tcp('127.0.0.1',listenPort);
    socket.write(Buffer.from([0,255,1,2]));
    const [reply] = await once(socket,'data');
    assert.deepEqual(reply, Buffer.from([0,255,1,2]));
    assert.equal((await fixtureData.call('list'))[0].connected,true);
    socket.once('end', () => socket.end());
    const closed = once(socket,'close');
    fixtureData.release('test');
    await closed;
    assert.equal((await fixtureData.call('list'))[0].mode,undefined);
  }
});

test('a passive port conflict rolls back the entire group; old publication cannot grant new controls',async t => {
  const occupied = net.createServer(), dataPort = await bind(occupied), listenPort = await freePort();
  const relay = fixture();
  t.after(() => { occupied.close(); relay.close(); });
  const { sharingServices, emptySharingServices } = await import('../shared/sharing.mjs');
  const legacy = emptySharingServices();
  delete legacy.relay; legacy.wireguard = { enabled:true, edit:true };
  assert.deepEqual(sharingServices({ services:legacy }).relay,{ enabled:false, edit:false, control:false });
  const rule = await relay.call('save',{ name:'ftp', role:'A', bind:'127.0.0.1', target:'127.0.0.1', targetPort:21, listenPort, passive:dataPort + '-' + dataPort });
  await assert.rejects(relay.call('start',{ ...rule, mode:'direct' }),/EADDRINUSE/);
  assert.equal((await relay.call('list'))[0].mode,undefined);
  await assert.rejects(tcp('127.0.0.1',listenPort), /ECONNREFUSED/);
});

test('applyRouting enables local interactive elevation, unprivileged state checks, macOS support and accurate nmcli matching', async () => {
  const ids = { B:'b'.repeat(36), C:'c'.repeat(36) };
  const calls = [];
  let idx = 0;
  const connect = async (_lan, id, opts) => {
    const role = ['A','B','C'][idx++];
    calls.push({ role, id, interactive: opts?.interactive });
    const platform = role === 'A' ? 'darwin' : 'linux';
    const state = new Set();
    return {
      platform,
      close() {},
      async run(script, runOpts) {
        if (role === 'B' && script.includes('nmcli -g ipv4.routes')) {
          assert.match(script, /awk -v p='192\.0\.2\.6\/32' '\$1 == p/);
        }
        if (script.includes('ping -n')) return 'reply';
        if (runOpts?.privileged === false) return state.has(script.slice(0, 60)) ? 'present' : 'missing';
        if (script.includes('sysctl -qw') || script.includes('route add') || script.includes('nmcli connection modify') || script.includes('LaunchDaemons')) {
          state.add(script.slice(0, 60));
          return '';
        }
        return 'present';
      },
    };
  };
  // Verify interactive flags & darwin/linux operation generation
  const plan = { ...routingPlan, role: 'A' };
  const connectVerify = async (_lan, id, opts) => {
    const role = ['A','B','C'][calls.length % 3];
    calls.push({ role, id, interactive: opts?.interactive });
    const platform = role === 'A' ? 'darwin' : 'linux';
    let applied = 0;
    return {
      platform,
      close() {},
      async run(script, runOpts) {
        if (role === 'B' && script.includes('nmcli -g ipv4.routes')) {
          assert.match(script, /awk -v p='192\.0\.2\.6\/32' '\$1 == p/);
        }
        if (script.includes('ping -n')) return 'reply';
        if (runOpts?.privileged === false) return applied > 0 ? 'present' : 'missing';
        applied++;
        return '';
      },
    };
  };
  const message = await applyRouting(plan, ids, null, connectVerify);
  assert.match(message, /已应用并复核/);
  assert.equal(calls[0].interactive, true);
  assert.equal(calls[1].interactive, false);
  assert.equal(calls[2].interactive, false);
  void connect;
});

test('macOS routing discovery, verification, steps, separate 64-item quotas and non-blocking collab queue', async t => {
  const relay = fixture();
  for (let i = 0; i < 64; i++) {
    await relay.call('save', { ...routingPlan, name: 'plan-' + i });
  }
  await assert.rejects(relay.call('save', { ...routingPlan, name: 'plan-64' }), /互通方案/);
  const svc = await relay.call('save', { name: 'svc-0', role: 'A', bind: '127.0.0.1', target: '127.0.0.1', targetPort: 80, listenPort: 8080 });
  assert.ok(svc.id);
  const items = await relay.call('list');
  const firstPlan = items.find(item => item.kind === 'routing');
  assert.match(firstPlan.steps.A.macos, /net\.inet\.ip\.forwarding=1/);
  assert.match(firstPlan.steps.B.macos, /route -n add -host 192\.0\.2\.6 192\.0\.2\.1/);

  const macDiscover = await discoverRouting(
    { a: '10.9.0.1', b: '10.1.0.2', c: '10.2.0.2', role: 'A' },
    null,
    { en0: [{ address: '10.9.0.1' }] },
    async () => ({
      platform: 'darwin',
      close() {},
      async run(cmd) {
        if (cmd.startsWith('route -n get 10.1.0.2')) return '   route to: 10.1.0.2\n  interface: en1\n';
        if (cmd.startsWith('route -n get 10.2.0.2')) return '   route to: 10.2.0.2\n  interface: en2\n';
        if (cmd === 'ifconfig en1') return 'en1: flags=8863<UP>\n\tinet 10.1.0.1 netmask 0xffffff00 broadcast 10.1.0.255';
        return 'en2: flags=8863<UP>\n\tinet 10.2.0.1 netmask 0xffffff00 broadcast 10.2.0.255';
      },
    }),
  );
  assert.equal(macDiscover.ab.ip, '10.1.0.1');
  assert.equal(macDiscover.ac.ip, '10.2.0.1');

  const [dirB] = await verifyRouting(
    { ...routingPlan, role: 'B' },
    { C: 443 },
    null,
    { routingControl: true, sshAllowed: false },
    async () => ({
      platform: 'darwin',
      close() {},
      async run(cmd) {
        if (cmd.includes('ping -n -S')) return 'reply';
        assert.match(cmd, /nc -z -G 3 -s 192\.0\.2\.2 192\.0\.2\.6 443/);
        return 'connected';
      },
    }),
  );
  assert.equal(dirB.status, 'reply');
  assert.equal(dirB.tcp.status, 'connected');

  // Verify collab-store does not block relay list/stop behind a slow relay gateway/discover call.
  const dir = await mkdtemp(path.join(tmpdir(), 'devkit-relay-concurrency-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { createCollabStore } = await import('./collab-store.mjs');
  const gate = Promise.withResolvers();
  const slowLan = {
    async hostRequest() {
      await gate.promise;
      return [];
    },
  };
  const store = await createCollabStore(dir, slowLan);
  t.after(() => store.close());
  const slowCall = store.request('relay', 'gateway', { a: '198.51.100.99' }, { desktopAdmin: true });
  const listResult = await Promise.race([
    store.request('relay', 'list', {}, { desktopAdmin: true }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('list blocked by slow relay request')), 1500)),
  ]);
  assert.deepEqual(listResult, []);
  gate.resolve();
  await slowCall;
});
