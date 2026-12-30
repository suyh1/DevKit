import { prepareProjectConfigs } from './project-configs.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, mkdtemp, readFile, realpath, rm, rmdir, symlink, unlink, writeFile } from 'node:fs/promises';
import { createFileShares } from './file-shares.mjs';
import { hostDisk } from './host-disk.mjs';
import { Readable, Writable } from 'node:stream';
import { browseFileShare, sharedSource } from './file-share-browser.mjs';

async function fixture(work, parent = tmpdir()) {
  const temp = await realpath(parent);
  const root = await mkdtemp(path.join(temp, 'devkit-planning-sharing-'));
  try { await work(root); }
  finally {
    assert.equal(path.dirname(root), temp);
    assert.ok(path.basename(root).startsWith('devkit-planning-sharing-'));
    await rm(root, { recursive: true, force: true });
  }
}
async function bind() {
  const server = http.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return { port, close: () => new Promise(resolve => server.close(resolve)) };
}
async function freePort() {
  const server = await bind();
  await server.close();
  return server.port;
}
function zipContents(bytes) {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0);
  let offset = bytes.readUInt32LE(end + 16);
  const entries = new Map();
  while (offset < end) {
    assert.equal(bytes.readUInt32LE(offset), 0x02014b50);
    const length = bytes.readUInt16LE(offset + 28);
    const local = bytes.readUInt32LE(offset + 42);
    const data = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    assert.equal(bytes.readUInt16LE(local + 8), 0);
    entries.set(bytes.toString('utf8', offset + 46, offset + 46 + length), bytes.toString('utf8', data, data + bytes.readUInt32LE(offset + 20)));
    offset += 46 + length + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  }
  return entries;
}

