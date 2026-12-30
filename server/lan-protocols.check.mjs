import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLanWorkspaces } from './lan-workspaces.mjs';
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

async function fileWorkspace(t, workbench = true) {
  const plugins = await provider(t, `
    import { PassThrough } from 'node:stream';
    import { readFile, writeFile } from 'node:fs/promises';
    export const sessionKind = 'files';
    ${workbench ? 'export const fileWorkbench = true;' : ''}
    export const openSession = () => ({ client: new PassThrough() });
    export async function transferFile(session, action, value, file, control) {
      if (session.busy) throw Error('overlapping driver calls');
      session.busy = true;
      try {
        await new Promise(resolve => setImmediate(resolve));
        if (action === 'file-upload' && value.path === '/slow') {
          control.progress(7);
          control.progress(2);
          control.progress(Infinity);
          control.signal.throwIfAborted();
          return await new Promise((_, reject) => control.signal.addEventListener('abort', () => reject(control.signal.reason), { once: true }));
        }
        if (action === 'file-upload' && typeof file === 'string') session.bytes = await readFile(file);
        if (action === 'file-download' && typeof file === 'string') await writeFile(file, session.bytes, { flag: 'wx' });
        if (action === 'file-list') return { directory: value.path, entries: [] };
        return { action, name: value.name, shared: !!file?.sharedSource };
      } finally { session.busy = false; }
    }
  `);
  const portalAccess = [{ group: 'protocols', slot: 'sample', section: 'lan-hosts', grants: ['terminal', 'files'] }];
  const spec = { ...plugins.list()[0], format: 2, publisher: 'example', logicalId: 'fixture', portalAccess,
    sessionProfiles: [{ slot: 'sample', kind: 'files', port: 5000, fields: [] }] };
  plugins.list = () => [spec];
  const localDirectory = await mkdtemp(path.join(tmpdir(), 'file-workbench-'));
  t.after(() => rm(localDirectory, { recursive: true, force: true, maxRetries: 3 }));
  const lan = await createLanWorkspaces(path.dirname(plugins.file()), undefined, plugins);
  lan.bindProtocolServices({ signalProtocol() {}, registry: () => ({ portalAccess }) });
  t.after(() => lan.close());
  const [host] = await lan.hostRequest('save', { name: 'sample', mode: 'sample', address: 'localhost', port: 5000 });
  return { request: lan.hostRequest, host, localDirectory, plugins };
}

test('opted-in file sessions serialize directory commands and transfer local files in both directions', async t => {
  const { request, host, localDirectory, plugins } = await fileWorkspace(t);
  const { id, workbench } = await request('file-open', host);
  assert.deepEqual(workbench, { preview: false });
  const operations = ['file-mkdir', 'file-rename', 'file-remove'];
  const results = await Promise.all(operations.map(action => request(action, { id, path: '/', name: 'folder', newName: 'next' })));
  assert.deepEqual(results.map(row => row.action), operations);
  const source = '目录清单.txt';
  await writeFile(path.join(localDirectory, source), 'sample');
  const listing = await request('local-list', { id, path: localDirectory });
  assert.deepEqual(listing.entries.map(entry => entry.name), [source]);
  const copy = { id, localDirectory, localName: source, path: '/', name: 'remote.txt' };
  await assert.rejects(request('sftp-upload', { ...copy, localName: '../other' }), /文件名/);
  await assert.rejects(request('sftp-preview', copy), /预演/);
  await assert.rejects(request('sftp-upload', { ...copy, preview: {} }), /预演/);
  const uploaded = await request('sftp-upload', copy);
  assert.deepEqual([uploaded.action, uploaded.name], ['file-upload', 'remote.txt']);
  await request('sftp-download', { ...copy, path: '/remote.txt', localName: 'copy.txt' });
  assert.equal(await readFile(path.join(localDirectory, 'copy.txt'), 'utf8'), 'sample');
  await request('terminal-close', { id });
  assert.equal(plugins.leases(), 0);
  await assert.rejects(request('file-list', { id, path: '/' }), { status: 404 });
});

