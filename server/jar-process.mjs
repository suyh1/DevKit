import { observeServiceExit } from './jar-runtime.mjs';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, readlink, realpath, stat, access } from 'node:fs/promises';
import path from 'node:path';

const execute = promisify(execFile);
export const pathKey = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
export const powerShellError = value => (value || '').replace(/#< CLIXML\s*/g, '').replace(/<Objs[\s\S]*?<\/Objs>/g, '').trim();
async function ps(script) {
  script = "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false); $ProgressPreference='SilentlyContinue'; try { " + script + "; exit 0 } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }";
  try { return await execute(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, timeout: 6000, maxBuffer: 1024 * 1024 }); }
  catch (error) { throw new Error(powerShellError(error.stderr) || 'Windows 进程操作失败或超时。'); }
}
export async function protectSupervisorFile(filename) {
  if (process.platform !== 'win32') return;
  const literal = "'" + filename.replaceAll("'", "''") + "'";
  await ps(`$ErrorActionPreference='Stop'; $acl=New-Object System.Security.AccessControl.FileSecurity; $acl.SetAccessRuleProtection($true,$false); $user=[Security.Principal.WindowsIdentity]::GetCurrent().User; $system=New-Object System.Security.Principal.SecurityIdentifier('S-1-5-18'); $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($user,'FullControl','Allow'))); $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($system,'FullControl','Allow'))); [IO.File]::SetAccessControl(${literal},$acl)`);
}
export async function detectJava({ executable = '', env = process.env, resolveHome = false } = {}) {
  const name = process.platform === 'win32' ? 'java.exe' : 'java';
  const candidates = executable ? [executable] : [env.JAVA_HOME && path.join(env.JAVA_HOME, 'bin', name), ...(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean).map(dir => path.join(dir.replace(/^"|"$/g, ''), name))].filter(Boolean);
  for (const candidate of [...new Set(candidates)]) {
    try {
      if (!path.isAbsolute(candidate) || /[\0\r\n]/.test(candidate)) continue;
      const resolved = await realpath(candidate);
      if (!(await stat(resolved)).isFile() || (process.platform === 'win32' && path.extname(resolved).toLowerCase() !== '.exe')) continue;
      await access(resolved, process.platform === 'win32' ? 0 : 1);
      const args = resolveHome ? ['-XshowSettings:properties', '-version'] : ['-version'];
      const { stdout, stderr } = await execute(resolved, args, { windowsHide: true, timeout: 3500, maxBuffer: 65536, shell: false });
      const output = (stdout + stderr).trim();
      const version = output.match(/(?:java|openjdk)\s+version\s+"[^"\r\n]+"[^\r\n]*/i);
      if (!version) continue;
      const javaHome = resolveHome && output.match(/^\s*java\.home = (.+)$/m)?.[1].trim();
      const actual = javaHome && path.isAbsolute(javaHome) && await realpath(path.join(javaHome, 'bin', name)).catch(() => '');
      return { found: true, executable: actual || resolved, version: version[0], output };
    } catch { /* Try the next configured location. */ }
  }
  return { found: false, executable: '', version: '', output: executable ? '指定 Java 不可用，请检查路径与执行权限。' : '未检测到 Java，请安装 JRE/JDK 并设置 JAVA_HOME 或 PATH，也可为此 JAR 指定 Java。' };
}

// Parse the quoting used by Windows CreateProcess/CommandLineToArgvW.
export function windowsArguments(command) {
  const result = []; let token = '', quoted = false, active = false;
  for (let i = 0; i < command.length; i++) {
    let c = command[i];
    if (c === '\\') {
      let count = 1; while (command[i + 1] === '\\') { count++; i++; }
      if (command[i + 1] === '"') {
        token += '\\'.repeat(Math.floor(count / 2)); i++;
        if (count % 2) token += '"'; else quoted = !quoted;
      } else token += '\\'.repeat(count);
      active = true; continue;
    }
    if (c === '"') { quoted = !quoted; active = true; }
    else if (/\s/.test(c) && !quoted) { if (active) result.push(token); token = ''; active = false; }
    else { token += c; active = true; }
  }
  if (active) result.push(token);
  return result;
}
export function matchesJar(item, info, identity) {
  if (!info || info.unknown || !info.executable || !Array.isArray(info.args)) return false;
  const index = info.args.indexOf('-jar');
  if (index < 0 || !info.args[index + 1] || !path.isAbsolute(info.args[index + 1]) || pathKey(info.args[index + 1]) !== pathKey(item.jar)) return false;
  return !!identity && identity.pid === info.pid && sameProcessBirth(identity, info) && pathKey(identity.executable) === pathKey(info.executable) && pathKey(identity.jar) === pathKey(item.jar);
}
function parseDarwinCpuTime(value) {
  const [daysPart, rest] = value.includes('-') ? value.split('-') : ['0', value];
  const parts = rest.split(':').map(Number);
  if (parts.some(Number.isNaN)) return 0;
  const seconds = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
  return Number(daysPart) * 86400 + seconds;
}
export function sameProcessBirth(record, live) {
  if (!record || !live || live.unknown || !record.created || record.created !== live.created) return false;
  if (record.birthId) return record.birthId === live.birthId;
  // Legacy macOS records stored whole seconds. A later birth cannot be the process we launched.
  if (live.birthId && record.startedAt) {
    const recordedAt = Date.parse(record.startedAt);
    return Number.isFinite(recordedAt) && Math.floor(Number(live.birthId) / 1000) <= recordedAt;
  }
  return true;
}

