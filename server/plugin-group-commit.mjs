import { createHash } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { limits } from '../shared/plugin-catalog-v3.mjs';
import { atomicFile } from './atomic-file.mjs';

const markerLimit = 1024 * 1024;
const journalLimit = 2 * limits.total;
const stat = file => lstatSync(file,{bigint:true,throwIfNoEntry:false});
const hash = text => createHash('sha256').update(text).digest('hex');
const same = (a,b) => a===b || (!!a && !!b && a.dev===b.dev && a.ino===b.ino &&
  a.size===b.size && a.ctimeNs===b.ctimeNs && a.mtimeNs===b.mtimeNs && a.nlink===b.nlink);
const validId = id => typeof id==='string' && /^[a-z][a-z0-9-]{0,63}$/.test(id) &&
  !/^(catalog|catalog-v3|con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(id);
function check(ok) {
  if (!ok) throw Error('插件组安装记录不完整或已发生变化，请检查后重试。');
}

const readFlags=constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
function readText(file,info,limit) {
  check(info?.isFile() && info.nlink===1n && info.size>0 && info.size<=limit);
  const fd=openSync(file,readFlags);
  try {
    check(same(info,fstatSync(fd,{bigint:true})));
    const bytes=Buffer.alloc(Number(info.size));
    for (let offset=0;offset<bytes.length;) {
      const count=readSync(fd,bytes,offset,bytes.length-offset);
      check(count>0);
      offset+=count;
    }
    check(same(info,fstatSync(fd,{bigint:true})) && isUtf8(bytes));
    return bytes.toString('utf8');
  } finally { closeSync(fd); }
}

function record(text) {
  check(typeof text==='string' && Buffer.byteLength(text)<=markerLimit);
  const data=JSON.parse(text);
  check(typeof data?.sha256==='string' && /^[a-f0-9]{64}$/.test(data.sha256) &&
    ['enabled','disabled'].includes(data.status));
  return data;
}

async function syncDirectory(directory) {
  // Windows does not expose directory fsync through Node. Each atomicFile
  // flushes its file before replacement on every supported platform.
  if (process.platform==='win32') return;
  const dir=await open(directory,constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { await dir.sync(); } finally { await dir.close(); }
}

// Writers hold .registrations throughout commit/recover. Readers need no
// lock: the old records remain authoritative until the journal is unlinked.
export function createGroupCommit(directory) {
  const root=path.resolve(directory);
  const journal=path.join(root,'.plugin-group-commit.json');
  const marker=id=>path.join(root,id+'.json');
  let cached;
  function pending() {
    for (let attempt=0;attempt<3;attempt++) {
      const info=stat(journal);
      if (!info) return cached=undefined;
      check(stat(root)?.isDirectory());
      if (same(info,cached?.info)) return cached;
      try {
        const {schema,entries,digest}=JSON.parse(readText(journal,info,journalLimit));
        check(schema===1 && Array.isArray(entries) && entries.length && entries.length<=limits.count &&
          digest===hash(JSON.stringify(entries)));
        const old=new Map();
        for (const [id,text,next] of entries) {
          check(validId(id) && !old.has(id) && typeof next==='string' && /^[a-f0-9]{64}$/.test(next));
          old.set(id,{text,data:record(text),next});
        }
        return cached={info,old};
      } catch (error) {
        if (same(info,stat(journal))) throw error;
      }
    }
    throw Error('插件组正在切换，请重试。');
  }

  function read(id,normal) {
    check(validId(id));
    const file=marker(id);
    for (let attempt=0;attempt<3;attempt++) {
      // Capture the file identity before checking the journal. A transaction
      // starting between that check and normal() changes the identity.
      const info=normal && stat(file);
      const old=pending()?.old.get(id);
      if (old || !normal) return old?.data;
      if (!info) {
        const value=normal(info);
        if (!stat(file)) return value;
        continue;
      }
      check(info.isFile() && info.nlink===1n && info.size<=markerLimit);
      // Pin the original inode across the callback. A rapid replace and
      // rollback can otherwise reuse its number within one timestamp tick.
      let fd;
      try {
        try { fd=openSync(file,readFlags); }
        catch (error) {
          if (error.code==='ENOENT') continue;
          throw error;
        }
        if (!same(info,fstatSync(fd,{bigint:true}))) continue;
        const value=normal(info,fd);
        if (same(info,stat(file)) && same(info,fstatSync(fd,{bigint:true}))) return value;
      } finally { if (fd!==undefined) closeSync(fd); }
    }
    throw Error('插件安装记录正在变化，请重试。');
  }

  function guard(transaction) {
    const parent=stat(root);
    check(parent?.isDirectory() && parent.ino===transaction.parent.ino && parent.dev===transaction.parent.dev);
    check(same(stat(journal),transaction.info));
  }
  async function finish(transaction) {
    await syncDirectory(root);
    guard(transaction);
    await unlink(journal);
    cached=undefined;
    // Once the journal is gone all new markers are visible. A post-commit
    // flush cannot turn this into a failed install and discard their files.
    await syncDirectory(root).catch(()=>{});
  }

  async function recover() {
    const active=pending();
    if (!active) return;
    const transaction={info:active.info,parent:stat(root)};
    for (const [id,{text,next}] of active.old) {
      guard(transaction);
      const file=marker(id), info=stat(file);
      const actual=readText(file,info,markerLimit);
      if (actual===text) continue;
      // Don't overwrite unrelated files, even when recovering a stale journal.
      check(hash(actual)===next);
      await atomicFile(file,text,0o600,{beforeReplace(){
        guard(transaction);
        check(same(info,stat(file)));
      }});
    }
    await finish(transaction);
  }

  async function commit(records) {
    check(records instanceof Map && records.size>0 && records.size<=limits.count);
    const parent=stat(root);
    check(parent?.isDirectory() && !stat(journal));
    const entries=[], changes=[];
    let originalBytes=0, nextBytes=0;
    for (const [id,value] of records) {
      check(validId(id));
      const file=marker(id), info=stat(file);
      const before=readText(file,info,markerLimit), after=JSON.stringify(value);
      record(before);
      record(after);
      const row=[id,before,hash(after)];
      originalBytes+=Buffer.byteLength(JSON.stringify(row))+1;
      nextBytes+=Buffer.byteLength(after);
      check(originalBytes<=journalLimit && nextBytes<=journalLimit);
      entries.push(row);
      changes.push({file,info,after});
    }
    const data=JSON.stringify({schema:1,entries,digest:hash(JSON.stringify(entries))});
    check(Buffer.byteLength(data)<=journalLimit);
    await atomicFile(journal,data,0o600,{beforeReplace:()=>guard({parent})});
    const transaction={parent,info:stat(journal)};
    try {
      check(transaction.info?.isFile());
      await syncDirectory(root);
      for (const {file,info,after} of changes) {
        await atomicFile(file,after,0o600,{beforeReplace(){
          guard(transaction);
          check(same(info,stat(file)));
        }});
      }
      await finish(transaction);
    } catch (error) {
      try { await recover(); }
      catch (failure) {
        throw new AggregateError([error,failure],'插件组更新中断，正在沿用原有版本。请检查安装目录后重试。');
      }
      throw error;
    }
  }
  return {commit,recover,read};
}
