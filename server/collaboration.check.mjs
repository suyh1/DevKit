import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir, stat } from 'node:fs/promises';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { createCollabStore } from './collab-store.mjs';
import { createDirectDirectory } from './direct-transfer.mjs';
import { createTransferLinks } from './transfer-links.mjs';
import { createProjectStore } from './project-store.mjs';
import { createProjectHost } from './project-host.mjs';
import { emptySharingServices } from '../shared/sharing.mjs';

test('long transfer bodies survive migration, stale clients, failed publication and revocation', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'devkit-text-inbox-'));
  const folder = path.join(dir,'collaboration'), file = path.join(folder,'transfer.json');
  await mkdir(folder);
  const id = 'e37bd2c2-1f60-4822-bd30-7c766d9c7fa1', text = '中文🍵\n'.repeat(9000);
  const initial = [{ id, text, kind:'text', size:Buffer.byteLength(text), created:Date.now(), expires:Date.now()+3600000 }];
  await writeFile(file, JSON.stringify(initial));
  await writeFile(path.join(folder,'transfer-text-a37bd2c2-1f60-4822-bd30-7c766d9c7fa1.json'), '"orphan"');
  let store = await createCollabStore(dir);
  t.after(async () => { await store.close(); await rm(dir,{recursive:true,force:true}); });
  const send = (body, password, access) => store.request('transfer','send',{text:body,hours:1,password},access);
  const list = version => store.request('transfer','list',{sync:true,incremental:true,version});
  const before = await list();
  assert.equal(before.items[0].text,text);
  let count = 0;
  await assert.rejects(send('new',undefined,{ authorize() { if (++count === 3) throw Error('revoked'); }}),/revoked/);
  assert.deepEqual(await readdir(folder),['transfer.json']);
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')),initial);
  await send('changed');
  const compact = await list(before.version);
  assert.ok(JSON.stringify(compact).length < 1000);
  assert.equal(compact.items.find(x=>x.id===id).reuseText,true);
  assert.deepEqual(await list(compact.version), {version:compact.version});
  assert.equal((await store.request('transfer','list',{sync:true,version:before.version})).items.find(x=>x.id===id).text,text);
  const body = path.join(folder,'transfer-text-' + id + '.json');
  const stamp = (await stat(body,{bigint:true})).mtimeNs;
  assert.ok((await stat(file)).size<1000);
  const secret = await send(text,'only me');
  const delta = await list(compact.version);
  const locked = delta.items.find(x=>x.id===secret.id);
  assert.equal(locked.locked,true);
  assert.equal(locked.text,undefined);
  assert.equal(locked.reuseText,undefined);
  assert.equal(locked.textDigest,undefined);
  assert.equal((await stat(body,{bigint:true})).mtimeNs,stamp);
  for(let i=0; i<9; i++){await send('small '+i); await list();}
  assert.equal((await list(before.version)).items.find(x=>x.id===id).text,text);
  await store.close();
  store = await createCollabStore(dir);
  assert.equal((await list(compact.version)).items.find(x=>x.id===id).text,text);
  assert.deepEqual(await store.request('transfer','unlock',{id:secret.id,password:'only me'}),{text});
  await store.request('transfer','remove',{id});
  await assert.rejects(stat(body),{code:'ENOENT'});
  await store.close();
  const secured = path.join(folder,'transfer-text-'+secret.id+'.json');
  await writeFile(secured,JSON.stringify(text.replace('中文','变更')));
  store = await createCollabStore(dir,{},{},{lazy:true});
  await assert.rejects(list());
  await writeFile(secured,JSON.stringify(text));
  assert.equal((await list()).items.find(x=>x.id===secret.id).locked,true);
});