test('file shares persist independently, scope browsing and stream valid folder ZIPs', async () => fixture(async root => {
  const files = path.join(root, '资料'), outside = path.join(root, 'private'), configs = path.join(files, 'configs');
  await mkdir(path.join(files, '空目录'), { recursive: true });
  await mkdir(configs);
  await mkdir(outside);
  await writeFile(path.join(files, '报告 #1.txt'), 'shared document');
  await writeFile(path.join(outside, 'secret.txt'), 'private document');
  await writeFile(path.join(configs, 'private.txt'), 'configuration');
  await symlink(outside, path.join(files, 'outside-link'), process.platform === 'win32' ? 'junction' : 'dir');
  let shares = await createFileShares(configs);
  const occupied = await bind();
  try {
    const value = { name: '共享资料', paths: [files, path.join(files, '报告 #1.txt')], enabled: true, published: true, port: await freePort() };
    const result = await shares.request('save', { revision: 0, value });
    const first = result.shares[0], [link] = first.links;
    const second = (await shares.request('save', { revision: result.revision, value: { ...value, name: '另一个共享', port: await freePort(), published: false } })).shares[1];
    assert.equal((await fetch(new URL('/', link))).status, 404);
    assert.match(await (await fetch(link)).text(), /共享资料/);
    assert.match(await (await fetch(link)).text(), /id="root-0"/);
    const listing = await (await fetch(link + '0/')).text();
    assert.match(listing, /#root-0">共享资料<\/a>/);
    assert.match(listing, /报告 #1\.txt/);
    assert.doesNotMatch(listing, /不限本页或筛选结果/);
    assert.match(listing, /只读下载/);
    assert.match(listing, /class="item-type">TXT</);
    assert.match(listing, /class="item-size">15 B</);
    assert.ok(!listing.includes(files));
    const hidden = await fetch(link + '0/removed', { headers: { accept: 'text/html' } });
    assert.equal(hidden.status, 404);
    assert.match(await hidden.text(), /返回共享清单/);
    const invalid = await fetch(new URL('/s/expired/', link), { headers: { accept: 'text/html' } });
    assert.equal(invalid.status, 404);
    assert.ok(!(await invalid.text()).includes(new URL(link).pathname));
    assert.doesNotMatch(listing, /outside-link|configs/);
    const unmatched = await (await fetch(link + '0/?q=absent')).text();
    assert.match(unmatched, /没有与“absent”匹配/);
    assert.match(unmatched, /包含整个文件夹，不限本页或筛选结果/);
    const clearFilter = unmatched.match(/<a href="([^"]+)">清除筛选<\/a>/)[1];
    assert.equal(await (await fetch(new URL(clearFilter, link))).text(), listing);
    const empty = await (await fetch(link + '0/' + encodeURIComponent('空目录') + '/?q=absent')).text();
    assert.match(empty, /没有可显示的文件/);
    assert.doesNotMatch(empty, /清除筛选/);
    const parent = await (await fetch(link + '0/' + encodeURIComponent('空目录') + '/?parentQuery=ab&parentPage=3')).text();
    assert.match(parent,/q=ab&amp;page=3#folder-/);
    assert.match(await (await fetch(link+'0/?q='+encodeURIComponent('空'))).text(),/parentQuery=.*&amp;parentPage=1/);
    const attachment = await fetch(link + '0/' + encodeURIComponent('报告 #1.txt'));
    assert.match(attachment.headers.get('content-disposition'), /^attachment/);
    assert.equal(await attachment.text(), 'shared document');
    assert.equal(await (await fetch(link + '1')).text(), 'shared document');
    assert.equal((await fetch(link + '0/outside-link/secret.txt')).status, 404);
    assert.equal((await fetch(link + '0/configs/private.txt')).status, 404);
    const zip = await fetch(link + '0/?zip=1');
    assert.equal(zip.headers.get('content-type'), 'application/zip');
    assert.deepEqual(zipContents(Buffer.from(await zip.arrayBuffer())), new Map([
      ['资料/', ''], ['资料/空目录/', ''], ['资料/报告 #1.txt', 'shared document'],
    ]));
    const replaced = path.join(files, '报告 #1.txt');
    await unlink(replaced);
    await mkdir(replaced);
    assert.equal((await fetch(link + '1/?zip=1')).status, 404);
    await rmdir(replaced);
    await writeFile(replaced, 'shared document');
    const preview = (changes) => ({id:first.id,revision:shares.get().revision,value:{...value,...changes}});
    const renamed = preview({ name:'新标题' });
    const originalRoots = shares.sftpRoots();
    const impact = await shares.request('preview',renamed);
    assert.equal(impact.rotates,false);
    assert.equal(impact.running,true);
    assert.equal(shares.get().revision,renamed.revision);
    const same = await shares.request('save',{...renamed,reviewedRoots:impact.roots});
    assert.deepEqual(same.shares[0].links,first.links);
    assert.deepEqual(shares.sftpRoots().map(item=>item.id),originalRoots.map(item=>item.id));
    assert.match(await (await fetch(link)).text(), /新标题/);
    const narrowed=preview({paths:[files]});
    const delta=await shares.request('preview',narrowed);
    assert.equal(delta.rotates,true);
    assert.equal(delta.removed.length,1);
    await assert.rejects(shares.request('save',{...narrowed,reviewedRoots:impact.roots}),/核对/);
    assert.equal((await fetch(link)).status,200);
    const revision = shares.get().revision;
    await assert.rejects(shares.request('save', { revision, id: first.id, value: { ...value, port: occupied.port } }), /已被占用/);
    assert.equal(shares.get().revision, revision);
    assert.equal((await fetch(link)).status, 200);
    const updated=await shares.request('save',{...narrowed,reviewedRoots:delta.roots});
    assert.equal((await fetch(link)).status,404);
    assert.equal((await fetch(updated.shares[0].links[0])).status,200);
    await shares.request('toggle', { id: first.id, revision:updated.revision, enabled: false });
    assert.equal((await fetch(second.links[0])).status, 200);
    await assert.rejects(fetch(link));
    await shares.close();
    shares = await createFileShares(configs);
    assert.deepEqual(shares.get().shares.map(share => share.running), [false, true]);
    assert.equal((await fetch(second.links[0])).status, 200);
  } finally {
    await shares.close();
    await occupied.close();
  }
}));

test('SFTP portal reads only live published roots with both grants and streams only the selected file', async () => fixture(async root => {
  const { createProjectStore } = await import('./project-store.mjs');
  const { emptySharingServices } = await import('../shared/sharing.mjs');
  const { createProjectHost } = await import('./project-host.mjs');
  const dist = path.join(root, 'dist'), files = path.join(root, '资料'), configs = path.join(files, 'configs');
  await mkdir(path.join(dist, '.vite'), { recursive: true });
  await writeFile(path.join(dist, 'portal.html'), 'portal');
  await writeFile(path.join(dist, '.vite/manifest.json'), JSON.stringify({ 'portal.html': { file: 'portal.html' } }));
  await mkdir(path.join(files, '子目录'), { recursive: true });
  const single = path.join(files, '子目录', '报告 #1.txt');
  await writeFile(single, 'selected bytes');
  await writeFile(path.join(root, 'private.txt'), 'not shared');
  await symlink(root, path.join(files, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  const store = await createProjectStore(configs);
  const shares = await createFileShares(configs);
  const uploads = [];
  const lan = {
    release() {},
    async hostRequest(action, input, file, web) {
      assert.equal(action, 'file-upload');
      assert.ok(web.token);
      web.ensureCurrent();
      assert.ok(file.sharedSource);
      const chunks = [];
      for await (const chunk of file.input.iterator({ destroyOnReturn: false })) chunks.push(chunk);
      uploads.push([input.id, input.path, file.name, Buffer.concat(chunks).toString()]);
      return { name: file.name };
    },
  };
  const host = await createProjectHost(store, dist, { fileShares: () => shares, lan: () => lan });
  const port = await freePort(), origin = 'http://127.0.0.1:' + port;
  const password = 'sftp-test-only';
  let cookie;
  const post = (route, input = {}) => fetch(origin + '/api/' + route, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie || '' },
    body: JSON.stringify(input),
  });
  async function start(enabled, terminal, files) {
    const services = emptySharingServices();
    services["file-shares"].enabled = enabled;
    Object.assign(services["lan-hosts"], { enabled: true, terminal, files });
    await host.start({ host: "127.0.0.1", port, password, services });
    const login = await post('projects/login', { password });
    cookie = login.headers.get('set-cookie').split(';')[0];
  }
  try {
    const value = { name: '公开资料', paths: [files, single], enabled: true, published: true, port: await freePort() };
    const state = await shares.request('save', { value, revision: 0 });
    await shares.request('save', { revision: 1, value: { ...value, name: '未发布', paths: [root], published: false, port: await freePort() } });
    await start(false, true, true);
    assert.equal((await post('file-shares/sftp-roots')).status, 404);
    await start(true, false, true);
    assert.equal((await post('file-shares/sftp-roots')).status, 403);
    await start(true, true, false);
    assert.equal((await post('file-shares/sftp-upload')).status, 403);
    await start(true, true, true);
    const roots = await (await post('file-shares/sftp-roots')).json();
    assert.deepEqual(roots.map(item => item.label), ['资料', '报告 #1.txt']);
    assert.ok(!JSON.stringify(roots).includes(root));
    const list = (source, id = roots[0].id) => post('file-shares/sftp-list', { source, root: id });
    assert.deepEqual((await (await list('/')).json()).map(item => item.name), ['子目录']);
    assert.deepEqual((await (await list('/', roots[1].id)).json()).map(item => item.name), ['报告 #1.txt']);
    const source = '/子目录/报告 #1.txt';
    const upload = (source, id = roots[0].id) => post('file-shares/sftp-upload', {
      id: 'owned-session', root: id, source, path: '/target', name: 'new.txt', transferId: 'transfer',
    });
    for (const path of ['/../private.txt', '/link/private.txt', '/configs/sharing/file-shares.json', '/子目录/../configs', 'C:\\private']) {
      assert.equal((await list(path)).status, 404);
      assert.equal((await upload(path)).status, 404);
    }
    assert.equal((await upload('/private.txt', roots[1].id)).status, 404);
    assert.equal((await upload(source)).status, 200);
    assert.deepEqual(uploads, [['owned-session', '/target', 'new.txt', 'selected bytes']]);
    const id = state.shares[0].id;
    await shares.request('save', { revision: 2, id, value: { ...value, paths: [single] } });
    assert.equal((await upload(source)).status, 404);
    const [current] = await (await post('file-shares/sftp-roots')).json();
    assert.equal((await upload('/报告 #1.txt', current.id)).status, 200);
    await shares.request('toggle', { revision: 3, id, enabled: false });
    assert.equal((await list('/', current.id)).status, 404);
    assert.deepEqual(await (await post('file-shares/sftp-roots')).json(), []);
    assert.equal(uploads.length, 2);
  } finally {
    await host.stop();
    await shares.close();
    await store.close();
  }
}));

test('directory page cache refreshes names and filters when the directory changes', async () => fixture(async root => {
  const folder = path.join(root, 'public');
  await mkdir(folder);
  await Promise.all(Array.from({ length: 105 }, (_, i) => writeFile(path.join(folder, 'item-' + i), 'x')));
  const shares = await createFileShares(path.join(root, 'configs'));
  try {
    const state = await shares.request('save', { revision: 0, value: {
      name: '分页', paths: [folder], enabled: true, published: true, port: await freePort(),
    } });
    const url = state.shares[0].links[0] + '0/';
    const load = async query => (await fetch(url + query)).text();
    assert.doesNotMatch(await load(''), /item-104/);
    const secondPage = await load('?page=2');
    assert.match(secondPage, /item-104/);
    assert.match(secondPage, /包含整个文件夹，不限本页或筛选结果/);
    assert.match(await load('?q=104'), /item-104/);
    await unlink(path.join(folder, 'item-104'));
    await writeFile(path.join(folder, 'updated-104'), 'y');
    const next = await load('?q=104');
    assert.match(next, /updated-104/);
    assert.doesNotMatch(next, /item-104/);
    assert.equal((await fetch(url + 'item-104')).status, 404);
  } finally { await shares.close(); }
}));

test('directory browsing reuses compact listings independently of ZIP limits and bounds long-name retention', t => fixture(async root => {
  const folders = ['cached', 'large', 'oversize'].map(name => path.join(root, name));
  for (const folder of folders) await mkdir(folder);
  const shares = await createFileShares(path.join(root, 'configs'));
  const original = fs.readdir;
  let scans = 0, excludedChecks = 0;
  const mock = t.mock.method(fs, 'readdir', async (dir, options) => {
    if (!folders.includes(dir)) return original(dir, options);
    scans++;
    const count = dir === folders[0] ? 25_000 : dir === folders[1] ? 25_001 : 40_000;
    const suffix = dir === folders[2] ? 'a'.repeat(230) : '';
    // Keep simultaneous HTTP requests in the same enumeration.
    await new Promise(resolve => setTimeout(resolve, 100));
    return Array.from({length: count}, (_, index) => {
      const n = count - index;
      return { name: (n <= 102 ? 'hit-' : 'other-') + n + suffix, isFile: () => true,
        isDirectory() { if (n > 102) excludedChecks++; return false; } };
    });
  });
  syncBuiltinESMExports();
  try {
    const state = await shares.request('save', { revision: 0, value: {
      name: '目录', paths: folders, enabled: true, published: true, port: await freePort(),
    } });
    const read = async query => {
      const response = await fetch(state.shares[0].links[0] + query);
      assert.equal(response.status, 200);
      return response.text();
    };
    const [first, second] = await Promise.all([read('1/?q=hit-'), read('1/?q=HIT-&page=2')]);
    assert.equal(scans, 1);
    assert.equal(excludedChecks, 25_001 - 102, 'non-matching rows are inspected only for admission');
    assert.match(first, /hit-100/);
    assert.doesNotMatch(first, /hit-101/);
    assert.match(second, /hit-101/);
    assert.match(await read('1/?page=251'), /other-25001/);
    assert.equal(scans, 1, 'regular pagination shares the filtered scan even above the ZIP limit');
    assert.match(await read('0/?q=hit-'), /hit-100/);
    assert.match(await read('0/?page=250'), /other-25000/);
    assert.equal(scans, 2, 'the boundary-sized directory remains cached');
    assert.match(await read('2/?q=hit-'), /hit-100/);
    assert.match(await read('2/?q=hit-&page=2'), /hit-101/);
    assert.equal(scans, 4, 'a listing over the memory budget is not retained');
    assert.match(await read('1/?page=251'), /other-25001/);
    assert.equal(scans, 4, 'an oversize listing does not evict other listings');
    assert.equal((await fetch(state.shares[0].links[0] + '1/?zip=1')).status, 413);
    const zipLink = second.match(/class="primary" href="([^"]+)"/)[1].replaceAll('&amp;', '&');
    const busy = await fetch(new URL(zipLink, state.shares[0].links[0]), { headers: { accept: 'text/html' } });
    assert.equal(busy.status, 413);
    const resume = (await busy.text()).match(/href="([^"]+)">返回目录/)[1].replaceAll('&amp;', '&');
    assert.match(resume, /1\/\?q=HIT-&page=2$/);
    assert.match(await (await fetch(new URL(resume, state.shares[0].links[0]))).text(), /hit-101/);
  } finally {
    mock.mock.restore(); syncBuiltinESMExports();
    await shares.close();
  }
}));

