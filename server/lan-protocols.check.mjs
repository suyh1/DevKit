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

test('a saved session cannot pass credentials to a replacement publisher',async t=>{
  const plugins=await provider(t,"throw Error('driver should not load')");
  await assert.rejects(openProtocol({mode:'sample',provider:'publisher/original'},{password:'fixture'},plugins),/提供方已变更/);
  assert.equal(plugins.leases(),0);
});

test('profile values are isolated from host credentials, validated and invalidated on identity changes',async t=>{
  const {createLanHostStore}=await import('./lan-host-store.mjs');
  const folder=await mkdtemp(path.join(tmpdir(),'session-profile-'));
  t.after(()=>rm(folder,{recursive:true,force:true,maxRetries:3}));
  const profile={slot:'sample',kind:'files',owner:'sample/provider',login:{user:'visitor'},fields:[
    {key:'length',label:'Length',default:3,min:1,max:5,identity:true}]};
  const store=await createLanHostStore(folder,()=>({sample:profile}));
  const input={mode:'sample',name:'fixture',address:'localhost',port:5000};
  await assert.rejects(store.save({...input,options:{length:6}}),/Length/);
  await assert.rejects(store.save({...input,options:{secret:'fixture'}}),/参数/);
  const [row]=await store.save({...input,password:'fixture'});
  assert.equal(row.options.length,3);
  assert.equal(row.secret,undefined);
  assert.equal(row.hasPassword,true);
  assert.equal(await store.password(store.list()[0]),'fixture');
  const [edited]=await store.save({...input,id:row.id,options:{length:4}});
  assert.equal(edited.hasPassword,false);
  assert.equal(store.list()[0].secret,undefined);
});

test('protocol setup and transfer receive only the provider endpoint and its own transport', async t => {
  const plugins = await provider(t, `
    import { PassThrough } from 'node:stream';
    export const sessionKind = 'files';
    export const openSession = (endpoint, { password }) => ({ client: new PassThrough(), endpoint, password });
    export const transferFile = ({ host, owner, route }) => ({ host, owner, route });
  `);
  const host = { mode: 'sample', address: 'sample', port: 7, options: { retries: 1 },
    secret: 'storage', encryptedKey: 'storage', keyPath: 'storage', modules: {} };
  const opened = await openProtocol(host, { session: 'files', password: 'transient' }, plugins);
  try {
    const endpoint = { address: 'sample', port: 7, user: undefined, mode: 'sample', options: { retries: 1 } };
    assert.deepEqual(opened.endpoint, endpoint);
    assert.equal(opened.password, 'transient');
    assert.notEqual(opened.endpoint.options, host.options);
    const entry = await opened.transferFile({ host, owner: 'private', route: ['internal'] }, 'file-list', {});
    assert.deepEqual(entry, { host: endpoint, owner: undefined, route: undefined });
  } finally { await opened.dispose(); }
  assert.equal(plugins.leases(), 0);
});
