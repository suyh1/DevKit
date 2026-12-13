import { fixture as serviceFixture, serviceTest } from '../scripts/service-fixture.mjs';
import assert from 'node:assert/strict';
const { createGatewayDeployment, planGateway } = await serviceFixture('relay');
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const input = { a:'192.0.2.1', networks:['198.51.100.0/24'], mode:'auto' };
const profile = { id:'profile-A', address:input.a, fingerprint:'trusted', mode:'ssh' };
const steps = [{ role:'A', kind:'forward', ip:input.a },{ role:'B',kind:'route',cidr:input.networks[0] }];
async function fixture(t, initial = []) {
  const folder = await mkdtemp(join(tmpdir(),'gateway-deployment-'));
  t.after(() => rm(folder,{recursive:true,force:true}));
  const file = join(folder,'record.json');
  const state = new Set(initial), events = [];
  let hook = () => {};
  const options = {
    interfaces:() => ({ lan:[{address:'192.0.2.42'}] }),
    plan:async () => ({mode:'direct',steps}),
    command:(_platform,op,action) => ({op,action}),
    connect:async (_lan,id) => ({
      platform:'linux', close() {},
      async run({op,action}) {
        assert.equal(id,op.role === 'A' ? profile.id : undefined);
        if (action === 'state' || action === 'owned') return state.has(op.kind) ? 'present' : 'missing';
        events.push([action,op.kind]);
        if (action === 'add') state.add(op.kind);
        await hook(op,action);
        if (action === 'undo') state.delete(op.kind);
      },
    }),
  };
  const open = () => createGatewayDeployment(file,{hostRequest:async () => [profile]},options);
  return { manager:await open(), open, file, state, events, hook:fn => { hook=fn; } };
}

serviceTest('disconnect after a restart preserves pre-existing forwarding and rolls back only the new client route', async t => {
  const f=await fixture(t,['forward']);
  const {id}=f.manager.start(input);
  assert.throws(() => f.manager.start(input),/先取消/);
  assert.equal((await f.manager.settled()).phase,'active');
  const recovered=await f.open();
  assert.throws(() => recovered.cancel('old button'),/已变化/);
  recovered.cancel(id);
  assert.equal((await recovered.settled()).phase,'restored');
  assert.deepEqual(f.events,[['add','route'],['undo','route']]);
  assert.deepEqual([...f.state],['forward']);
});

serviceTest('cancelling during a write waits for it and prevents the next device from changing', async t => {
  const f=await fixture(t), started=Promise.withResolvers(), finish=Promise.withResolvers();
  f.hook(async (_op,action) => { if (action==='add') { started.resolve(); await finish.promise; } });
  const {id}=f.manager.start(input);
  await started.promise;
  f.manager.cancel(id); finish.resolve();
  assert.equal((await f.manager.settled()).phase,'restored');
  assert.deepEqual(f.events,[['add','forward'],['undo','forward']]);
});

serviceTest('a lost reply and failed rollback retain the outstanding change for retry across a restart', async t => {
  const f=await fixture(t);
  f.hook(async (op,action) => { if (op.kind==='route') throw Error(action==='add' ? 'lost reply' : 'offline'); });
  const {id}=f.manager.start(input);
  assert.equal((await f.manager.settled()).phase,'cleanup');
  assert.deepEqual([...f.state],['route']);
  assert.deepEqual(JSON.parse(await readFile(f.file)).pending.map(op => op.kind),['route']);
  f.hook(() => {});
  const recovered=await f.open();
  recovered.cancel(id);
  assert.equal((await recovered.settled()).phase,'restored');
  assert.equal(f.state.size,0);
});

serviceTest('an interrupted deploy starts recovery when reopened and never reapplies the plan', async t => {
  const f=await fixture(t);
  f.manager.start(input); await f.manager.settled();
  const journal=JSON.parse(await readFile(f.file));
  journal.phase='deploying';
  await writeFile(f.file,JSON.stringify(journal));
  assert.equal((await (await f.open()).settled()).phase,'restored');
  assert.deepEqual(f.events,[['add','forward'],['add','route'],['undo','route'],['undo','forward']]);
});

