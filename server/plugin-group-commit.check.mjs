import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import fs, { link, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createGroupCommit } from './plugin-group-commit.mjs';

const previous={status:'enabled',sha256:'a'.repeat(64),files:{'plugin.json':{size:2}}};
const upgraded={status:'disabled',sha256:'b'.repeat(64),rollback:{sha256:previous.sha256}};
const before=JSON.stringify(previous,null,2)+'\n';
const after=JSON.stringify(upgraded);
const records=new Map([['first',upgraded],['second',upgraded]]);
const moduleURL=new URL('./plugin-group-commit.mjs',import.meta.url).href;

async function setup(t) {
  const root=await mkdtemp(path.join(tmpdir(),'plugin-group-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
  const file=id=>path.join(root,id+'.json');
  const journal=file('.plugin-group-commit');
  for (const id of records.keys()) await writeFile(file(id),before);
  const manager=createGroupCommit(root), reader=createGroupCommit(root);
  const read=id=>reader.read(id,info=>{
    assert.equal(typeof info.ino,'bigint');
    return JSON.parse(readFileSync(file(id),'utf8'));
  });
  async function checkFiles(text) {
    for (const id of records.keys()) assert.equal(await readFile(file(id),'utf8'),text);
    await assert.rejects(readFile(journal),{code:'ENOENT'});
  }
  return {root,file,journal,manager,reader,read,checkFiles};
}

// Inject the failure after a real rename in the worker. A killed writer
// cannot execute finally, so the second instance must handle the journal.
function interrupt(root,stop) {
  const script = `
    import fs from 'node:fs/promises';
    import path from 'node:path';
    import { syncBuiltinESMExports } from 'node:module';
    const rename=fs.rename;
    fs.rename=async (from,to)=>{
      await rename(from,to);
      if (path.basename(to)===process.argv[2]) process.exit(72);
    };
    syncBuiltinESMExports();
    const {createGroupCommit}=await import(${JSON.stringify(moduleURL)});
    await createGroupCommit(process.argv[1]).commit(new Map(${JSON.stringify([...records])}));
  `;
  const {status,stderr}=spawnSync(process.execPath,['--input-type=module','--eval',script,root,stop],
    {encoding:'utf8',timeout:15000,windowsHide:true});
  assert.equal(status,72,stderr);
}

test('other readers see the original group until every marker has been replaced',async t=>{
  const {manager,reader,read,checkFiles}=await setup(t);
  const rename=fs.rename, observed=[];
  fs.rename=async (from,to)=>{
    await rename(from,to);
    if (!['first.json','second.json'].includes(path.basename(to))) return;
    observed.push(path.basename(to));
    assert.deepEqual(read('first'),previous);
    assert.deepEqual(read('second'),previous);
    assert.equal(reader.read('unrelated'),undefined);
    assert.equal(reader.read('first'),reader.read('first'));
  };
  syncBuiltinESMExports();
  try { await manager.commit(records); }
  finally { fs.rename=rename; syncBuiltinESMExports(); }
  assert.deepEqual(observed,['first.json','second.json']);
  await checkFiles(after);
  assert.deepEqual(read('first'),upgraded);
  assert.deepEqual(read('second'),upgraded);
  assert.equal(reader.read('first'),undefined);
});

test('failure replacing a member rolls back earlier writes byte-for-byte',async t=>{
  const {manager,checkFiles}=await setup(t);
  const rename=fs.rename;
  fs.rename=async (from,to)=>{
    if (path.basename(to)==='second.json') throw Object.assign(Error('disk full'),{code:'ENOSPC'});
    return rename(from,to);
  };
  syncBuiltinESMExports();
  try { await assert.rejects(manager.commit(records),{code:'ENOSPC'}); }
  finally { fs.rename=rename; syncBuiltinESMExports(); }
  await checkFiles(before);
});

for (const stop of ['.plugin-group-commit.json','first.json','second.json']) {
  test('reopen and recover after a writer exits after replacing '+stop,async t=>{
    const {root,file,manager,reader,read,checkFiles}=await setup(t);
    interrupt(root,stop);
    if (stop!=='.plugin-group-commit.json') assert.equal(await readFile(file('first'),'utf8'),after);
    assert.deepEqual(read('first'),previous);
    assert.deepEqual(reader.read('second'),previous);
    await assert.rejects(manager.commit(records));
    await createGroupCommit(root).recover();
    await manager.recover();
    await checkFiles(before);
    assert.equal(reader.read('first'),undefined);
    await manager.commit(records);
    await checkFiles(after);
  });
}

test('a conflicting marker or damaged journal stops recovery and never falls through to the new state',async t=>{
  const {root,file,journal,manager,reader}=await setup(t);
  interrupt(root,'first.json');
  await writeFile(file('second'),'unrelated');
  await assert.rejects(manager.recover());
  assert.equal(await readFile(file('second'),'utf8'),'unrelated');
  assert.deepEqual(reader.read('first'),previous);
  const saved=JSON.parse(await readFile(journal,'utf8'));
  saved.entries[0][0]='../escape';
  await writeFile(journal,JSON.stringify(saved));
  assert.throws(()=>reader.read('first',()=>upgraded));
  await assert.rejects(manager.recover());
  assert.equal(await readFile(file('second'),'utf8'),'unrelated');
});

test('invalid IDs, links and oversized markers cannot start a switch',async t=>{
  const {file,journal,manager,checkFiles}=await setup(t);
  for (const id of ['../escape','catalog-v3','com1','.catalog-head','foo/bar','a'.repeat(65),'unknown'])
    await assert.rejects(manager.commit(new Map([[id,upgraded]])));
  await assert.rejects(manager.commit(new Map([['first',{...upgraded,extra:'x'.repeat(1024*1024)}]])));
  await checkFiles(before);
  await link(file('first'),file('alias'));
  await assert.rejects(manager.commit(records));
  await rm(file('alias'));
  if (process.platform!=='win32') {
    await symlink(file('first'),journal);
    assert.throws(()=>manager.read('first'));
    await assert.rejects(manager.recover());
    await rm(journal);
    await rm(file('second'));
    await symlink(file('first'),file('second'));
    await assert.rejects(manager.commit(records));
  }
  await checkFiles(before);
});

test('revalidate a normal read if a writer rolls back while the callback is running',async t=>{
  const {file,reader}=await setup(t);
  let calls=0;
  const record=reader.read('first',()=>{
    if (calls++===0) {
      writeFileSync(file('tmp'),after);
      renameSync(file('tmp'),file('first'));
      const transient=JSON.parse(readFileSync(file('first'),'utf8'));
      writeFileSync(file('tmp'),before);
      renameSync(file('tmp'),file('first'));
      return transient;
    }
    return JSON.parse(readFileSync(file('first'),'utf8'));
  });
  assert.deepEqual(record,previous);
  assert.equal(calls,2);
});

test('a marker read stays on the original descriptor through replacement and rollback',async t=>{
  const {file,reader}=await setup(t);
  let calls=0;
  const record=reader.read('first',(_info,fd)=>{
    assert.equal(typeof fd,'number');
    calls++;
    if (calls===1) {
      writeFileSync(file('tmp'),after);
      renameSync(file('tmp'),file('first'));
      assert.equal(readFileSync(file('first'),'utf8'),after);
      assert.equal(readFileSync(fd,'utf8'),before);
      writeFileSync(file('tmp'),before);
      renameSync(file('tmp'),file('first'));
      return upgraded;
    }
    return JSON.parse(readFileSync(fd,'utf8'));
  });
  assert.deepEqual(record,previous);
  assert.equal(calls,2);
  let descriptor;
  assert.throws(()=>reader.read('first',(_info,fd)=>{
    descriptor=fd;
    throw Error('interrupted marker read');
  }),/interrupted marker read/);
  assert.throws(()=>readFileSync(descriptor,'utf8'),{code:'EBADF'});
});