// Use only for a single read-only status request. Lifecycle operations still
// inspect live identities independently immediately before signalling a PID.
export async function inspectWindowsProcesses(pids) {
  const result = new Map(), live = [];
  for (const pid of new Set(pids)) {
    if (!Number.isSafeInteger(pid) || pid <= 1) continue;
    try { process.kill(pid, 0); live.push(pid); }
    catch (error) { result.set(pid, error.code === 'ESRCH' ? null : { pid, unknown: true }); }
  }
  // Bound both the WQL condition count and the PowerShell response. If a
  // query fails or omits a PID, let the caller retry that PID individually.
  for (let offset = 0; offset < live.length; offset += 32) {
    const group = live.slice(offset, offset + 32);
    const filter = group.map(pid => 'ProcessId=' + pid).join(' OR ');
    try {
      const { stdout } = await ps(`$ErrorActionPreference='Stop'
        $rows = @(Get-CimInstance Win32_Process -Filter '${filter}' | ForEach-Object {
          $p = $_
          @{pid=[int]$p.ProcessId; executable=$p.ExecutablePath; commandLine=$p.CommandLine;
            created=$p.CreationDate.ToUniversalTime().Ticks.ToString();
            uptime=([DateTime]::UtcNow-$p.CreationDate.ToUniversalTime()).TotalSeconds;
            memory=[double]$p.WorkingSetSize;
            cpuSeconds=([double]$p.KernelModeTime+[double]$p.UserModeTime)/10000000}
        })
        ConvertTo-Json -InputObject $rows -Compress`);
      for (const row of JSON.parse(stdout.replace(/^\uFEFF/, ''))) {
        if (group.includes(row.pid)) result.set(row.pid, { ...row, args: windowsArguments(row.commandLine || '') });
      }
    } catch { /* Individual inspection remains available. */ }
  }
  return result;
}

export async function statusInventory(items, concurrency, runtime, prepare, finish) {
  async function map(values, work) {
    const result = new Array(values.length);
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, async () => {
      while (cursor < values.length) {
        const index = cursor++;
        result[index] = await work(values[index]);
      }
    }));
    return result;
  }
  if (!runtime.inspectMany || items.length < 2)
    return map(items, async item => finish(await prepare(item), runtime.inspect));
  const rows = await map(items, prepare);
  const pids = [...new Set(rows.flatMap(row => row.pids || []).filter(pid => Number.isSafeInteger(pid) && pid > 1))];
  let samples;
  if (pids.length) {
    try { samples = await runtime.inspectMany(pids); }
    catch { /* Fall back to bounded individual inspection. */ }
  }
  const inspect = pid => samples?.has(pid) ? samples.get(pid) : runtime.inspect(pid);
  return map(rows, row => finish(row, inspect));
}

