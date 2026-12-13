import { fixture as serviceFixture, serviceTest } from '../scripts/service-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
const { createDbWorkbench } = await serviceFixture('db-workbench');
const { createContainersManager } = await serviceFixture('containers');

const enabled = process.env.DEVKIT_LIVE_SERVICES === '1';
const exec = promisify(execFile);

serviceTest('Redis, MySQL and PostgreSQL accept queries after correcting an unreachable connection', {skip:!enabled}, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'devkit-db-live-'));
  const db = await createDbWorkbench(directory);
  try {
    const read = {edit:false, query:true, write:false};
    for (const [engine, port] of [['redis',6379], ['mysql',3306], ['postgresql',5432]]) {
      const profile = {engine, name:engine, host:'127.0.0.1', port:1, readOnly:true,
        ...(engine === 'redis' ? {} : {database:'devkit', username:'devkit', password:process.env.DEVKIT_DB_TEST_PASSWORD})};
      const {connections} = await db.request('save-connection', profile);
      const {id} = connections.find(connection => connection.name === engine);
      await assert.rejects(db.request('test', {id}, read));
      await db.request('save-connection', {...profile,id,port});
      assert.ok((await db.request('test', {id}, read)).ok);
      const schema = await db.request('schema', {id}, read);
      assert.equal(schema.engine,engine);
      const result = await db.request('query', {id,sql:engine === 'redis' ? 'PING' : 'SELECT 42 AS answer'}, read);
      assert.match(JSON.stringify(result.rows),engine === 'redis' ? /PONG/ : /42/);
    }
  } finally { await db.close(); await rm(directory,{recursive:true,force:true}); }
});

serviceTest('Compose validates a repaired file and starts, serves, restarts and stops a real Nginx container', {skip:!enabled}, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'devkit-compose-live-'));
  const containers = await createContainersManager(directory);
  let started = false, id;
  const compose = op => containers.request('compose-action',{id,op});
  try {
    const saved = await containers.request('save-project',{name:'Live',directory,file:'compose.yml'});
    id = saved.projects[0].id;
    await containers.request('save-compose',{id,content:'services: ['});
    await assert.rejects(compose('config'));
    const content = 'name: devkit-' + randomUUID() + '\nservices:\n  web:\n    image: nginx:stable-alpine\n    ports:\n      - "127.0.0.1::80"\n';
    await containers.request('save-compose',{id,content});
    assert.equal((await containers.request('read-compose',{id})).content,content);
    await compose('config'); started = true;
    await compose('up');
    for (const restart of [false,true]) {
      if (restart) await compose('restart');
      const {stdout} = await exec('docker',['compose','-f',path.join(directory,'compose.yml'),'port','web','80']);
      const endpoint = 'http://' + stdout.trim();
      let ready = false;
      for (let i = 0; i < 30 && !ready; i++) {
        ready = await fetch(endpoint).then(async res => res.ok && /nginx/i.test(await res.text())).catch(() => false);
        if (!ready) await new Promise(resolve => setTimeout(resolve,200));
      }
      assert.ok(ready,'Nginx serves its page through the published loopback port');
    }
  } finally {
    try { if (started) await compose('down'); }
    finally { await containers.close(); await rm(directory,{recursive:true,force:true}); }
  }
});
