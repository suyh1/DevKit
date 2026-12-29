import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, appendFile, rename, rm, mkdir, symlink, unlink } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createLogCenter, readLogFile } from './log-center.mjs';
import { createSharedWorkspaces } from './shared-workspaces.mjs';
import { emptySharingServices, sharingServices } from '../shared/sharing.mjs';
import { shareTransport } from './lan-transports.mjs';
import { createServer } from 'node:http';

async function fixture(t) {
  const folder = await mkdtemp(path.join(tmpdir(), 'devkit-logs-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const filename = path.join(folder, 'app.log'); await writeFile(filename, 'INFO 启动\nERROR 失败 password=secret\n');
  let instances = [{ id: 'app', name: '应用', jar: path.join(folder, 'app.jar'), logName: 'app.log', pidName: 'app.pid', logMode: 'file' }, { id: 'console', name: '交互', logMode: 'console' }, { id: 'silent', name: '静默', logMode: 'silent' }];
  let generation = 'run1'; const calls = [];
  const jar = { request: async (action, payload, access) => { calls.push({ action, payload, access }); if (action === 'get') return { instances }; if (action === 'console-read') return { available: true, text: payload.generation === generation ? '' : 'console output\n', generation, cursor: 15, end: 15, reset: payload.generation !== generation, truncated: false }; throw Error('Execution forbidden in log fixture'); } };
  const nginx = { request: async action => action === 'get' ? { instances: [{ id: 'ng', name: '网关' }] } : action === 'inspect' ? { logs: [{ path: filename, kinds: ['error_log'] }], warnings: [] } : assert.fail('Only inspection is allowed') };
  return { folder, filename, calls, logs: createLogCenter({ jar: () => jar, nginx: () => nginx }), remove: () => { instances = []; }, restart: () => { generation = 'run2'; } };
}

test('incident window includes Java stack lines and hides secrets before returning matches', async t => {
  const f = await fixture(t);
  const incidentAt = '2026-01-01T10:00:00Z';
  await writeFile(f.filename, '2026-01-01T09:54:59Z early\n2026-01-01T09:55:00Z first\n2026-01-01T10:00:00Z token=secret\n    at App.java:10\n2026-01-01T10:05:01Z too late\n');
  const {sources} = await f.logs.request('sources');
  const id = sources.find(s => s.kind === 'jar' && s.mode === 'file').id;
  const {results:[row]} = await f.logs.request('read',{sources:[{id}],incidentAt},{raw:false,jar:true});
  assert.equal(row.incidentAt,incidentAt);
  assert.match(row.text,/first/); assert.match(row.text,/App.java:10/); assert.doesNotMatch(row.text,/secret|early|too late/);
});

test('byte cursors append once, preserve split UTF-8, detect copy-truncate and file replacement', async t => {
  const f = await fixture(t); let result = await readLogFile(f.filename); assert.match(result.text, /启动/);
  assert.equal((await readLogFile(f.filename, result.cursor)).text, '');
  const chinese = Buffer.from('新增'); await appendFile(f.filename, chinese.subarray(0, 2));
  let next = await readLogFile(f.filename, result.cursor); assert.equal(next.text, '');
  await appendFile(f.filename, Buffer.concat([chinese.subarray(2), Buffer.from('\n')]));
  next = await readLogFile(f.filename, next.cursor); assert.equal(next.text, '新增\n'); result = next;
  await writeFile(f.filename, 'rewritten same or larger content; a fresh new line\n');
  next = await readLogFile(f.filename, result.cursor); assert.equal(next.reset, true); assert.match(next.text, /rewritten/);
  await rename(f.filename, f.filename + '.1'); await writeFile(f.filename, 'rotated\n');
  result = await readLogFile(f.filename, next.cursor); assert.equal(result.reset, true); assert.equal(result.text, 'rotated\n');
  await assert.rejects(readLogFile(f.folder), /普通文件|EISDIR|EPERM/);
});

test('classification is enforced on all log reads, console reads and exports; log output masks escaped quotes and prefixed headers', async t => {
  const f = await fixture(t), services = emptySharingServices();
  const log = 'INFO ' + JSON.stringify({ password: 'escaped"and-trailing-secret', status: 'safe-json' }) + '\n[trace] Cookie: first=first-secret; second=second-secret\nheaders[Cookie: third=third-secret; fourth=fourth-secret]\nINFO safe-line\n';
  await writeFile(f.filename, log);
  services.jar = { enabled: true, edit: true, control: true };
  services.nginx = { enabled: true, edit: true, control: true };
  services.logs = { enabled: true, jar: true, nginx: true, export: true, raw: false };
  const manager = { request: async () => ({ text: log, available: true }) };
  const api = createSharedWorkspaces({ jar: () => manager, nginx: () => manager, logs: () => f.logs });
  const request = (module, action, payload) => api.request(module, action, payload, { token: 'guest', settings: { services } });
  const catalog = await request('logs', 'sources');
  const masked = result => {
    assert.doesNotMatch(result.text, /trailing-secret|first-secret|second-secret|third-secret|fourth-secret/);
    assert.match(result.text, /safe-json/);
    assert.match(result.text, /safe-line/);
  };
  masked(await request('jar', 'log-tail', {}));
  masked(await request('jar', 'console-read', {}));
  masked(await request('nginx', 'log-tail', {}));
  assert.equal((await request('nginx', 'log-tail', { query: 'safe-line', lines: 2000 })).text, 'INFO safe-line');
  assert.equal((await request('nginx', 'log-tail', { query: 'second-secret', lines: 2000 })).text, '');
  for (const module of ['jar', 'nginx']) {
    const id = catalog.sources.find(item => item.kind === module && item.mode === 'file').id;
    for (const action of ['read', 'export']) masked((await request('logs', action, { sources: [{ id }] })).results[0]);
    services.logs[module] = false;
    assert.ok(!(await request('logs', 'sources')).sources.some(item => item.kind === module));
    for (const action of ['read', 'export']) assert.match((await request('logs', action, { sources: [{ id }] })).results[0].error, /未授权/);
    await assert.rejects(request(module, 'log-tail', { raw: true }), { status: 403 });
    if (module === 'jar') await assert.rejects(request('jar', 'console-read', { raw: true }), { status: 403 });
    assert.ok(await request(module, 'get'));
    services.logs[module] = true;
  }
  services.logs.enabled = false;
  await assert.rejects(request('logs', 'sources'), { status: 404 });
  await assert.rejects(request('jar', 'console-read', {}), { status: 403 });
  await assert.rejects(request('nginx', 'log-tail', {}), { status: 403 });
});

test('four slow remote requests leave local discovery and live tail capacity available', async t => {
  const f = await fixture(t);
  const hostId = 'a'.repeat(36);
  const slow = Promise.withResolvers();
  const lan = { logTargets: () => [{ id: hostId, modules: { jar: true, nginx: false } }], logs: () => slow.promise };
  const state = await f.logs.request('sources');
  const read = createLogCenter({ jar: () => ({
    request: async () => ({ instances: [{ id: 'app', name: '应用', jar: path.join(f.folder, 'app.jar'), logName: 'app.log', pidName: 'app.pid', logMode: 'file' }] }),
  }), lan: () => lan }).request;
  const remote = Array.from({ length: 4 }, () => read('sources', { hostId }));
  try {
    await assert.rejects(read('sources', { hostId }), { status: 429 });
    const local = state.sources.find(source => source.kind === 'jar' && source.mode === 'file');
    assert.match((await read('read', { sources: [{ id: local.id }] })).results[0].text, /启动/);
  } finally {
    slow.resolve({ warnings: [], sources: [] });
    await Promise.all(remote);
  }
});

test('closing or releasing a log-only visitor releases its connections, including an in-flight request', async () => {
  const released = [], pending = Promise.withResolvers();
  const services = emptySharingServices(); services.logs.enabled = true;
  const api = createSharedWorkspaces({ logs: () => ({ request: () => pending.promise }), lan: () => ({ release: token => released.push(token) }) });
  const active = api.request('logs', 'sources', {}, { token: 'log-only', settings: { services } });
  api.close();
  assert.deepEqual(released, ['log-only']);
  pending.resolve({});
  await active;
  assert.deepEqual(released, ['log-only', 'log-only']);
});

test('closing a DevKit transport during login logs out upstream and cannot restart authentication', { timeout: 5000 }, async t => {
  const accepted = Promise.withResolvers(), proceed = Promise.withResolvers(), logout = Promise.withResolvers();
  const actions = [];
  const server = createServer(async (request, response) => {
    actions.push(request.url);
    if (request.url.endsWith('/login')) {
      accepted.resolve(); await proceed.promise;
      response.setHeader('Set-Cookie', `devkit_project_session=${'a'.repeat(64)}; Path=/; HttpOnly`);
    } else if (request.url.endsWith('/logout')) {
      assert.match(request.headers.cookie, /devkit_project_session/); logout.resolve();
    }
    response.end('{}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const transport = shareTransport({ address: `http://127.0.0.1:${server.address().port}`, visitor: '' }, 'fixture');
  const request = assert.rejects(transport.request('logs', 'sources', {}), /会话已关闭/);
  await accepted.promise;
  transport.close(); proceed.resolve();
  await request;
  await logout.promise;
  await assert.rejects(transport.request('logs', 'sources', {}), /会话已关闭/);
  assert.deepEqual(actions, ['/api/sharing/login', '/api/sharing/logout']);
});

test('initial reads and exports are bounded; batch failures are isolated and no arbitrary paths are accepted', async t => {
  const f = await fixture(t); await writeFile(f.filename, 'INFO line\n'.repeat(200000));
  const catalog = await f.logs.request('sources'); assert.equal(catalog.sources.length, 3);
  const item = catalog.sources.find(item => item.mode === 'file' && item.kind === 'jar');
  const result = await f.logs.request('read', { sources: [{ id: item.id }, { id: 'a'.repeat(64), path: 'C:/secret.txt' }] });
  assert.ok(Buffer.byteLength(result.results[0].text) <= 128 * 1024); assert.equal(result.results[0].truncated, true); assert.match(result.results[1].error, /未授权/);
  const exported = await f.logs.request('export', { sources: [{ id: item.id }] }); assert.ok(Buffer.byteLength(exported.results[0].text) <= 1024 * 1024);
  await assert.rejects(f.logs.request('read', { sources: [{ id: '../secret' }] }), /已登记/);
  await assert.rejects(f.logs.request('read', { sources: Array(5).fill({ id: item.id }) }), /1–4/);
  await assert.rejects(f.logs.request('command', { command: 'start' }), /未知/);
  f.remove(); assert.match((await f.logs.request('read', { sources: [{ id: item.id }] })).results[0].error, /移除/);
});

test('console generation and cursors only read output and never claim input or renew leases', async t => {
  const f = await fixture(t), source = (await f.logs.request('sources')).sources.find(item => item.mode === 'console');
  let result = (await f.logs.request('read', { sources: [{ id: source.id }] })).results[0]; assert.equal(result.reset, true); assert.match(result.text, /output/);
  result = (await f.logs.request('read', { sources: [{ id: source.id, cursor: result.cursor }] })).results[0]; assert.equal(result.text, '');
  f.restart(); result = (await f.logs.request('read', { sources: [{ id: source.id, cursor: result.cursor }] })).results[0]; assert.equal(result.reset, true);
  assert.ok(f.calls.filter(item => item.action === 'console-read').every(item => item.access.allowControl === false));
  assert.equal(f.calls.some(item => /claim|input|command/.test(item.action)), false);
});

test('standalone log permissions default closed, authorize each source class and export independently', async t => {
  const f = await fixture(t), services = emptySharingServices(), api = createSharedWorkspaces({ logs: () => f.logs });
  const call = (action, payload) => api.request('logs', action, payload, { token: 'log-viewer', settings: { services } });
  const old = { ...services }; delete old.logs; assert.equal(sharingServices({ services: old }).logs.enabled, false);
  await assert.rejects(call('sources'), /未开放/); services.logs.enabled = true;
  assert.deepEqual((await call('sources')).sources, []);
  services.logs.jar = true; const catalog = await call('sources'); assert.equal(catalog.sources.length, 2); assert.ok(catalog.sources.every(item => item.kind === 'jar'));
  const id = catalog.sources[0].id; await assert.rejects(call('export', { sources: [{ id }] }), /导出权限/);
  const request = { raw: true, sources: [{ id }] };
  assert.match((await call('read', request)).results[0].text, /password=\[已隐藏\]/);
  services.logs.raw = true;
  assert.match((await call('read', request)).results[0].text, /password=secret/);
  assert.match((await call('read', { ...request, scope: 'local', logAccess: { jar: true, raw: false } })).results[0].text, /password=\[已隐藏\]/);
  await writeFile(f.filename, 'password=prefix');
  const first = (await call('read', { sources: [{ id }] })).results[0];
  await appendFile(f.filename, 'suffix-secret\nINFO visible\n');
  const next = (await call('read', { sources: [{ id, cursor: first.cursor }] })).results[0];
  assert.doesNotMatch(next.text, /suffix-secret/);
  assert.match(next.text, /INFO visible/);
  const display={sources:[{id}],authorizeDisplay:true};
  await assert.rejects(call('export',display),/导出权限/);
  services.logs.export = true;
  assert.deepEqual((await call('export',display)).results,[{id,displayAllowed:true}]);
  services.logs.raw = false;
  await assert.rejects(call('export',{...display,raw:true}),/原始日志权限/);
  assert.ok((await call('export', { sources: [{ id }] })).results[0].text);
  services.logs.jar = false; assert.match((await call('read', { sources: [{ id }] })).results[0].error, /未授权/);
  services.logs.nginx = true; assert.equal((await call('sources')).sources[0].kind, 'nginx');
  assert.equal(services.jar.enabled, false); assert.equal(services.nginx.enabled, false);
});

test('历史检索只预览登记文件及轮转，跨 UTF-8 边界保留上下文，主机始终脱敏',async t=>{
  const f=await fixture(t);
  const {id}=(await f.logs.request('sources')).sources[0];
  const run=async history=>(await f.logs.request('read',{sources:[{id}],history,raw:true})).history;
  const stamp='2026-11-30T23:59:59Z ERROR ';
  const padding='plain\n'.repeat(10910);
  const body=padding+' '.repeat(65534-padding.length-stamp.length-1)+'\n'+stamp+'错误 token=secret\n    at Order.run\nCaused by: Timeout\n    at Other.run\n2026-12-01T00:00:01Z 错误\n';
  await writeFile(f.filename+'.1',body);
  await writeFile(f.filename+'.2.gz','错误 secret');
  await writeFile(f.filename+'.bak','错误 secret');
  await writeFile(f.filename,Buffer.concat([Buffer.from('错误 without time\n'),Buffer.from([0xff])]));
  const options={keyword:'错误',from:'2026-11-30T23:59:00Z',to:'2026-12-01T00:00:00Z'};
  const {ticket,files}=await run({...options,op:'preview'});
  assert.deepEqual(files.map(x=>x.name),['app.log','app.log.1']);
  const page=await run({...options,ticket,op:'search'});
  assert.equal(page.total,1);assert.equal(page.results[0].file,'app.log.1');
  assert.match(page.results[0].text,/已隐藏/);assert.doesNotMatch(JSON.stringify(page),/secret/);
  assert.ok(page.results[0].after.includes('    at Other.run'));
  assert.match(page.warnings.join(' '),/UTF-8/);assert.match(page.warnings.join(' '),/无法确定时间/);
  await assert.rejects(run({...options,ticket,op:'page',keyword:'different'}),/过期/);
  await assert.rejects(run({...options,op:'preview',path:f.filename}),/登记来源/);
  await assert.rejects(run({...options,ticket,op:'page'}),/过期/);
  await assert.rejects(f.logs.request('read',{sources:[{id,path:f.filename}],history:{...options,op:'preview'}}),/登记/);
  const other=await run({...options,op:'preview'});
  await run({...options,ticket:other.ticket,op:'search'});
  await writeFile(f.filename+'.1','short');
  await assert.rejects(run({...options,ticket:other.ticket,op:'page'}),/轮转|更改/);
});

test('历史登记目录链接切换后，旧预览、分页及导出全部失效',async t=>{
  const {folder}=await fixture(t);
  const current=path.join(folder,'current'), first=path.join(folder,'v1'), second=path.join(folder,'v2');
  for(const dir of [first,second]){
    await mkdir(dir);
    await writeFile(path.join(dir,'app.log'),'ERROR '+path.basename(dir)+'\n');
  }
  const point=dir=>symlink(dir,current,process.platform==='win32'?'junction':'dir');
  await point(first);
  const instance={id:'app',name:'应用',jar:path.join(current,'app.jar'),logMode:'file',logName:'app.log',pidName:'app.pid'};
  const logs=createLogCenter({jar:()=>({request:async()=>({instances:[instance]})})});
  const {sources:[{id}]}=await logs.request('sources');
  const run=async(op,ticket,action='read')=>(await logs.request(action,{sources:[{id}],history:{op,ticket,keyword:'ERROR'}})).history;
  const waiting=await run('preview'), paged=await run('preview'), exported=await run('preview');
  for(const {ticket} of [paged,exported]){
    assert.equal((await run('search',ticket)).results[0].text,'ERROR v1');
  }
  // Both original directories and all file identities remain intact.
  await unlink(current);
  await point(second);
  await assert.rejects(run('search',waiting.ticket),/轮转|更改/);
  await assert.rejects(run('page',paged.ticket),/轮转|更改/);
  await assert.rejects(run('page',exported.ticket,'export'),/轮转|更改/);
  const fresh=await run('preview');
  assert.equal((await run('search',fresh.ticket)).results[0].text,'ERROR v2');
  await unlink(current);
  await point(first);
  await assert.rejects(run('page',paged.ticket),/过期/);
});

test('历史结果分段、导出另核权、换会话或取消后失效',async t=>{
  const f=await fixture(t), services=emptySharingServices(),api=createSharedWorkspaces({logs:()=>f.logs});
  Object.assign(services.logs,{enabled:true,jar:true,export:false});
  await writeFile(f.filename,'2026-11-30T23:59:59Z ERROR password=hidden\n'.repeat(600));
  const {id}=(await f.logs.request('sources')).sources[0];
  const run=async(op,ticket,action='read',token='a')=>(await api.request('logs',action,{sources:[{id}],history:{keyword:'ERROR',op,ticket,page:op==='page'?1:0}},{token,settings:{services}})).history;
  const {ticket}=await run('preview');
  const report=await run('search',ticket);
  assert.equal(report.total,400);assert.match(report.warnings.join(' '),/400/);
  assert.equal((await run('page',ticket)).results[0].line,26);
  await assert.rejects(run('page',ticket,'read','b'),/过期/);
  await assert.rejects(run('page',ticket,'export'),/导出权限/);
  services.logs.export=true;
  assert.doesNotMatch((await run('page',ticket,'export')).text,/hidden/);
  services.logs.jar=false;await assert.rejects(run('page',ticket),/权限/);
  services.logs.jar=true;
  api.release('a');await assert.rejects(run('page',ticket),/过期/);
  const second=await run('preview');await run('cancel',second.ticket);
  await assert.rejects(run('search',second.ticket),/过期/);
});

test('检索中撤销立即停止并清除检索凭证',async t=>{
  const f=await fixture(t);
  await writeFile(f.filename,'INFO ok\n'.repeat(100000));
  const {id}=(await f.logs.request('sources')).sources[0];
  const payload={sources:[{id}],history:{op:'preview',keyword:'not-found'}};
  const {history:{ticket}}=await f.logs.request('read',payload);
  let checks=0;Object.assign(payload.history,{op:'search',ticket});
  await assert.rejects(f.logs.request('read',payload,{jar:true,ensureCurrent(){if(++checks===5)throw Error('已撤销')}}),/已撤销/);
  payload.history.op='page';
  await assert.rejects(f.logs.request('read',payload),/过期/);
});

test('JAR reads skip Nginx and an Nginx hint is rechecked against only its current instance', async t => {
  const f = await fixture(t);
  let enabled = true;
  const instances = Array.from({ length: 100 }, (_, id) => ({ id: String(id), name: 'site ' + id }));
  const inspections = [];
  const logs = createLogCenter({
    jar: () => ({ request: async () => ({ instances: [{ id: 'app', name: 'app', jar: path.join(f.folder, 'app.jar'), logName: 'app.log', pidName: 'app.pid', logMode: 'file' }] }) }),
    nginx: () => ({ request: async (action, payload) => {
      if (action === 'get') return { instances };
      inspections.push(payload.id);
      return { logs: enabled ? [{ path: f.filename, kinds: ['error_log'] }] : [], warnings: [] };
    } }),
  });
  const sources = (await logs.request('sources')).sources;
  assert.equal(inspections.length, 100);
  inspections.length = 0;
  const result = await logs.request('read', { sources: [sources[0]] });
  assert.equal(inspections.length, 0);
  assert.match(result.results[0].text, /启动/);
  const readSite = async access => (await logs.request('read', { sources: [sources.at(-1)] }, access)).results[0];
  assert.match((await readSite()).text, /启动/);
  assert.deepEqual(inspections, ['99']);
  assert.match((await readSite({ nginx: false })).error, /未授权/);
  enabled = false;
  assert.match((await readSite()).error, /变更/);
  assert.deepEqual(inspections, ['99', '99']);
});

test('same-host remote streams use one request and match results by source id', async () => {
  const id = 'a'.repeat(36), calls = [];
  const logs = createLogCenter({ lan: () => ({
    logTargets: () => [{ id, modules: { jar: true } }],
    async logs(host, action, payload) {
      calls.push({ host, action, payload });
      return { results: payload.sources.map(item => ({ id: item.id, text: item.id[0] })).reverse() };
    },
  }) });
  const sources = ['a', 'b', 'c', 'd'].map(char => ({ id: id + ':' + char.repeat(64) }));
  const { results } = await logs.request('read', { sources });
  assert.equal(calls.length, 1);
  assert.deepEqual(results.map(item => item.text), ['a', 'b', 'c', 'd']);
});
