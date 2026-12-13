import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openProtocol, protocolDevices } from './protocol-driver-host.mjs';

async function provider(t, source) {
  const root = await mkdtemp(path.join(tmpdir(), 'session-contract-'));
  t.after(() => rm(root, {recursive:true,force:true,maxRetries:3}));
  const module = path.join(root,'driver.mjs');
  await writeFile(module,source);
  let leases=0;
  return {
    list: () => [{id:'fixture',name:'Fixture',platforms:['all'],contributes:{protocols:['sample']}}],
    has: id => id==='fixture', file: () => module, leases: () => leases,
    async withPlugin(id,run) {
      assert.equal(id,'fixture');
      leases++;
      try { return await run(); } finally { leases--; }
    },
  };
}

test('non-network sessions enumerate locally, reject visitors and release their lease on close',async t=>{
  const plugins=await provider(t,`
    import {PassThrough} from 'node:stream';
    export const sessionKind='device', listDevices=()=>['fixture'];
    export const openSession=()=>({ client:new PassThrough() });
  `);
  const host={mode:'sample'};
  await assert.rejects(protocolDevices('unknown',plugins),/不支持/);
  assert.deepEqual(await protocolDevices(host.mode,plugins),['fixture']);
  await assert.rejects(openProtocol(host,{portal:true},plugins),/桌面/);
  await assert.rejects(openProtocol(host,{session:'files'},plugins),/会话类型/);
  assert.equal(plugins.leases(),0);
  const opened=await openProtocol(host,{session:'terminal'},plugins);
  assert.equal(plugins.leases(),1);
  await Promise.all([opened.dispose(),opened.dispose()]);
  assert.equal(plugins.leases(),0);
});

test('file session pins its provider through an unfinished transfer',async t=>{
  const plugins=await provider(t,`
    import {PassThrough} from 'node:stream';
    export const sessionKind='files';
    export const openSession=()=>({client:new PassThrough()});
    export const transferFile=(_,action,input)=>input;
  `);
  const opened=await openProtocol({mode:'sample'},{session:'files'},plugins);
  const task=Promise.withResolvers();
  const transfer=opened.transferFile({},'file-list',task.promise);
  const closing=opened.dispose();
  await new Promise(done=>setImmediate(done));
  assert.equal(plugins.leases(),1);
  task.resolve(['ready']);
  assert.deepEqual(await transfer,['ready']);
  await closing;
  assert.equal(plugins.leases(),0);
});

test('malformed and outdated driver interfaces fail closed and never leak leases',async t=>{
  const plugins=await provider(t,"export const sessionKind='files'");
  await assert.rejects(openProtocol({mode:'sample'},{},plugins),/更新/);
  await assert.rejects(protocolDevices('sample',plugins),/更新/);
  assert.equal(plugins.leases(),0);
});