async function diskFixture(run) {
  return fixture(async root => {
    const directory = path.join(root, 'configs'), files = path.join(root, 'site');
    await mkdir(directory);
    await mkdir(files);
    const shares = await createFileShares(directory);
    const events = [];
    const call = (operation, data, extra = {}) => hostDisk({
      section: operation.startsWith('manage-') ? 'file-shares' : 'lan-hosts', operation, directory,
      services: { 'lan-hosts': { enabled: true, terminal: true, files: true }, 'file-shares': { enabled: true } },
      signal: new AbortController().signal, remoteAdmin: true, ensureCurrentSession() {},
      read: () => ({ id: 'file-session', ...data }), shares: () => shares, audit: result => events.push(result),
      request(action, payload) {
        assert.equal(action, 'file-status');
        assert.equal(payload.id, 'file-session');
        assert.equal(payload.requireFileWorkbench, true);
        return { closed: false };
      },
      ...extra,
    });
    await run({ root, directory, files, call, shares, events });
  // Windows and macOS put tmpdir under protected AppData and /private/var.
  }, ['win32', 'darwin'].includes(process.platform) ? process.cwd() : tmpdir());
}

test('共享主机磁盘仅接受显式完整管理和对应栏目权限，拒绝失效会话、越权、链接和系统路径', async () => {
  await diskFixture(async ({ root, files, directory, call, events }) => {
    for (const operation of ['host-list', 'host-upload', 'manage-get', 'manage-save']) {
      for (const remoteAdmin of [false, undefined, 'true']) {
        await assert.rejects(call(operation, {}, { remoteAdmin, read: () => assert.fail() }), { status: 403 });
      }
    }
    assert.deepEqual([...new Set(events)], ['denied']);
    for (const permission of ['enabled', 'terminal', 'files']) {
      await assert.rejects(call('host-list', { path: files }, {
        services: { 'lan-hosts': { enabled: true, terminal: true, files: true, [permission]: false } },
      }), { status: 403 });
    }
    await assert.rejects(call('manage-get', {}, { services: {} }), { status: 403 });
    await assert.rejects(call('host-list', { path: files }, { request: () => ({ closed: true }) }), { status: 410 });
    await assert.rejects(call('host-list', { path: files }, { request: () => { throw Object.assign(Error(), { status: 404 }); } }), { status: 404 });
    await writeFile(path.join(directory, 'password'), 'private');
    await fs.link(path.join(directory, 'password'), path.join(files, 'hard'));
    await symlink(directory, path.join(files, 'link'), 'junction');
    await writeFile(path.join(files, 'readable'), 'content');
    const result = await call('host-list', { path: files });
    assert.equal(result.hidden, 2);
    assert.deepEqual(result.entries.map(item => item.name), ['readable']);
    for (const target of [directory, path.join(files, 'link'), path.join(files, 'hard'),
      process.platform === 'win32' ? 'C:\\Windows' : '/etc']) {
      await assert.rejects(call('host-list', { path: target }), { status: 403 });
    }
    await assert.rejects(call('host-list', { path: files + '/../configs' }), { status: 400 });
    await assert.rejects(call('host-remove', { path: root, name: 'site', confirmed: true }), { status: 403 });
    assert.equal(await readFile(path.join(files, 'readable'), 'utf8'), 'content');
    assert.equal(await readFile(path.join(directory, 'password'), 'utf8'), 'private');
    await assert.rejects(call('host-mkdir', { path: files, name: '../bad' }), { status: 400 });
    const folder = await call('host-mkdir', { path: files, name: 'folder' });
    await call('host-rename', { path: files, name: 'folder', newName: 'new', confirmed: true });
    assert.equal(folder, path.join(files, 'folder'));
    await assert.rejects(call('host-remove', { path: files, name: 'new' }), { status: 400 });
    await call('host-remove', { path: files, name: 'new', confirmed: true });
    assert.equal(events.at(-1), 'ok');
  });
});