test('quick links isolate ports and clients while serving the desktop inbox without the portal', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'devkit-quick-links-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const dist = path.join(directory, 'dist');
  await mkdir(path.join(dist, '.vite'), { recursive: true });
  await writeFile(path.join(dist, '.vite/manifest.json'), JSON.stringify({ 'transfer.html': { file: 'transfer.js' } }));
  await writeFile(path.join(dist, 'transfer.html'), 'quick page');
  await writeFile(path.join(dist, 'transfer.js'), 'quick script');
  let store = await createCollabStore(directory);
  let links = await createTransferLinks(directory, dist, store);
  t.after(async () => { await links.close(); await store.close(); });
  assert.deepEqual(links.status(), []);
  const sockets = await Promise.all(Array.from({ length: 4 }, async () => {
    const socket = net.createServer();
    await new Promise(resolve => socket.listen(0, '0.0.0.0', resolve));
    return socket;
  }));
  const ports = sockets.map(socket => socket.address().port);
  const busy = sockets.pop();
  t.after(() => new Promise(resolve => busy.close(resolve)));
  await Promise.all(sockets.map(socket => new Promise(resolve => socket.close(resolve))));
  const [portA, portB, unused, occupied] = ports;
  await links.close();
  // Model a pre-upgrade installation. Saving another port must preserve its existing access mode.
  await writeFile(path.join(directory, 'sharing', 'transfer-links.json'), JSON.stringify([{ port: portB, token: randomBytes(24).toString('hex') }]));
  const theme={id:'test',provider:'ignored',revision:'not-public',name:'示例',tokensVersion:1,light:{},dark:{},surfaces:['portal','transfer'],sharedWith:['portal']};
  links = await createTransferLinks(directory, dist, store,{snapshot:()=>({extensions:[theme]})});
  for (const invalid of [[0], [65536], [1.5], [portA, portA]]) await assert.rejects(links.save(invalid), { status: 400 });
  const configured = await links.save({ ports: [portA, portB], shorten: [] });
  const [a, b] = configured.map(link => {
    const url = new URL(link.addresses[0]);
    url.hostname = '127.0.0.1';
    return url;
  });
  const client = async url => {
    const page = await fetch(url);
    assert.equal(await page.text(), 'quick page');
    return page.headers.get('set-cookie').split(';')[0];
  };
  const alice = await client(a), bob = await client(b), eve = await client(a);
  const fetchThemes=(cookie,origin=a.origin)=>fetch(new URL('api/transfer/themes',a),{method:'POST',headers:{cookie,origin}});
  assert.equal((await fetchThemes('')).status,401);
  assert.equal((await fetchThemes(alice,b.origin)).status,403);
  assert.deepEqual(await (await fetchThemes(alice)).json(),[]);
  theme.sharedWith=['transfer'];
  const published=await (await fetchThemes(alice)).json();
  assert.equal(published.length,1);
  assert.deepEqual(published[0].surfaces,['transfer']);
  assert.equal(published[0].revision,undefined);
  theme.sharedWith=[];
  assert.deepEqual(await (await fetchThemes(alice)).json(),[]);
  assert.equal(configured[0].addresses[0], new URL(configured[0].addresses[0]).origin);
  assert.equal(a.pathname, '/');
  assert.match(b.pathname, /^\/t\/[a-f0-9]{48}\/$/);
  const post = (url, cookie, action, input = {}, origin = url.origin) => fetch(new URL('api/transfer/' + action, url), {
    method: 'POST', headers: { cookie, origin, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  const ok = async (...args) => {
    const res = await post(...args);
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    return data;
  };
  assert.equal((await fetch(new URL('transfer.js', a))).status, 200);
  for (const route of ['/api/sharing/session', 'portal.html', 'api/projects/state', 'api/whiteboard/list'])
    assert.equal((await fetch(new URL(route, a), { headers: { cookie: alice } })).status, 404);
  assert.equal((await fetch(new URL(a.pathname, b.origin))).status, 404);
  assert.equal((await post(a, '', 'list')).status, 401);
  assert.equal((await post(a, alice, 'send', { text: 'blocked', hours: 1 }, b.origin)).status, 403);
  const binary = await ok(a, alice, 'begin', { name: 'data.bin', size: 3, hours: 1, binary: true });
  assert.equal(binary.binary, true);
  const sendBytes = (cookie, offset, body, origin = a.origin) => fetch(new URL('api/transfer/part', a), {
    method: 'POST', headers: { cookie, origin, 'Content-Type': 'application/octet-stream',
      'X-DevKit-Upload': binary.id, 'X-DevKit-Offset': String(offset) }, body,
  });
  assert.equal((await sendBytes(eve, 0, 'x')).status, 404);
  assert.equal((await sendBytes(alice, 0, 'x', b.origin)).status, 403);
  assert.equal((await sendBytes(alice, -1, 'x')).status, 400);
  assert.equal((await sendBytes(alice, 0, Buffer.alloc(1024 * 1024 + 1))).status, 413);
  assert.deepEqual(await (await sendBytes(alice, 0, 'abc')).json(), { offset: 3 });
  await ok(a, alice, 'cancel', { id: binary.id });
  const { id, publisherKey } = await ok(a, alice, 'send', { text: 'secret', hours: 1, password: 'pickup', rememberPickup: true });
  const proof = { id, key: publisherKey };
  assert.equal((await ok(a, alice, 'recall', proof)).password === 'pickup', true);
  assert.equal((await post(a, alice, 'recall', { id, key: randomBytes(32).toString('hex') })).status, 403);
  assert.equal((await post(a, eve, 'recall', proof)).status, 403);
  const inbox = await ok(b, bob, 'list');
  assert.equal(inbox.some(row => row.protection || row.publisherKey || row.password), false);
  const index = await readFile(path.join(directory, 'collaboration', 'transfer.json'), 'utf8');
  assert.equal(index.includes(publisherKey) || index.includes('"pickup"'), false);
  assert.equal((await store.request('transfer', 'list'))[0].id, id);
  assert.equal((await ok(b, bob, 'list'))[0].text, undefined);
  assert.equal((await post(b, bob, 'unlock', { id, password: 'wrong' })).status, 403);
  assert.deepEqual(await ok(b, bob, 'unlock', { id, password: 'pickup' }), { text: 'secret' });
  assert.equal((await post(a, alice, 'remove', { id })).status, 403);
  const direct = await ok(a, alice, 'publish', { name: 'direct', size: 8, hours: 1, password: 'pickup' });
  assert.equal((await post(a, eve, 'remove', direct)).status, 403);
  assert.equal((await post(b, bob, 'remove', direct)).status, 403);
  assert.equal((await post(a, alice, 'remove', direct)).status, 200);
  for (const action of ['links-save', 'links-get', 'sweep']) assert.equal((await post(a, alice, action)).status, 404);
  await assert.rejects(links.save({ ports: [portB, unused, occupied], shorten: [portB] }), /已被占用/);
  assert.deepEqual(links.status(), configured);
  assert.equal((await fetch(b.origin)).status, 404);
  await assert.rejects(fetch('http://127.0.0.1:' + unused));
  assert.equal((await ok(a, alice, 'list')).length, 1);
  await links.close();
  await store.close();
  store = await createCollabStore(directory);
  links = await createTransferLinks(directory, dist, store);
  assert.deepEqual(links.status(), configured);
  assert.equal((await ok(a, alice, 'recall', proof)).password === 'pickup', true);
  assert.equal((await ok(b, await client(b), 'list'))[0].id, id);
  await links.save({ ports: [portA, portB], shorten: [portB] });
  assert.equal(links.status()[1].short, true);
  assert.equal((await ok(new URL(b.origin), await client(b.origin), 'list'))[0].id, id);
  assert.equal((await ok(b, bob, 'list'))[0].id, id);
  await links.close();
  links = await createTransferLinks(directory, dist, store);
  assert.equal((await fetch(b.origin)).status, 200);
  assert.equal((await fetch(b)).status, 200);
  await links.save([portB]);
  await assert.rejects(fetch(a));
  await links.save([portA]);
  assert.equal(await (await fetch(a)).text(), 'quick page');
  await links.save([portB]);
  assert.equal((await fetch(b)).status, 404);
  assert.equal((await fetch(b.origin)).status, 200);
  await links.save([]);
  await assert.rejects(fetch(b));
});

test('shared web portal exposes read-only configured transfer quick links to authorized visitors', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'devkit-portal-links-'));
  const dist = path.join(directory, 'dist');
  await mkdir(path.join(dist, '.vite'), { recursive: true });
  await writeFile(path.join(dist, '.vite', 'manifest.json'), JSON.stringify({
    'portal.html': { file: 'portal.js' },
    'transfer.html': { file: 'transfer.js' },
  }));
  await writeFile(path.join(dist, 'portal.html'), 'portal');
  await writeFile(path.join(dist, 'portal.js'), '');
  await writeFile(path.join(dist, 'transfer.html'), 'quick');
  await writeFile(path.join(dist, 'transfer.js'), '');
  const projectStore = await createProjectStore(directory);
  const collab = await createCollabStore(directory);
  const links = await createTransferLinks(directory, dist, collab);
  const host = await createProjectHost(projectStore, dist, { collab: () => collab, transferLinks: () => links });
  const probeSock = net.createServer();
  await new Promise(resolve => probeSock.listen(0, '0.0.0.0', resolve));
  const quickPort = probeSock.address().port;
  await new Promise(resolve => probeSock.close(resolve));
  const portalSock = net.createServer();
  await new Promise(resolve => portalSock.listen(0, '127.0.0.1', resolve));
  const portalPort = portalSock.address().port;
  await new Promise(resolve => portalSock.close(resolve));
  t.after(async () => {
    await host.stop();
    await links.close();
    await collab.close();
    await projectStore.close();
    await rm(directory, { recursive: true, force: true });
  });
  await links.save([quickPort]);
  const services = emptySharingServices();
  services.transfer = { enabled: true, edit: false };
  const started = await host.start({ host: '127.0.0.1', port: portalPort, password: 'portal-password', services });
  const origin = `http://127.0.0.1:${started.port}`;
  // Unauthenticated rejected
  const anon = await fetch(`${origin}/api/transfer/links-get`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(anon.status, 401);
  // Login as read-only transfer visitor
  const login = await fetch(`${origin}/api/projects/login`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'portal-password' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(origin + '/api/transfer/part', { method: 'POST', headers: {
    cookie, origin, 'Content-Type': 'application/octet-stream' }, body: 'abc' })).status, 403);
  // Can view desktop-configured quick links
  const res = await fetch(`${origin}/api/transfer/links-get`, {
    method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(res.status, 200);
  const list = await res.json();
  assert.equal(list.length, 1);
  assert.equal(list[0].port, quickPort);
  assert.ok(list[0].addresses.length > 0);
  // Remote visitors still cannot modify host ports
  const saveAttempt = await fetch(`${origin}/api/transfer/links-save`, {
    method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ ports: [] }),
  });
  assert.ok([403, 404].includes(saveAttempt.status));
});

