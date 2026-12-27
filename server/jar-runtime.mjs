import { readFile } from 'node:fs/promises';
import { totalmem } from 'node:os';
import { posix } from 'node:path';

// Only the parent that observed the exit can timestamp it. In particular,
// discovering that a previously known PID is missing is not an exit event.
export function observeServiceExit(child, job) {
  let event, resolve;
  const ended = new Promise(done => { resolve = done; });
  if (job) child.on('message', message => {
    if (message?.businessExit) event = message.businessExit;
  });
  child.once('exit', (code, signal) => {
    if (!job) event = { code, signal, at: new Date().toISOString() };
    resolve(event);
  });
  return { ended, event: () => event };
}

// Keep only public, typed values. Never forward the identity file or arbitrary
// child messages, including a signal string supplied by an older launcher.
export function exitFields(event) {
  const fields = {};
  if (Number.isInteger(event?.code) && Number.isSafeInteger(event.code)) fields.exitCode = event.code;
  if (typeof event?.signal === 'string' && /^SIG[A-Z0-9]{1,12}$/.test(event.signal)) fields.exitSignal = event.signal;
  if (typeof event?.at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(event.at) && Number.isFinite(Date.parse(event.at)))
    fields.exitedAt = event.at;
  return fields;
}

const pathOf = value => value.replace(/\\(040|011|012|134)/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
const contained = (root, path) => path === root || path.startsWith(root === '/' ? '/' : root + '/');

// Resolve the target process's hierarchy in the manager's mount namespace.
// Ignore cgroup v2 memory.high (throttling) and the v1 unlimited sentinel.
export async function cgroupLimit(membership, mounts, read = readFile) {
  const lines = membership.trimEnd().split('\n');
  const v1 = lines.find(line => line.split(':')[1]?.split(',').includes('memory'));
  const entry = v1 || lines.find(line => line.startsWith('0::'));
  if (!entry) return;
  const group = entry.replace(/^\d+:[^:]*:/, '');
  if (!group.startsWith('/') || posix.normalize(group) !== group || group.split('/').includes('..')) return;
  for (const line of mounts.split('\n')) {
    const [left, right] = line.split(' - ');
    if (!right) continue;
    const [type, , options] = right.split(' ');
    if (v1 ? type !== 'cgroup' || !options?.split(',').includes('memory') : type !== 'cgroup2') continue;
    const [, , , root, mount] = left.split(' ').map(pathOf);
    if (!mount || !contained('/sys/fs/cgroup', mount) || !contained(root, group)) continue;
    let dir = posix.join(mount, posix.relative(root, group));
    let limit = Infinity;
    for (let depth = 0; depth < 64 && contained(mount, dir); depth++) {
      let raw;
      try { raw = (await read(posix.join(dir, v1 ? 'memory.limit_in_bytes' : 'memory.max'), 'utf8')).trim(); }
      catch (error) {
        // The real unified root has controllers but no memory.max. A missing
        // delegated controller or inaccessible ancestor cannot imply infinity.
        if (error.code !== 'ENOENT' || v1 || dir !== mount || root !== '/' ||
            !(await read(posix.join(dir, 'cgroup.controllers'), 'utf8')).split(/\s+/).includes('memory')) throw error;
        raw = 'max';
      }
      if (raw !== 'max' || v1) {
        if (!/^\d+$/.test(raw)) return;
        const value = Number(raw);
        if (Number.isSafeInteger(value)) limit = Math.min(limit, value);
        else if (!v1 || value < 2 ** 60) return;
      }
      if (dir === mount) return Number.isFinite(limit) ? limit : root === '/' ? null : undefined;
      dir = posix.dirname(dir);
    }
    return;
  }
}

export async function serviceMemory(sample, { platform = process.platform, read = readFile, capacity = totalmem } = {}) {
  if (!Number.isSafeInteger(sample.pid) || sample.pid < 2 || !sample.created) return {};
  const result = {};
  try {
    const physical = capacity();
    if (Number.isSafeInteger(physical) && physical > 0) result.physicalMemory = physical;
    // Neither macOS's advisory RSS limit nor Windows's physical capacity
    // represents a hard per-process quota. Report capacity on its own.
    if (platform !== 'linux') return result;
    const base = '/proc/' + sample.pid;
    const membership = await read(base + '/cgroup', 'utf8');
    const limit = await cgroupLimit(membership, await read('/proc/self/mountinfo', 'utf8'), read);
    if (limit === undefined || membership !== await read(base + '/cgroup', 'utf8')) return result;
    const stat = await read(base + '/stat', 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/);
    if (sample.created !== fields[19] || ['Z', 'X'].includes(fields[0])) return result;
    result.cgroupMemoryLimit = limit;
  } catch { /* A missing controller or denied read must never block service management. */ }
  return result;
}