test('共享主机磁盘和共享管理仅使用已验证权限，不以访客名或请求中的口令设置判定', async () => {
  await diskFixture(async ({ files, call }) => {
    const input = { path: files, passwordRemoteAdmin: true, remoteAdmin: true };
    for (const operation of ['host-list', 'manage-get']) {
      await assert.rejects(call(operation, input, { visitor: 'operator', remoteAdmin: false }), { status: 403 });
      await assert.rejects(call(operation, input, { visitor: '', remoteAdmin: false }), { status: 403 });
      const result = await call(operation, { path: files }, { visitor: '', remoteAdmin: true });
      assert.deepEqual(result[operation === 'host-list' ? 'entries' : 'shares'], []);
    }
  });
});

test('共享主机磁盘的硬链接不在列表和 ZIP 中出现，其他文件仍可正常下载', async () => {
  await diskFixture(async ({ files, directory }) => {
    const base = '/demo/';
    const request = { method: 'GET' };
    const share = { name: '示例', roots: [{ path: files, directory: true, label: 'site' }], signal: new AbortController().signal };
    await writeFile(path.join(files, 'normal.txt'), 'normal');
    await writeFile(path.join(directory, 'secret'), 'private');
    async function read(relative) {
      const chunks = [];
      const response = new Writable({ emitClose: false, write(chunk, _, done) { chunks.push(chunk); done(); } });
      response.setHeader = () => {};
      const url = new URL(base + '0/' + relative, 'http://example.invalid');
      await browseFileShare(share, { request, response, url, base, protectedRoot: directory });
      return Buffer.concat(chunks);
    }
    await fs.link(path.join(directory, 'secret'), path.join(files, 'hidden.txt'));
    for (const guarded of [false, true]) {
      share.guarded = guarded;
      const listing = (await read('')).toString();
      assert.match(listing, /normal.txt/);
      assert.doesNotMatch(listing, /hidden.txt/);
      await assert.rejects(read('hidden.txt'), { status: 404 });
      assert.equal((await read('normal.txt')).toString(), 'normal');
      assert.deepEqual(zipContents(await read('?zip=1')), new Map([['site/', ''], ['site/normal.txt', 'normal']]));
    }
  });
});

