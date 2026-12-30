import { decodeLogText } from './log-text.mjs';
import { mkdir, readFile, writeFile, rename, unlink, open, stat, realpath, lstat } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { acquireProjectLock } from './project-lock.mjs';
import { detectJava, inspectJava, launchJar, signalJava, pathKey, sameProcessBirth, inspectWindowsProcesses, statusInventory } from './jar-process.mjs';
import { normalizePolicies, effectiveEnvironment, probeHealth } from './jar-policies.mjs';
import { clearSupervisorResult, readSupervisorResult, supervisorPath, supervisorRequest, supervisorResultPath, launchSupervisor } from './jar-supervisor-client.mjs';
import { serviceMemory, exitFields } from './jar-runtime.mjs';
import { createJarAutostart } from './jar-autostart.mjs';
import { discoverRuntimes } from './runtime-discovery.mjs';
import { groupMembers, hasGroupWitness, launchedThisBoot } from './backend-group.mjs';
import { jarConfigs } from './jar-configs.mjs';
import { createReplacements, replacementActions } from './jar-replacement.mjs';
import { batchActions, guardedActions, createJarBatches, createStartGuard } from './jar-batches.mjs';

import { isJar, serviceEntry, serviceDirectory, projectScripts, validScript, resolveNode, detectNpm, checkProgram, launchSpec, matchesService, launchIdentity, jobRunner } from './backend-launch.mjs';