serviceTest('local gateway steps use one elevation and preserve items that were already present', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'gateway-batch-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const calls = [], file = join(folder, 'record.json');
  const manager = await createGatewayDeployment(file, { hostRequest: async () => [profile] }, {
    interfaces: () => ({ lan: [{ address: '192.0.2.42' }] }),
    plan: async () => ({ mode: 'direct', steps: [
      ...steps, { role: 'B', kind: 'route', cidr: '198.18.0.0/16' },
    ] }),
    command: (_platform, op, action) => action + ' ' + op.kind + ' ' + (op.cidr || op.ip),
    connect: async (_lan, id) => ({
      platform: 'linux', batchLocal: !id, close() {},
      async run(script, options) {
        if (id) return 'present';
        calls.push({ script, options });
        if (script.includes('DEVKIT_ADDED')) return 'DEVKIT_ADDED 1';
        return '';
      },
    }),
  });
  const { id } = manager.start(input);
  assert.equal((await manager.settled()).phase, 'active');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].options.privileged);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).pending.map(item => item.cidr), ['198.18.0.0/16']);
  manager.cancel(id);
  assert.equal((await manager.settled()).phase, 'restored');
  assert.equal(calls.length, 2);
  assert.match(calls[1].script, /undo route 198\.18\.0\.0\/16/);
  assert.doesNotMatch(calls[1].script, /undo route 198\.51\.100/);
});

async function tunnelPlan() {
  const fakeLinuxHost = (ip, net) => ({
    platform: 'linux',
    async run(cmd) {
      if (cmd.includes('address show')) return JSON.stringify([{ ifname: 'eth0', addr_info: [{ family: 'inet', scope: 'global', local: ip, prefixlen: 24 }] }]);
      if (cmd.includes('route show')) return JSON.stringify([{ dst: net, dev: 'eth0' }]);
      return JSON.stringify([{ dev: 'eth0', gateway: '198.51.100.1', prefsrc: ip }]);
    },
  });
  return planGateway(
    { a: '192.0.2.1', mode: 'auto', networks: ['192.0.2.0/24'], port: 51821 },
    { A: fakeLinuxHost('192.0.2.1', '192.0.2.0/24'), B: fakeLinuxHost('198.51.100.2', '198.51.100.0/24') },
    () => {},
  );
}

serviceTest('tunnel plan opens A firewall before starting B tunnel on Linux and Windows, and validates port upfront', async t => {
  const f = await fixture(t);
  assert.throws(() => f.manager.start({ ...input, port: 0 }), /UDP 端口/);
  const planned = await tunnelPlan();
  assert.equal(planned.mode, 'tunnel');
  const names = planned.steps.map(s => s.role + ':' + s.kind);
  assert.ok(names.includes('A:firewall'));
  assert.ok(names.indexOf('A:firewall') < names.indexOf('B:tunnel'));
  assert.ok(names.indexOf('A:tunnel') < names.indexOf('B:tunnel'));
});

serviceTest('local client waits for remote gateway before its single batch and unwinds a failed handshake', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'gateway-handshake-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const active = new Set(), batches = [];
  const manager = await createGatewayDeployment(join(folder, 'record.json'), { hostRequest: async () => [profile] }, {
    interfaces: () => ({ lan: [{ address: '198.51.100.2' }] }),
    plan: tunnelPlan,
    command: (_platform, op, action) => op.role === 'A' ? { op, action } : action + ' ' + op.kind,
    connect: async (_lan, id) => ({
      platform: 'linux', batchLocal: !id, close() {},
      async run(script) {
        if (!id) {
          batches.push({ script, gateway: [...active].map(op => op.kind) });
          if (script.includes('state handshake')) throw Error('simulated handshake timeout');
          return '';
        }
        const { op, action } = script;
        if (action === 'add') active.add(op);
        if (action === 'undo') active.delete(op);
        return active.has(op) ? 'present' : 'missing';
      },
    }),
  });
  manager.start(input);
  const result = await manager.settled();
  assert.equal(result.phase, 'restored');
  assert.match(result.message, /simulated handshake timeout/);
  assert.equal(batches.length, 2);
  assert.match(batches[0].script, /add files.*add tunnel.*state handshake/s);
  assert.match(batches[1].script, /undo tunnel.*undo files/s);
  for (const { gateway } of batches) {
    assert.ok(gateway.includes('tunnel') && gateway.includes('nat'), 'A is ready throughout client deployment and cleanup');
  }
  assert.equal(active.size, 0);
});
