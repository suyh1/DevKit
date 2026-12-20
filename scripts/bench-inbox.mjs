// Run from DevKit with Node 24. Compare the same 249 messages in two
// disposable stores. No real inbox, network services or plugin data required.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createCollabStore } from '../server/collab-store.mjs';

const file = new URL('../server/collab-store.mjs?baseline',import.meta.url).href;
const hooks = registerHooks({
  load(url, context, next) {
    if (url !== file) return next(url, context);
    const source = execFileSync('git', ['show','178e99233d5d6121946c05edabf54a58223493dd:server/collab-store.mjs'],
      {cwd: import.meta.dirname, encoding:'utf8'});
    return {shortCircuit:true,format:'module',source};
  },
});
const { createCollabStore: baseline } = await import(file);
hooks.deregister();

const median = values => values.sort((a,b) => a-b)[Math.floor(values.length/2)];
const root = await mkdtemp(path.join(tmpdir(),'devkit-inbox-benchmark-'));
try {
  const text = '文'.repeat(64000);
  const records = Array.from({length:249},(_,i)=>({
    id:randomUUID(), created:Date.now()-i, expires:Date.now()+3600000, kind:'text', text,
    size:Buffer.byteLength(text), sender:'fixture',
  }));
  const fixture = JSON.stringify(records);
  for (const [name, create] of [['before',baseline],['after',createCollabStore]]) {
    const dir = path.join(root,name), folder = path.join(dir,'collaboration'), index = path.join(folder,'transfer.json');
    await mkdir(folder,{recursive:true});
    await writeFile(index,fixture);
    const store = await create(dir);
    const call = (action,input) => store.request('transfer',action,input);
    const list = version => call('list',{sync:true,incremental:true,version});
    try {
      let {version} = await list();
      const send = [], receive = [];
      let indexBytes, listBytes, migration;
      for (let run=0; run<=5; run++) {
        const start = performance.now();
        const {id} = await call('send',{text:'x',hours:1});
        if (!run) migration=performance.now()-start;
        else send.push(performance.now()-start);
        const read = performance.now();
        const result = await list(version);
        listBytes = Buffer.byteLength(JSON.stringify(result));
        if (run) receive.push(performance.now()-read);
        assert.equal(result.items.length,250);
        assert.equal(result.items.find(x=>x.id===id).text,'x');
        assert.ok(result.items.every(x=>x.id===id || x.text===text || x.reuseText));
        indexBytes = (await stat(index)).size;
        await call('remove',{id});
        version = (await list(result.version)).version;
      }
      console.log({name,indexBytes,listBytes,firstWriteMs:migration,medianWriteMs:median(send),medianListMs:median(receive)});
    } finally { await store.close(); }
  }
} finally {
  await rm(root,{recursive:true,force:true,maxRetries:3});
}