test('共享主机磁盘流式传输经过会话校验，覆盖、并发、撤权、失败及中途断开均不损坏已有文件', async () => {
  await diskFixture(async ({ files, call }) => {
    const input = { localDirectory: files, localName: 'app.txt', path: '/site', name: 'app.txt', transferId: 'transfer', size: 3 };
    const destination = path.join(files, input.localName);
    const download = async (input, extra = {}) => call('host-download', input, {
      async request(action, payload, file) {
        if (action === 'file-status') return { closed: false };
        assert.equal(action, 'file-download');
        assert.equal(payload.id, 'file-session');
        assert.equal(file.sharedSource, true);
        const progress = [];
        await file.download('ignored', Readable.from([Buffer.from('n'), Buffer.from('ew')]), file.signal, bytes => progress.push(bytes));
        assert.equal(progress.at(-1), 3);
        await extra.after?.();
        return true;
      },
      signal: extra.signal ?? new AbortController().signal,
    });
    await download(input);
    assert.equal(await readFile(destination, 'utf8'), 'new');
    await writeFile(destination, 'old');
    await assert.rejects(download(input), { status: 409 });
    input.overwrite = true;
    const controller = new AbortController();
    await assert.rejects(download(input, { signal: controller.signal, after: () => controller.abort() }));
    await assert.rejects(download(input, { after: () => { throw Error('FTP final reply'); } }), /FTP final/);
    await assert.rejects(download({ ...input, size: 4 }), { status: 412 });
    assert.equal(await readFile(destination, 'utf8'), 'old');
    assert.deepEqual(await fs.readdir(files), [input.localName]);
    await download(input, { after: () => assert.rejects(download(input), { status: 423 }) });
    await call('host-upload', input, {
      async request(action, payload, file) {
        if (action === 'file-status') return { closed: false };
        assert.equal(action, 'file-upload');
        assert.equal(payload.path, input.path);
        assert.equal(file.name, input.name);
        const chunks = [];
        for await (const chunk of file.input) chunks.push(chunk);
        assert.equal(Buffer.concat(chunks).toString(), 'new');
      },
    });
  });
});