const message = error => error.message || String(error);
function absolute(value, label) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.length > 12000 || /[\0\r\n]/.test(value)) throw new Error(`${label}需要本机绝对路径。`);
  return path.resolve(value);
}
function fileName(value, fallback, extension) {
  const name = value || fallback;
  if (typeof name !== 'string' || name.length > 200 || /[\\/:*?"<>|\x00-\x1f]/.test(name) || !name.toLowerCase().endsWith(extension) || /[. ]$/.test(name)) throw new Error(`请输入同目录下的 ${extension} 文件名。`);
  return name;
}
function argumentsList(value, jvm = false) {
  if (!Array.isArray(value) || value.length > 200 || value.some(arg => typeof arg !== 'string' || arg.length > 8000 || /[\0\r\n]/.test(arg))) throw new Error('启动参数需要字符串列表，每项一个参数。');
  if (jvm && value.some(arg => !arg.startsWith('-') || /^(?:-jar|-cp|-classpath|--class-path|--module|-m|--source|--$|--?version|--?help|-[h?]$)/.test(arg))) throw new Error('JVM 参数仅填写 -Xmx、-D 等选项，不含 -jar、类路径、主类或退出选项。');
  return value;
}
function normalize(item) {
  if (!item || typeof item !== 'object' || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 120) throw new Error('请填写 1–120 字的显示名称。');
  const id = item.id || randomUUID();
  const kind = item.kind ?? 'jar';
  let source, stem;
  if (kind === 'jar') {
    const jar = absolute(item.jar, 'JAR 路径');
    if (path.extname(jar).toLowerCase() !== '.jar') throw new Error('请选择 .jar 文件。');
    source = { jar }; stem = path.basename(jar, path.extname(jar));
  } else if (kind === 'npm') {
    if (!validScript(item.script)) throw new Error('请选择有效的 npm 脚本。');
    source = { kind, workDir: absolute(item.workDir, '项目目录'), script: item.script };
    if (item.nodePath) source.nodePath = absolute(item.nodePath, 'Node.js 路径');
  } else if (kind === 'program' || kind === 'script') {
    const program = absolute(item.program, '程序路径');
    if (process.platform === 'win32' && path.extname(program).toLowerCase() !== '.exe') throw new Error('请选择 Windows .exe 程序。');
    const script = kind === 'script' ? absolute(item.script, '脚本路径') : undefined;
    source = { kind, program, ...(script && { script }), workDir: absolute(item.workDir || path.dirname(script || program), '工作目录') };
  } else throw new Error('未知服务类型。');
  stem ??= 'devkit-' + id;
  const pidName = fileName(item.pidName, `${stem}.pid`, '.pid'), logName = fileName(item.logName, `${stem}.log`, '.log');
  if (!['file', 'silent', 'console'].includes(item.logMode)) throw new Error('请选择文件日志、控制台或静默模式。');
  const stopTimeout = Number(item.stopTimeout ?? 15);
  if (!Number.isInteger(stopTimeout) || stopTimeout < 1 || stopTimeout > 120) throw new Error('停止等待时间为 1–120 秒。');
  return { id, name: item.name.trim(), ...source, executable: kind === 'jar' && item.executable ? absolute(item.executable, 'Java 路径') : '', jvmArgs: kind === 'jar' ? argumentsList(item.jvmArgs || [], true) : [], appArgs: argumentsList(item.appArgs || []), logMode: item.logMode, pidName, logName, stopTimeout, ...normalizePolicies(item) };
}
export { normalize as normalizeJar };
export function jarPaths(item) {
  const directory = serviceDirectory(item);
  return { directory, pidPath: path.join(directory, item.pidName), logPath: path.join(directory, item.logName), identityPath: path.join(directory, `${item.pidName}.devkit.json`), supervisorPath: supervisorPath(item) };
}
function validatePaths(instances) {
  const entries = new Set(instances.map(item => pathKey(serviceEntry(item))));
  for (const item of instances) if (item.program) entries.add(pathKey(item.program));
  const jars = new Set(), files = new Set();
  for (const item of instances) {
    if (isJar(item)) {
      if (jars.has(pathKey(item.jar))) throw new Error('JAR 已登记。');
      jars.add(pathKey(item.jar));
    }
    const { pidPath, logPath, identityPath, supervisorPath } = jarPaths(item);
    for (const filename of [pidPath, logPath, identityPath, supervisorPath, supervisorResultPath(item)]) {
      const key = pathKey(filename);
      if (entries.has(key) || files.has(key)) throw new Error('服务入口或运行文件路径冲突。');
      files.add(key);
    }
  }
}
async function regular(filename) {
  try { if (!(await lstat(filename)).isFile()) throw new Error(`运行文件不是普通文件，拒绝操作：${filename}`); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
async function atomic(filename, data) {
  const temp = `${filename}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 });
    for (let attempt = 0; ; attempt++) {
      try { await rename(temp, filename); break; }
      catch (error) { if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 5) throw error; await delay(40 * (attempt + 1)); }
    }
  } finally { await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}
async function optional(filename, json = false) {
  await regular(filename);
  try {
    if ((await stat(filename)).size > 65536) throw new Error('运行记录文件过大。');
    const text = await readFile(filename, 'utf8'); return json ? JSON.parse(text) : text.trim();
  } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
export async function createJarManager(directory, dependencies = {}) {
  const inspectMany = process.platform === 'win32' && !dependencies.inspect ? inspectWindowsProcesses : undefined;
  const runtime = { detect: detectJava, inspect: inspectJava, inspectMany, launch: launchJar, signal: signalJava, delay, supervised: true, captureLogs: false, ...dependencies };
  const folder = path.join(directory, 'jar'); await mkdir(folder, { recursive: true });
  const unlock = await acquireProjectLock(folder), filename = path.join(folder, 'instances.json');
  const autostart = dependencies.autostart || createJarAutostart(filename);
  let state;
  try {
    try {
      state = JSON.parse(await readFile(filename, 'utf8'));
      if (state.schemaVersion !== 1 || !Number.isSafeInteger(state.revision) || state.revision < 0 || !Array.isArray(state.instances)) throw new Error('服务注册表格式无效。');
      const ids = new Set();
      for (const item of state.instances) {
        if (!/^[a-f0-9-]{36}$/.test(item.id) || ids.has(item.id)) throw new Error('服务标识无效或重复。');
        Object.assign(item, normalize(item)); ids.add(item.id);
      }
      validatePaths(state.instances);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      state = { schemaVersion: 1, revision: 0, instances: [] }; await atomic(filename, state);
    }
  } catch (error) { await unlock(); throw error; }
  let queue = Promise.resolve(), closed = false, pendingStatus;
  function enqueue(work) {
    const pending = queue.then(work);
    queue = pending.catch(() => {});
    return pending;
  }
  const replacements = createReplacements({ enqueue, stop, start, status, targetFor(item) {
    if (item.kind === 'npm') throw new Error('npm 项目以目录登记，没有单个服务文件。');
    const target = serviceEntry(item), key = pathKey(target);
    if (isJar(item) && path.extname(target).toLowerCase() !== '.jar') throw new Error('登记的 JAR 入口需要指向 .jar 文件。');
    if (state.instances.some(other => other.id !== item.id &&
      [serviceEntry(other), other.program, other.executable, other.nodePath].some(file => file && pathKey(file) === key)))
      throw new Error('此文件也被其他服务使用，请先核对服务入口。');
    return target;
  } });
  const children = new Map(), samples = new Map();
  let registry = new Map(state.instances.map(item => [item.id, item]));
  const batches = createJarBatches();
  const guard = createStartGuard({
    revision: () => state.revision, busy: id => replacements.busy(id), find, status, start,
    statuses: rows => statusInventory(rows, 4, runtime, prepareStatus, finishStatus),
  });
  // Persist only an observed event for the exact launch. A delayed exit must
  // never overwrite a later start, a re-registration or a reused PID.
  function watchExit(item, child, runId, paths) {
    children.set(item.id, { child, runId });
    child.ended?.then(event => {
      if (!event || closed) return;
      return enqueue(async () => {
        if (children.get(item.id)?.runId !== runId) return;
        const identity = await optional(paths.identityPath, true);
        if (identity?.serviceId !== item.id || identity.runId !== runId || identity.pid !== child.pid) return;
        identity.lastExit = { ...exitFields(event), runId };
        await atomic(paths.identityPath, identity);
      });
    }).catch(() => {}); // A failed history write must not change launch/stop behavior.
  }
  function lastExit(item, pid, identity) {
    if (!identity?.runId || identity.serviceId !== item.id || identity.pid !== pid ||
        (isJar(item) ? identity.jar !== item.jar : identity.kind !== item.kind)) return {};
    const current = children.get(item.id);
    if (current?.runId === identity.runId && current.child.pid === pid)
      return exitFields(current.child.event ? current.child.event() : current.child.exit());
    const saved = identity.lastExit;
    return saved?.runId === identity.runId
      ? exitFields({ code: saved.exitCode, signal: saved.exitSignal, at: saved.exitedAt }) : {};
  }
  const discoveries = new Map();
  const snapshot = () => ({ ...structuredClone(state), backendTypes: true, platform: process.platform, directory: folder });
  function find(id) { const item = registry.get(id); if (!item) throw new Error('服务记录不存在，请刷新列表。'); return item; }
  async function commit(instances, options) {
    const next = { ...state, revision: state.revision + 1, instances };
    await atomic(filename, next);
    state = next;
    guard.edited();
    registry = new Map(instances.map(item => [item.id, item]));
    return request('get', {}, options);
  }
  async function prepareStatus(item) {
    const paths = jarPaths(item), base = { id: item.id, ...paths, checkedAt: new Date().toISOString() };
    try {
      if (runtime.supervised) {
        const supervisor = await supervisorRequest(item) || await readSupervisorResult(item);
        if (supervisor) { base.supervision = supervisor.supervision; base.health = supervisor.health; }
        else base.health = { state: item.health.type === 'none' ? 'disabled' : 'unknown', detail: '启动或重启后启用独立健康监视' };
      }
      let fileInfo;
      try { fileInfo = await stat(serviceEntry(item)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      base.size = fileInfo?.size; base.fileMissing = !fileInfo?.isFile();
      const raw = await optional(paths.pidPath), identity = await optional(paths.identityPath, true);
      if (raw !== null && (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) <= 1))
        return { ...base, state: 'unknown', detail: 'PID 文件无效，拒绝运行操作。' };
      const pid = raw === null ? identity?.pid : Number(raw);
      return { item, base, pid, raw, identity, pids: [pid, identity?.business?.pid] };
    } catch (error) { return { ...base, state: 'unknown', detail: message(error) }; }
  }
  async function finishStatus(row, inspect) {
    if (row.state) return row;
    const { item, base, pid, raw, identity } = row;
    try {
      const info = pid && await inspect(pid);
      if (raw === null && info && !identity.stopped)
        return { ...base, state: 'unknown', pid, detail: 'PID 文件丢失，但记录的进程仍存在；请核对文件后再操作。' };
      if (!info && identity?.business && !identity.stopped) {
        const businessPid = identity.business.pid, live = await inspect(businessPid);
        if (raw !== null && (process.platform === 'linux' || process.platform === 'darwin') && !isJar(item) && identity.pid === pid &&
            identity.serviceId === item.id && identity.kind === item.kind && /^\d+$/.test(identity.business.created) &&
            (!live || sameProcessBirth(identity.business, live) || identity.stopWitnesses)) {
          const members = await groupMembers(businessPid);
          if (hasGroupWitness(identity, members) && await launchedThisBoot(identity))
            return { ...base, state: 'unknown', pid, businessPid, canStopGroup: true, detail: `启动进程已退出，已核实业务进程组 ${businessPid}。点击“停止”结束该组后即可重新启动。` };
          if (members.length)
            return { ...base, state: 'unknown', pid, businessPid, detail: `业务进程组 ${businessPid} 仍有成员，当前身份无法核实，请在目标主机检查进程树。` };
        }
        if (live && (live.unknown || sameProcessBirth(identity.business, live)))
          return { ...base, state: 'unknown', pid, businessPid, detail: `启动进程已退出。请在目标主机核对业务进程 PID ${businessPid} 的工作目录与进程树，通过该服务的停止方式结束后刷新。` };
      }
      if (raw === null)
        return { ...base, ...lastExit(item, pid, identity), state: identity && !identity.stopped ? 'exited' : 'stopped', detail: identity && !identity.stopped ? '进程已退出；请查看日志排查。' : '未运行' };
      if (!info) {
        const exit = lastExit(item, pid, identity);
        const reason = exit.exitCode != null ? '退出码 ' + exit.exitCode : exit.exitSignal;
        return { ...base, ...exit, state: identity?.stopped ? 'stopped' : 'exited', pid, detail: `PID 对应的进程已退出${reason ? `（${reason}）` : ''}；PID 文件已失效。` };
      }
      if (!matchesService(item, info, identity)) return { ...base, state: 'unknown', pid, detail: '进程身份不匹配或无法核实（旧脚本 PID、权限不足或 PID 复用），拒绝启动和终止。' };
      const business = identity.business && await inspect(identity.business.pid);
      const sample = identity.business ? (sameProcessBirth(identity.business, business) ? business : {}) : info;
      const previous = samples.get(item.id), now = Date.now();
      let cpu;
      if (previous && previous.pid === sample.pid && previous.created === sample.created && now > previous.at && Number.isFinite(sample.cpuSeconds)) cpu = Math.max(0, (sample.cpuSeconds - previous.seconds) / ((now - previous.at) / 1000) * 100);
      samples.set(item.id, { at: now, pid: sample.pid, created: sample.created, seconds: sample.cpuSeconds });
      return { ...base, ...await serviceMemory(sample), state: 'running', pid, uptime: info.uptime, memory: sample.memory, cpu, businessPid: sample.pid, executable: sample.executable, startedAt: identity.startedAt, detail: info.executableDeleted ? '运行程序文件已被更新或移除，原进程身份已确认，可正常停止。' : '服务进程身份已确认；业务是否就绪请检查应用日志。' };
    } catch (error) { return { ...base, state: 'unknown', detail: message(error) }; }
  }
  async function status(item) {
    return finishStatus(await prepareStatus(item), runtime.inspect);
  }
  async function log(item) {
    const { logPath } = jarPaths(item); await regular(logPath);
    let handle;
    try {
      handle = await open(logPath, 'r'); const info = await handle.stat();
      const length = Math.min(info.size, 128 * 1024), start = info.size - length, bytes = Buffer.alloc(length);
      const { bytesRead } = await handle.read(bytes, 0, length, start);
      let text = decodeLogText(bytes.subarray(0, bytesRead));
      if (start > 0) { const line = text.indexOf('\n'); if (line >= 0) text = text.slice(line + 1); }
      return { path: logPath, text, size: info.size, truncated: start > 0 };
    } catch (error) {
      if (error.code === 'ENOENT') return { path: logPath, text: '', size: 0, truncated: false };
      throw error;
    } finally { await handle?.close(); }
  }
  async function start(item, ensureCurrent) {
    const current = await status(item);
    if (!['stopped', 'exited'].includes(current.state)) throw new Error(current.state === 'running' ? '此服务已在运行。' : current.detail);
    if (runtime.supervised) {
      if (!isJar(item)) await launchSpec(item, runtime.detect);
      ensureCurrent?.();
      const result = await launchSupervisor(filename, item, runtime.launchDetached);
      return { output: result.output, status: await status(item) };
    }
    const target = await launchSpec(item, runtime.detect);
    const job = !isJar(item);
    const spec = job ? { executable: await realpath(process.execPath), args: [jobRunner, item.id, target.executable, ...target.args] } : target;
    const identityFields = { ...launchIdentity(item, spec), serviceId: item.id, runId: randomUUID() };
    const paths = jarPaths(item);
    for (const target of [paths.pidPath, paths.identityPath, ...(item.logMode === 'file' ? [paths.logPath] : [])]) await regular(target);
    ensureCurrent?.();
    // Only a PID proven absent may be cleared. Reserve with wx across managers.
    if (await optional(paths.pidPath) !== null) await unlink(paths.pidPath);
    const reservation = await open(paths.pidPath, 'wx', 0o600);
    let output, child, identity;
    try {
      if (item.logMode === 'file' && !runtime.captureLogs) output = await open(paths.logPath, 'a', 0o600);
      child = await runtime.launch(spec.executable, spec.args, paths.directory, output?.fd, target.env || effectiveEnvironment(item), job);
      watchExit(item, child, identityFields.runId, paths);
      await reservation.writeFile(String(child.pid));
      await reservation.sync();
      const startedAt = new Date().toISOString();
      // Replace any previous successful-stop record even when the new JVM exits immediately.
      await atomic(paths.identityPath, { pid: child.pid, ...identityFields, executable: spec.executable, created: null, startedAt, stopped: false });
      for (let attempt = 0; attempt < 12; attempt++) {
        const info = await runtime.inspect(child.pid);
        if (info && !info.unknown) {
          identity = { pid: child.pid, ...identityFields, executable: spec.executable, created: info.created, birthId: info.birthId, startedAt, stopped: false };
          if (!matchesService(item, info, identity)) throw new Error('启动的进程身份不符。');
          break;
        }
        if (child.exit()) break;
        await runtime.delay(150);
      }
      if (!identity) throw new Error('启动后进程已退出或无法核实身份，请检查服务入口、启动参数和日志。');
      if (child.businessPid) {
        const business = await runtime.inspect(child.businessPid);
        if (business?.created) identity.business = { pid: child.businessPid, created: business.created, birthId: business.birthId };
      }
      await atomic(paths.identityPath, identity);
      await runtime.delay(700);
      const result = await status(item);
      if (result.state !== 'running') throw new Error(`启动未能保持运行：${result.detail}`);
      return { status: result, output: `已启动 PID ${child.pid}。进程存活不代表业务就绪。` };
    } catch (error) {
      // Never kill an unidentified PID. Retain evidence for manual recovery.
      if (child) {
        const info = await runtime.inspect(child.pid);
        if (identity && matchesService(item, info, identity)) {
          await runtime.signal(child.pid, true, identity.created, !isJar(item)).catch(() => {});
        }
      } else await unlink(paths.pidPath).catch(() => {});
      throw error;
    } finally { await output?.close(); await reservation.close(); }
  }
  async function stop(item, force) {
    if (runtime.supervised) {
      const command = force ? 'force-stop' : 'stop';
      let supervised;
      try {
        supervised = await supervisorRequest(item, command, 150000);
      } catch (error) {
        // Workers started before the Linux update fix already cancel retries on stop,
        // but may then reject the still-running launcher because its inode is unlinked.
        if (error.message !== '启动进程已退出，业务进程仍存在。请核实后再启动。') throw error;
        const worker = await supervisorRequest(item);
        if (worker?.supervision?.state !== 'blocked' || worker.supervision.lastError !== error.message) throw error;
        await stopProcess(item, force, true);
        supervised = await supervisorRequest(item, command, 150000);
      }
      if (supervised) {
        const current = await status(item);
        if (current.canStopGroup) return stopGroup(item, current, force);
        if (current.state === 'running') return stopProcess(item, force, true);
        if (current.state === 'unknown') throw new Error(current.detail);
        return { status: current, output: supervised.output };
      }
    }
    const result = await stopProcess(item, force);
    if (runtime.supervised && result.status?.supervision?.active === false) {
      await clearSupervisorResult(item);
      result.status = await status(item);
    }
    return result;
  }
  async function stopProcess(item, force, requireDeletedExecutable = false) {
    const current = await status(item);
    if (['stopped', 'exited'].includes(current.state)) return { status: current, output: '进程已停止。' };
    if (current.canStopGroup) return stopGroup(item, current, force);
    if (current.state !== 'running') throw new Error(current.detail);
    const paths = jarPaths(item), identity = await optional(paths.identityPath, true);
    const info = await runtime.inspect(current.pid);
    if (!matchesService(item, info, identity)) throw new Error('操作前进程身份已变化，已取消。');
    if (requireDeletedExecutable && !info.executableDeleted) throw new Error('运行进程已变化，请刷新状态后重试。');
    await runtime.signal(current.pid, force, identity.created, !isJar(item));
    const deadline = Date.now() + item.stopTimeout * 1000;
    for (let attempt = 0; attempt < item.stopTimeout * 4 && Date.now() < deadline; attempt++) {
      let live = await runtime.inspect(current.pid);
      // Linux may clear cmdline while the exiting process still has an exe
      // link. Only the first post-signal sample can get one read-only retry.
      if (attempt === 0 && process.platform === 'linux' && live?.pid === current.pid &&
          sameProcessBirth(identity, live) && live.executable === identity.executable &&
          Array.isArray(live.args) && live.args.length === 0) {
        await runtime.delay(Math.min(25, Math.max(0, deadline - Date.now())));
        live = await runtime.inspect(current.pid);
        if (live && !matchesService(item, live, identity)) throw new Error('等待停止时进程身份无法核实，保留 PID 文件。');
      }
      if (!live || (!live.unknown && !sameProcessBirth(identity, live))) {
        // A launcher may crash during a requested stop, leaving its group alive.
        if ((process.platform === 'linux' || process.platform === 'darwin') && identity.business && (await groupMembers(identity.business.pid)).length) {
          const remaining = await status(item);
          if (remaining.canStopGroup) return stopGroup(item, remaining, force);
          throw new Error('业务进程组仍有成员，请核对目标主机后刷新。');
        }
        // On fast platforms the OS can report a dead PID before Node delivers
        // the exit callback. Give the observed child a short, bounded drain.
        const currentLaunch = children.get(item.id);
        if (currentLaunch && currentLaunch.runId === identity.runId && currentLaunch.child.ended) {
          await Promise.race([currentLaunch.child.ended, delay(500, undefined, { ref: false })]);
          identity.lastExit = { ...lastExit(item, current.pid, identity), runId: identity.runId };
        }
        identity.stopped = true; identity.stoppedAt = new Date().toISOString(); await atomic(paths.identityPath, identity);
        if (await optional(paths.pidPath) === String(current.pid)) await unlink(paths.pidPath);
        samples.delete(item.id);
        return { status: await status(item), output: force ? '已强制终止进程。' : '进程已停止。' };
      }
      if (!live.unknown && !matchesService(item, live, identity)) throw new Error('等待停止时进程身份无法核实，保留 PID 文件。');
      await runtime.delay(250);
    }
    throw new Error(`等待 ${item.stopTimeout} 秒仍未退出；可核对日志后选择“强制终止”。`);
  }
  async function stopGroup(item, current, force) {
    const paths = jarPaths(item), identity = await optional(paths.identityPath, true);
    const group = current.businessPid;
    if (identity?.serviceId !== item.id || identity.kind !== item.kind || identity.stopped || identity.pid !== current.pid ||
        identity.business?.pid !== group || await optional(paths.pidPath) !== String(current.pid) || await runtime.inspect(current.pid))
      throw new Error('启动记录已变化，请刷新状态。');
    const members = await groupMembers(group);
    if (!hasGroupWitness(identity, members) || !await launchedThisBoot(identity)) throw new Error('业务进程组身份已变化，请刷新状态。');
    // Keep witnesses across a timeout or desktop restart when npm exits before its children.
    identity.stopWitnesses = members.slice(0, 256);
    await atomic(paths.identityPath, identity);
    if (!hasGroupWitness(identity, await groupMembers(group))) throw new Error('业务进程组身份已变化，请刷新状态。');
    process.kill(-group, force ? 'SIGKILL' : 'SIGTERM');
    const deadline = Date.now() + item.stopTimeout * 1000;
    do {
      if (!(await groupMembers(group)).length) {
        identity.stopped = true; identity.stoppedAt = new Date().toISOString(); delete identity.stopWitnesses;
        await atomic(paths.identityPath, identity);
        if (await optional(paths.pidPath) === String(identity.pid)) await unlink(paths.pidPath);
        samples.delete(item.id);
        return { status: await status(item), output: '业务进程组已停止。' };
      }
      await runtime.delay(250);
    } while (Date.now() < deadline);
    throw new Error(`等待 ${item.stopTimeout} 秒仍未退出；可核对日志后选择“强制终止”。`);
  }
  const sessionKey = value => createHash('sha256').update(value || 'desktop').digest('hex');
  async function releaseConsoleSession(session) {
    if (!runtime.supervised) return;
    const items = state.instances.filter(item => item.logMode === 'console');
    const payload = { session: sessionKey(session) };
    let index = 0;
    await Promise.all(Array.from({ length: Math.min(items.length, 4) }, async () => {
      while (index < items.length) await supervisorRequest(items[index++], 'console-revoke', 3000, payload).catch(() => {});
    }));
  }
  async function request(action, value = {}, options = {}) {
    if (['command', 'detect', 'list-runtimes', 'detect-npm', 'health-check', 'monitor-probe', 'startup-install', 'startup-remove', 'console-claim', 'console-input', 'console-eof', 'console-release'].includes(action) && options.allowControl === false) throw new Error('未授予服务运行管理权限。');
    if (['upsert', 'remove', 'list-runtimes', 'detect-npm', 'check-program'].includes(action) && options.allowEdit === false) throw new Error('未授予服务编辑权限。');
    const selected = registry.get(action === 'upsert' ? value.instance?.id : value.id);
    if (options.allowBackend === false && (action === 'list-runtimes' && value.kind === 'node' || ['npm-scripts', 'detect-npm', 'check-program'].includes(action) || action === 'upsert' && !isJar(value.instance || {}) ||
        selected && !isJar(selected) && !['log-tail', 'console-read', 'startup-get', 'monitor-probe'].includes(action))) {
      throw Object.assign(new Error('未授予 npm 与可执行程序管理权限。'), { status: 403 });
    }
    if (guardedActions.includes(action)) return guard.request(action, value, options);
    if (replacementActions.includes(action)) {
      if (options.allowControl === false || options.allowEdit === false) throw Object.assign(new Error('替换文件需要编辑和运行管理权限。'), { status: 403 });
      if (['replace-begin', 'replace-restore', 'replace-finish', 'replace-start'].includes(action)) guard.invalidate(value.id);
      return replacements.request(action, find(value.id), value, options.session);
    }
    if (selected && replacements.busy(selected.id) && ['upsert', 'remove', 'command'].includes(action))
      throw new Error('正在替换服务文件，请完成或取消后再操作。');
    if (action === 'list-runtimes') {
      const kind = value.kind;
      if (!['java', 'node'].includes(kind)) throw new Error('未知运行时类型。');
      if (!discoveries.has(kind)) {
        const configured = kind === 'java'
          ? state.instances.filter(isJar).map(item => item.executable)
          : state.instances.filter(item => item.kind === 'npm').map(item => item.nodePath);
        discoveries.set(kind, discoverRuntimes(kind, { configured: configured.filter(Boolean) }).finally(() => discoveries.delete(kind)));
      }
      return discoveries.get(kind);
    }
    if (action === 'detect-npm') return detectNpm(value.searchPath, value.nodePath ? absolute(value.nodePath, 'Node.js 路径') : undefined);
    if (action === 'check-program') return checkProgram(absolute(value.program, '程序路径'));
    if (action === 'npm-scripts') {
      if (options.allowEdit === false) throw new Error('未授予编辑权限。');
      return projectScripts(absolute(value.directory, '项目目录'));
    }
    if (action === 'get') {
      const result = snapshot();
      result.backendTypes = options.allowBackend !== false;
      result.backendChecks = result.backendTypes;
      result.supportsNodePath = result.backendTypes;
      result.supportsScripts = result.backendTypes;
      result.runtimeDiscovery = true;
      result.fileReplacement = true;
      result.stagedReplacement = true;
      result.backupRestore = true;
      result.guardedStart = true;
      if (!result.backendTypes) result.instances = result.instances.filter(isJar);
      for (const item of result.instances) if (options.allowEdit === false) { item.env = {}; item.profiles = item.profiles.map(profile => ({ ...profile, env: {} })); item.jvmArgs = []; item.appArgs = []; }
      return result;
    }
    if (action.startsWith('console-')) {
      const item = find(value.id);
      if (item.logMode !== 'console') throw new Error('此应用未使用 console 模式。');
      if (!['console-read', 'console-claim', 'console-input', 'console-eof', 'console-release'].includes(action)) throw new Error('未知控制台操作。');
      if (typeof value.clientId !== 'string' || !/^[a-f0-9-]{36}$/.test(value.clientId)) throw new Error('控制台客户端标识无效。');
      const owner = `${sessionKey(options.session)}:${value.clientId}`;
      const result = await supervisorRequest(item, action, 8000, { cursor: value.cursor, generation: value.generation, text: value.text, owner, label: `${options.session ? '共享客户端' : '本机客户端'} ${value.clientId.slice(0, 6)}`, renew: options.allowControl !== false });
      if (!result) return { available: false, lease: null, inputOpen: false };
      if (result.lease) { const { owner: holder, ...lease } = result.lease; result.lease = { ...lease, mine: holder === owner }; }
      return { available: true, ...result };
    }
    if (action === 'detect') return runtime.detect({ executable: value.executable ? absolute(value.executable, 'Java 路径') : '' });
    if (action === 'statuses') {
      const visible = options.allowBackend === false ? state.instances.filter(isJar) : state.instances;
      // Read independent instances in parallel while keeping the entire
      // snapshot ordered with respect to start/stop and replacement writes.
      return statusInventory(visible, 4, runtime, prepareStatus, finishStatus);
    }
    if (action === 'log-tail') return log(find(value.id));
    if (['config-list', 'config-read', 'config-save', 'config-backup'].includes(action)) {
      if (options.allowEdit === false) throw new Error('未授予服务编辑权限。');
      if (action === 'config-save') guard.invalidate(value.id);
      return jarConfigs(folder, find(value.id), action, value, options);
    }
    if (action === 'upsert' || action === 'remove') {
      if (value.revision !== state.revision) throw new Error('列表已被修改，请刷新后重试。');
      if (action === 'remove') {
        const item = find(value.id), current = await status(item);
        if (!['stopped', 'exited'].includes(current.state) || current.supervision?.active) throw new Error('请先停止并确认进程状态后再移除。');
        const startup = await autostart.get(item);
        if (startup.enabled || startup.target || startup.error) throw new Error('请先关闭此服务的系统自启，再移除记录。');
        if (runtime.supervised && current.supervision?.active === false) {
          await supervisorRequest(item, 'retire', 15000);
          await clearSupervisorResult(item);
        }
        const updated = await commit(state.instances.filter(item => item.id !== value.id), options);
        // Only discard the stopped service's cached readings after a successful removal.
        samples.delete(item.id);
        children.delete(item.id);
        return updated;
      }
      const item = normalize(value.instance), existing = state.instances.find(old => old.id === item.id);
      if (!/^[a-f0-9-]{36}$/.test(item.id)) throw new Error('服务标识无效。');
      if (existing && (existing.kind || 'jar') !== (item.kind || 'jar')) throw new Error('已登记服务不能更换启动方式。');
      if (item.nodePath && item.nodePath !== existing?.nodePath) item.nodePath = await resolveNode(item.nodePath);
      const previous = existing ? await status(existing) : null;
      if (existing && (!['stopped', 'exited'].includes(previous.state) || previous.supervision?.active)) {
        const { name: a, ...before } = existing, { name: b, ...after } = item;
        if (!isDeepStrictEqual(before, after)) throw new Error('运行中或状态未确认时仅可修改显示名称，请先停止。');
      }
      if (isJar(item)) item.jar = await realpath(item.jar);
      else {
        item.workDir = await realpath(item.workDir);
        if (!(await stat(item.workDir)).isDirectory()) throw new Error('工作目录无效。');
        if (item.program) {
          item.program = await realpath(item.program);
          if (!(await stat(item.program)).isFile()) throw new Error('程序路径必须是文件。');
        }
        if (item.kind === 'script') item.script = await realpath(item.script);
        if (item.kind === 'npm' && !(await projectScripts(item.workDir)).includes(item.script)) throw new Error('package.json 中找不到所选 npm 脚本。');
      }
      if (!(await stat(serviceEntry(item))).isFile()) throw new Error('服务入口不是普通文件。');
      validatePaths([...state.instances.filter(old => old.id !== item.id), item]);
      if (runtime.supervised && existing && previous?.supervision?.active === false) {
        await supervisorRequest(existing, 'retire', 15000);
        await clearSupervisorResult(existing);
      }
      return commit(existing ? state.instances.map(old => old.id === item.id ? item : old) : [...state.instances, item], options);
    }
    if (action === 'command') {
      const item = find(value.id);
      guard.invalidate(item.id);
      if (value.command === 'start') return start(item);
      if (value.command === 'stop') return stop(item, false);
      if (value.command === 'force-stop') return stop(item, true);
      if (value.command === 'restart') { await stop(item, false); return start(item); }
      throw new Error('未知服务命令。');
    }
    if (action === 'health-check') {
      const item = find(value.id), current = await status(item);
      if (runtime.supervised) {
        const result = await supervisorRequest(item, 'health-check', (item.health.timeout + 10) * 1000);
        if (result) return result.health;
      }
      return current.state === 'running' ? probeHealth(item.health) : { state: 'stopped', detail: '服务进程未运行' };
    }
    if (action === 'monitor-probe') {
      const { health } = find(value.id);
      if (health.type === 'none') throw new Error('请先为关联服务配置 HTTP/TCP 健康检查。');
      const timeout = Number.isInteger(value.timeout) ? Math.max(1, Math.min(60, value.timeout)) : health.timeout;
      return probeHealth({ ...health, timeout });
    }
    if (action === 'startup-get') return autostart.get(find(value.id));
    if (action === 'startup-install') {
      const item = find(value.id);
      const spec = await launchSpec(item, runtime.detect);
      return autostart.install(isJar(item) ? { ...item, executable: spec.executable }
        : item.kind === 'npm' && process.platform !== 'win32' ? { ...item, startupPath: spec.env.PATH } : item, value.mode);
    }
    if (action === 'startup-remove') return autostart.remove(find(value.id));
    throw new Error('未知服务操作。');
  }
  const manager = {
    batches,
    request(action, value, options) {
      // Only the direct desktop IPC uses no options. Managed/forwarded calls
      // always supply a rights object, including when talking to an old peer.
      if (options === undefined && action.startsWith('config-')) options = { remoteAdmin: true };
      if (closed) return Promise.reject(new Error('服务管理器已关闭。'));
      if (batchActions.includes(action)) {
        return batches.request(action, value || {}, {
          owner: options?.session, control: options?.allowControl !== false, ensureCurrent: options?.ensureCurrent,
          resolve: host => !host && { profile: '', current: () => !closed, request: (name, data) => manager.request(name, data, options) },
        });
      }
      if (action === 'list-runtimes' || action.startsWith('console-')) return request(action, value, options);
      if (action === 'statuses' && !value?.id) {
        const backend = options?.allowBackend !== false;
        if (pendingStatus?.barrier === queue && pendingStatus.backend === backend)
          return pendingStatus.result.then(items => structuredClone(items));
        const result = enqueue(() => request(action, value, options));
        pendingStatus = { result, backend, barrier: queue };
        const clear = () => { if (pendingStatus?.result === result) pendingStatus = undefined; };
        result.then(clear, clear);
        return result.then(items => structuredClone(items));
      }
      return enqueue(() => request(action, value, options));
    },
    releaseConsoleSession,
    async releaseSession(session) {
      batches.release(session);
      guard.release(session);
      await enqueue(() => replacements.release(session));
      await releaseConsoleSession(session);
    },
    async close() { closed = true; batches.close(); await queue; guard.close(); await replacements.close(); await releaseConsoleSession(); await unlock(); },
  };
  return manager;
}
