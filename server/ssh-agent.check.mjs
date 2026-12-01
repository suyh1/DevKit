import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { initSync, WorkspaceAgent } from './ssh-agent-core.mjs';

initSync({ module: await readFile(new URL('./ssh-agent-core_bg.wasm', import.meta.url)) });

test('SSH Rust agent drains split messages, preserves access boundaries and replies to concurrent requests', async () => {
  const replies = [];
  let unblock, entered;
  const pending = new Promise(resolve => { unblock = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  const agent = new WorkspaceAgent({
    send(value) { replies.push(value); },
    async managed(module, action, payload, access, session) {
      assert.equal(module, 'nginx');
      assert.equal(action, 'get');
      assert.equal(access.edit, false);
      assert.equal(session, '例');
      entered();
      await pending;
      return payload;
    },
    logs(action, payload, rights) {
      assert.equal(action, 'sources');
      assert.equal(payload.scope, 'local');
      assert.deepEqual(rights, { jar: true, nginx: false, raw: false, export: false });
      return 'ok';
    },
  });
  const first = JSON.stringify({id:1,module:'nginx',action:'get',session:'例',payload:{rows:[]},access:{edit:false}});
  agent.push(first.slice(0,5));
  agent.push(first.slice(5)+'\r\n'+JSON.stringify({id:2,module:'logs',action:'sources',payload:{scope:'remote',logAccess:{jar:true,raw:1}}})+'\n');
  agent.push('{"id":3,"module":"logs","action":"sources"}\n');
  await started;
  const drained = agent.close();
  agent.push('{"id":4,"action":"release"}\n');
  unblock();
  await drained;
  assert.deepEqual(replies.sort((a,b) => a.id-b.id), [
    {id:1,result:{rows:[]}}, {id:2,result:'ok'}, {id:3,error:'日志权限缺失。'},
  ]);
  agent.free();
});

test('deployed entry serves JAR, Nginx and log inventories through its real platform adapters', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'devkit-agent-inventory-'));
  try {
    const entry = fileURLToPath(new URL('./ssh-workspace-agent.mjs', import.meta.url));
    const pending = promisify(execFile)(process.execPath, [entry], {
      env: { ...process.env, HOME: directory, USERPROFILE: directory }, timeout: 20000,
    });
    const access = { edit: false, control: false, backend: false };
    const requests = [
      { id: 1, module: 'jar', action: 'get', payload: {}, access },
      { id: 2, module: 'nginx', action: 'get', payload: {}, access },
      { id: 3, module: 'logs', action: 'sources', payload: { logAccess: { jar: true, nginx: true } } },
      { id: 4, module: 'jar', action: 'remove', payload: {}, access },
    ];
    pending.child.stdin.end(requests.map(r => JSON.stringify(r)).join('\n') + '\n');
    const { stdout } = await pending;
    const [ready, ...replies] = stdout.trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(ready, { ready: true });
    const responses = new Map(replies.map(reply => [reply.id, reply]));
    assert.equal(responses.size, requests.length);
    assert.deepEqual(responses.get(1).result.instances, []);
    assert.deepEqual(responses.get(2).result.instances, []);
    assert.deepEqual(responses.get(3).result.sources, []);
    assert.match(responses.get(4).error, /权限/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