test('共享主机磁盘管理复用原共享配置、预览及修订号，保护原发布范围并只允许本人已核对的路径', async () => {
  await diskFixture(async ({ root, files, directory, call, shares }) => {
    const file = path.join(files, 'file.txt');
    await writeFile(file, 'ok');
    const browse = await call('manage-browse', { kind: 'file', path: files });
    assert.deepEqual(browse.entries, [{ directory: false, path: file, name: 'file.txt' }]);
    const value = { name: '仅保存', paths: [file], port: 8780, lan: false, published: true, enabled: false };
    const create = { id: undefined, revision: 0, value };
    await assert.rejects(call('manage-preview', { ...create, value: { ...value, paths: [root] } }), { status: 403 });
    const { roots } = await call('manage-preview', create);
    const save = { ...create, confirmed: true, reviewedRoots: roots };
    await assert.rejects(call('manage-save', create), { status: 400 });
    await assert.rejects(call('manage-save', { ...save, reviewedRoots: [] }), { status: 409 });
    const saved = await call('manage-save', save);
    assert.deepEqual(shares.get(true), { shares: [] });
    assert.equal(saved.shares[0].published, true);
    assert.equal(saved.shares[0].running, false);
    await assert.rejects(call('manage-save', save), { status: 409 });
    assert.deepEqual(await call('manage-get', {}), saved);
    // Files added after publication must not bypass the guard via download, ZIP or SFTP.
    await writeFile(path.join(files, '.env'), 'private');
    const guarded = { configs: directory, guarded: true };
    const folder = { path: files, directory: true, label: 'site' };
    const entries = await sharedSource(folder, '/', guarded, () => {});
    assert.deepEqual(entries.map(entry => entry.name), ['file.txt']);
    await assert.rejects(sharedSource(folder, '/.env', guarded, () => {}, () => assert.fail()), { status: 404 });
    const removed = await call('manage-remove', { id: saved.shares[0].id, revision: saved.revision, confirmed: true });
    assert.equal(removed.shares.length, 0);
    assert.equal(await readFile(file, 'utf8'), 'ok');
  });
});