export async function inspectJava(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 1) return null;
  try {
    process.kill(pid, 0);
    if (process.platform === 'linux') {
      const exeLink = `/proc/${pid}/exe`;
      const [target, cmd, raw, status, uptime] = await Promise.all([readlink(exeLink), readFile(`/proc/${pid}/cmdline`, 'utf8'), readFile(`/proc/${pid}/stat`, 'utf8'), readFile(`/proc/${pid}/status`, 'utf8'), readFile('/proc/uptime', 'utf8')]);
      const fields = raw.slice(raw.lastIndexOf(')') + 2).trim().split(/\s+/);
      if (['Z', 'X'].includes(fields[0])) return null;
      // Linux keeps the old inode executable after a package upgrade unlinks it.
      // A real filename can also end in " (deleted)". Preserve it when still linked.
      const marker = ' (deleted)';
      const executableDeleted = target.endsWith(marker) && (await stat(exeLink)).nlink === 0;
      const executable = executableDeleted ? target.slice(0, -marker.length) : target;
      // Linux exports start time in clock ticks; getconf provides the platform rate.
      const ticks = await clockTicks();
      return { pid, executable, executableDeleted, args: cmd.split('\0').slice(0, -1), created: fields[19], uptime: Math.max(0, Number(uptime.split(' ')[0]) - Number(fields[19]) / ticks), memory: Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1] || 0) * 1024, cpuSeconds: (Number(fields[11]) + Number(fields[12])) / ticks };
    }
    if (process.platform === 'darwin') {
      const { darwinIdentity } = await import('./darwin-process.mjs');
      try {
        const [identity, meta] = await Promise.all([
          darwinIdentity(pid),
          execute('/bin/ps', ['-ww', '-p', String(pid), '-o', 'stat=,rss=,cputime='],
            { timeout: 3000, maxBuffer: 65536, env: { LC_ALL: 'C' } }),
        ]);
        const [state, rss, cpu] = meta.stdout.trim().split(/\s+/);
        if (state?.startsWith('Z')) return null;
        if (!state || !Number.isFinite(Number(rss)) || !cpu) return { pid, unknown: true };
        return { pid, ...identity, uptime: Math.max(0, Date.now() / 1000 - Number(identity.created)),
          memory: Number(rss) * 1024, cpuSeconds: parseDarwinCpuTime(cpu) };
      } catch {
        // Missing tooling/permissions is an unknown identity, never evidence of an exit.
        try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') return null; }
        const state = await execute('/bin/ps', ['-p', String(pid), '-o', 'stat='], { timeout: 1500 }).catch(() => null);
        return state?.stdout.trim().startsWith('Z') ? null : { pid, unknown: true };
      }
    }
    if (process.platform === 'win32') {
      const { stdout } = await ps(`$ErrorActionPreference='Stop'; $p=Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if($p){@{pid=[int]$p.ProcessId;executable=$p.ExecutablePath;command=$p.CommandLine;created=$p.CreationDate.ToUniversalTime().Ticks.ToString();uptime=([DateTime]::UtcNow-$p.CreationDate.ToUniversalTime()).TotalSeconds;memory=[double]$p.WorkingSetSize;cpuSeconds=([double]$p.KernelModeTime+[double]$p.UserModeTime)/10000000}|ConvertTo-Json -Compress}`);
      if (!stdout.trim()) return null;
      const info = JSON.parse(stdout.replace(/^\uFEFF/, ''));
      return { ...info, args: windowsArguments(info.command || '') };
    }
    return { pid, unknown: true };
  } catch (error) {
    if (error.code === 'ESRCH' || error.code === 'ENOENT') return null;
    return { pid, unknown: true };
  }
}
let ticksPromise;
function clockTicks() {
  return ticksPromise ||= execute('getconf', ['CLK_TCK'], { timeout: 3000 }).then(({ stdout }) => {
    const value = Number(stdout.trim()); if (!(value > 0)) throw new Error('无法读取系统时钟频率'); return value;
  }).catch(error => { ticksPromise = undefined; throw error; });
}
// A managed launcher acknowledges only after containment and the business spawn succeed.
export function waitForLaunch(child, job) {
  return new Promise((resolve, reject) => {
    const timer = job && setTimeout(() => { child.kill(); finish(new Error('建立服务进程组超时。')); }, 20000);
    const spawned = () => { if (!job) finish(); };
    const reply = value => value.ready ? finish(null, value.pid) : finish(new Error(value.error || '服务启动失败。'));
    const exited = () => finish(new Error('服务启动进程提前退出。'));
    function finish(error, pid) {
      clearTimeout(timer);
      child.off('spawn', spawned).off('message', reply).off('exit', exited).off('error', finish);
      if (error) reject(error); else resolve(pid);
    }
    child.once('spawn', spawned).once('exit', exited).once('error', finish);
    if (job) child.once('message', reply);
  });
}
export async function launchJar(executable, args, cwd, output, env = process.env, job = false) {
  const child = spawn(executable, args, { cwd, env: job ? { ...env, ELECTRON_RUN_AS_NODE: '1' } : env, detached: true, windowsHide: true, stdio: ['ignore', output ?? 'ignore', output ?? 'ignore', ...(job ? ['ipc'] : [])], shell: false });
  const observation = observeServiceExit(child, job);
  let exit;
  child.on('exit', (code, signal) => { exit = { code, signal }; });
  const businessPid = await waitForLaunch(child, job);
  child.unref();
  return { pid: child.pid, businessPid, exit: () => exit, ...observation };
}
export async function signalJava(pid, force, created, job = false) {
  if (process.platform === 'win32') {
    // Re-check creation time inside the OS operation as well as in the manager.
    if (!/^\d+$/.test(created)) throw new Error('进程创建标识无效。');
    await ps(`$ErrorActionPreference='Stop'; $p=Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if(!$p -or $p.CreationDate.ToUniversalTime().Ticks.ToString() -ne '${created}'){throw 'Process identity changed'}; Stop-Process -Id ${pid}${force ? ' -Force' : ''} -ErrorAction Stop`);
  } else process.kill(pid, force ? (job ? 'SIGUSR2' : 'SIGKILL') : 'SIGTERM');
}