test('an active file transfer reports monotonic progress and cancellation unblocks queued listings', async t => {
  const { request, host, localDirectory } = await fileWorkspace(t);
  const { id } = await request('file-open', host);
  const copy = { id, localDirectory, localName: 'sample.txt', path: '/slow', transferId: 'transfer' };
  const cancelled = assert.rejects(request('sftp-upload', copy), { name: 'AbortError' });
  await request('file-cancel', { id, transferId: 'another' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual((await request('file-status', { id })).transfer, { id: 'transfer', bytes: 7 });
  await assert.rejects(request('sftp-upload', copy), /正在传输/);
  const refresh = request('file-list', { id, path: '/' });
  await request('file-cancel', copy);
  await cancelled;
  assert.deepEqual(await refresh, { directory: '/', entries: [] });
  assert.equal((await request('file-status', { id })).transfer, undefined);
});

test('shared file workbenches require grants and session ownership and cannot access local paths', async t => {
  const { request, host, localDirectory } = await fileWorkspace(t);
  const web = { token: 'visitor', access: { files: true, terminal: true }, ensureCurrent() {} };
  await assert.rejects(request('file-open', host, undefined, { ...web, access: { terminal: true } }), { status: 403 });
  const { id, workbench } = await request('file-open', host, undefined, web);
  assert.deepEqual(workbench, { preview: false });
  const disk = { id, requireFileWorkbench: true };
  assert.equal((await request('file-status', disk, undefined, web)).closed, false);
  await assert.rejects(request('file-status', disk, undefined, { ...web, token: 'other' }), { status: 404 });
  const target = { id, path: '/', name: 'sample.txt' };
  await assert.rejects(request('file-remove', target, undefined, { ...web, token: 'other' }), { status: 404 });
  await assert.rejects(request('local-list', { id, path: localDirectory }, undefined, web));
  await assert.rejects(request('sftp-upload', { ...target, localDirectory, localName: 'sample.txt' }, undefined, web));
  const result = await request('file-upload', target, { sharedSource: true }, web);
  assert.equal(result.shared, true);
  let active = true;
  const visitor = { ...web, ensureCurrent() { if (!active) throw Error('session expired'); } };
  const listing = request('file-list', target, undefined, web);
  const queued = assert.rejects(request('file-remove', target, undefined, visitor), /session expired/);
  active = false;
  await Promise.all([listing, queued]);
});

test('legacy file drivers retain the basic panel without workbench operations or local access', async t => {
  const { request, host, localDirectory } = await fileWorkspace(t, false);
  const opened = await request('file-open', host);
  assert.equal(opened.workbench, undefined);
  assert.equal((await request('file-status', { id: opened.id })).closed, false);
  await assert.rejects(request('file-status', { id: opened.id, requireFileWorkbench: true }), { status: 403 });
  const target = { id: opened.id, path: '/', name: 'sample.txt', localDirectory, localName: 'sample.txt' };
  assert.deepEqual(await request('file-list', target), { directory: '/', entries: [] });
  await writeFile(path.join(localDirectory, 'sample.txt'), 'round trip');
  await request('file-upload', target, path.join(localDirectory, 'sample.txt'));
  await request('file-download', { ...target, path: '/sample.txt' }, path.join(localDirectory, 'saved.txt'));
  assert.equal(await readFile(path.join(localDirectory, 'saved.txt'), 'utf8'), 'round trip');
  for (const action of ['file-mkdir', 'file-remove', 'file-rename', 'sftp-upload', 'sftp-download'])
    await assert.rejects(request(action, target), /不支持/);
  await assert.rejects(request('file-upload', target, { sharedSource: true }), /不支持/);
  await assert.rejects(request('local-list', { id: opened.id, path: localDirectory }), /不支持/);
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
