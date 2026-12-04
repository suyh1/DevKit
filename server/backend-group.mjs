import { execFile } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { promisify } from 'node:util';

const execute = promisify(execFile);

// Legacy launch records contain wall-clock launch time and per-boot clock ticks.
export async function launchedThisBoot(identity) {
  const startedAt = Date.parse(identity.startedAt);
  if (!Number.isFinite(startedAt)) return false;
  if (process.platform === 'darwin') {
    const { stdout } = await execute('sysctl', ['-n', 'kern.boottime'], { timeout: 3000, maxBuffer: 16384 });
    const bootTime = stdout.match(/\bsec\s*=\s*(\d+)/)?.[1];
    return !!bootTime && startedAt >= Number(bootTime) * 1000;
  }
  const stat = await readFile('/proc/stat', 'utf8');
  const bootTime = stat.match(/^btime (\d+)$/m)?.[1];
  return !!bootTime && startedAt >= Number(bootTime) * 1000;
}

// backend-job starts the business entry as both session and process group leader.
export async function groupMembers(group) {
  if (!Number.isSafeInteger(group) || group <= 1) throw new Error('业务进程组标识无效。');
  try { process.kill(-group, 0); }
  catch (error) { if (error.code === 'ESRCH') return []; throw error; }
  const members = [];
  if (process.platform === 'darwin') {
    const { stdout } = await execute('/bin/ps', ['-axo', 'pid=,pgid=,stat='],
      { timeout: 3500, maxBuffer: 512 * 1024, env: { LC_ALL: 'C' } });
    const pids = [];
    for (const line of stdout.trim().split('\n')) {
      const [pid, pgid, status] = line.trim().split(/\s+/);
      if (Number(pgid) === group && !status.startsWith('Z')) pids.push(Number(pid));
    }
    if (pids.length) {
      const { darwinGroupBirths } = await import('./darwin-process.mjs');
      for (const [pid, birth] of await darwinGroupBirths(group, pids)) {
        if (birth === 'zombie' || birth === 'moved') continue;
        if (birth) members.push({ pid, created: birth[0], birthId: birth[1] });
        else {
          try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') continue; throw error; }
          throw new Error('无法核实业务进程组成员的启动时间。');
        }
      }
    }
    return members;
  }
  for (const name of await readdir('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    let raw;
    try { raw = await readFile('/proc/' + name + '/stat', 'utf8'); }
    catch (error) { if (error.code === 'ENOENT' || error.code === 'ESRCH') continue; throw error; }
    const fields = raw.slice(raw.lastIndexOf(')') + 2).split(' ');
    if (+fields[2] === group && +fields[3] === group && !['Z', 'X'].includes(fields[0]))
      members.push({ pid: Number(name), created: fields[19] });
  }
  return members;
}

export function hasGroupWitness(identity, members) {
  const recorded = new Map((identity.stopWitnesses || []).map(member => [member.pid, member]));
  if (!recorded.has(identity.business.pid)) recorded.set(identity.business.pid, identity.business);
  return members.some(member => {
    const witness = recorded.get(member.pid);
    return !!witness && !!member.created && witness.created === member.created && (!witness.birthId || witness.birthId === member.birthId);
  });
}
