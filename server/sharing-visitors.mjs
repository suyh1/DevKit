import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import { appendFile, readFile, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { sharingServices, visitorName } from '../shared/sharing.mjs';
import { LIMITS } from '../shared/projects.mjs';

const fail = message => { throw new Error(message); };
const closed = { version: 1, mode: 'closed' };
const readOnly = enabled => ({ enabled, edit: false, probe: false, configBackup: false });

// Missing means the legacy, service-wide grant. Never interpret an empty
// selection, invalid identifier or newer version as a service-wide grant.
function checkedScope(value) {
  if (value?.version !== 1) fail('项目范围版本无效，请重新选择。');
  if (value.mode === 'closed' || value.mode === 'inherit') return { version: 1, mode: value.mode };
  if (value.mode !== 'selected' || !Array.isArray(value.allow) ||
      value.allow.length > LIMITS.projects * LIMITS.profiles ||
      !value.allow.every(key => typeof key === 'string' && /^[\w-]{1,80}:[\w-]{1,80}$/.test(key)))
    fail('项目范围无效，请重新选择档案和项目。');
  return { version: 1, mode: 'selected', allow: [...new Set(value.allow)].sort() };
}

// Older hosts only read services. Store restricted project grants as disabled
// there, so a downgrade cannot silently reopen the entire project directory.
export function storeVisitor(visitor) {
  const scope = visitor.projectScope;
  if (!scope || scope.mode !== 'selected') return visitor;
  return {
    ...visitor, services: { ...visitor.services, projects: readOnly(false) },
    projectScope: { ...scope, active: visitor.services.projects.enabled },
  };
}

export function restoreVisitor(visitor) {
  if (!Object.hasOwn(visitor, 'projectScope')) return visitor;
  let scope;
  try { scope = checkedScope(visitor.projectScope); }
  catch { scope = closed; }
  if (scope.mode === 'inherit') return { ...visitor, projectScope: scope };
  const active = scope.mode === 'selected' && visitor.projectScope.active === true;
  return { ...visitor, projectScope: scope, services: { ...visitor.services, projects: readOnly(active) } };
}

// Limit the memory-hard jobs running in libuv and leave room for file I/O.
// A queue slot transfers directly to the next waiter on completion.
const derive = promisify(scrypt);
const waiting = [];
let running = 0;
async function passwordHash(password, salt) {
  if (running < 2) running++;
  else {
    if (waiting.length >= 16) throw Object.assign(Error('请求过多，请稍后重试。'),{status:429});
    await new Promise(resolve => waiting.push(resolve));
  }
  try { return await derive(password, salt, 32); }
  finally {
    const resume = waiting.shift();
    if (resume) resume();
    else running--;
  }
}
export async function passwordRecord(password, existing) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) fail('访问口令需为 8–128 字符。');
  if (existing?.hash && await matchesPassword(password, existing))
    return { salt: existing.salt, hash: existing.hash };
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: (await passwordHash(password, salt)).toString('hex') };
}
export async function matchesPassword(password, record) {
  if (typeof password !== 'string' || password.length > 128) return false;
  const salt = record?.salt || '50f37b4a5efdf908a02b730b73595b5d';
  const hash = /^[a-f0-9]{64}$/.test(record?.hash || '') ? record.hash : '0'.repeat(64);
  return timingSafeEqual(await passwordHash(password, salt), Buffer.from(hash, 'hex')) && !!record;
}
export async function updateVisitors(input, previous = [], declarations) {
  if (input === undefined) return previous;
  if (!Array.isArray(input) || input.length > 30) fail('最多配置 30 名访客。');
  const names = new Set();
  const rows = [];
  for (const item of input) {
    const name = visitorName(item?.name);
    if (!name || names.has(name)) fail('访客名称必须唯一，仅可用字母、数字、下划线、点和短横线。');
    names.add(name);
    const existing = previous.find(record => record.name === name);
    // Replacing a row with a newly created visitor of the same name must
    // never inherit credentials or resume that visitor's open drafts.
    const previousCredentials = item.hasPassword === false ? undefined : existing;
    const credentials = item.password ? await passwordRecord(item.password, previousCredentials) : previousCredentials;
    if (!credentials) fail(`请设置访客 ${name} 的访问口令。`);
    const services = sharingServices({ services: item.services }, declarations);
    const value = item.projectScope === undefined ? existing?.projectScope : item.projectScope;
    const scope = value === undefined ? undefined : checkedScope(value);
    if (scope && scope.mode !== 'inherit') services.projects = readOnly(scope.mode === 'selected' && services.projects.enabled);
    rows.push({ name, salt: credentials.salt, hash: credentials.hash, services, ...(item.remoteAdmin === true && { remoteAdmin: true }), ...(scope && { projectScope: scope }) });
  }
  return rows;
}
export function createSharingAudit(directory) {
  return createAuditLog(path.join(directory, 'sharing', 'sharing-audit.jsonl'));
}

function peerAddress(value) {
  // Only bare IP literals. In particular, never persist an interface name or port.
  if (typeof value !== 'string' || value.length > 45 || value.includes('%') || !isIP(value)) return;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(value);
  return mapped ? mapped[1] : value;
}

export function createAuditLog(file) {
  let writes = Promise.resolve();
  return {
    flush: () => writes,
    record(visitor, action, outcome, detail, sourceAddress) {
      const entry = JSON.stringify({ at: new Date().toISOString(), visitor, action, outcome, detail, sourceAddress: peerAddress(sourceAddress) }) + '\n';
      writes = writes.then(async () => {
        const info = await stat(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
        if (info?.size >= 256 * 1024) await rename(file, file + '.previous');
        await appendFile(file, entry, { mode: 0o600 });
      }).catch(() => {});
      return writes;
    },
    async recent() {
      await writes;
      const contents = await Promise.all([file + '.previous', file].map(filename => readFile(filename, 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; return ''; })));
      return contents.join('').trim().split('\n').filter(Boolean).slice(-100).reverse().map(line => {
        const row = JSON.parse(line);
        if (row && Object.hasOwn(row, 'sourceAddress')) {
          const address = peerAddress(row.sourceAddress);
          if (address) row.sourceAddress = address;
          else delete row.sourceAddress;
        }
        return row;
      });
    },
  };
}