test('upload queues preserve offsets, ownership, authorization, resume and digest checks', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'devkit-transfer-parts-'));
  const store = await createCollabStore(directory);
  t.after(async () => { await store.close(); await rm(directory, { recursive: true, force: true }); });
  const owner = { owner: 'owner' };
  const send = (action, input, access = owner) => store.request('transfer', action, input, access);
  const options = { name: 'part.bin', size: 6, hours: 1, binary: true, resumeToken: randomBytes(32).toString('hex'),
    sha256: createHash('sha256').update('abcdef').digest('hex') };
  const { id } = await send('begin', options);
  const other = await send('begin', { ...options, resumeToken: randomBytes(32).toString('hex') });
  const part = { id, offset: 0, data: new Uint8Array(Buffer.from('abc')) };
  await assert.rejects(send('part', part, { ...owner, authorize() { throw new Error('revoked'); } }), /revoked/);
  await assert.rejects(send('part', part, { owner: 'other' }), /上传已结束/);
  await assert.rejects(send('part', { ...part, data: Uint8Array.of() }), /无效/);
  await Promise.all([send('part', part), send('part', { ...part, id: other.id })]);
  assert.equal((await send('begin', options)).offset, 3);
  await assert.rejects(send('part', part), /位置/);
  await Promise.all([send('part', { id, offset: 3, data: Buffer.from('def').toString('base64') }),
    send('part', { id: other.id, offset: 3, data: Buffer.from('abc') }), send('finish', { id })]);
  assert.equal((await send('begin', options)).complete, true);
  await assert.rejects(send('finish', { id: other.id }), /SHA-256/);
  assert.deepEqual((await send('list', {})).map(item => item.id), [id]);
});
