import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, realpath, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { groupMembers, hasGroupWitness } from './backend-group.mjs';
import { promisify } from 'node:util';
import { createJarManager, jarPaths } from './jar-manager.mjs';
import { windowsArguments, detectJava, matchesJar, inspectJava, sameProcessBirth, inspectWindowsProcesses } from './jar-process.mjs';

async function fixture(run, dependencies = {}, { ascii = false } = {}) {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'devkit-jar-')));
  const folder = path.join(directory, ascii ? 'java apps' : '中文 apps'); await mkdir(folder);
  const jar = path.join(folder, ascii ? 'order service.jar' : '订单 服务.jar'); await writeFile(jar, 'fixture');
  let manager = await createJarManager(directory, dependencies);
  const instance = { name: '订单服务', jar, logMode: 'file', jvmArgs: ['-Xmx64m'], appArgs: ['--label=hello world'], stopTimeout: 1 };
  const add = async (overrides = {}) => {
    const { revision } = await manager.request('get');
    return manager.request('upsert', { revision, instance: { ...instance, ...overrides } });
  };
  try { await run({ directory, folder, jar, instance, manager, add, reopen: async () => { await manager.close(); manager = await createJarManager(directory, dependencies); return manager; } }); }
  finally { await manager.close(); assert.ok(path.basename(directory).startsWith('devkit-jar-')); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}
function fakeRuntime() {
  const processes = new Map(), calls = [], java = path.resolve('fake-java.exe'); let pid = 14000;
  return { processes, calls, java, dependencies: { supervised: false,
    delay: async () => {}, detect: async () => ({ found: true, executable: java }),
    inspect: async pid => processes.get(pid) || null,
    launch: async (executable, args, cwd, output) => {
      calls.push({ executable, args, cwd, output }); const next = ++pid;
      processes.set(next, { pid: next, executable, args, created: String(next), uptime: 12, memory: 5 * 1024 * 1024, cpuSeconds: 1 });
      return { pid: next, exit: () => processes.has(next) ? undefined : { code: 7 } };
    },
    signal: async (pid, force) => { calls.push({ signal: pid, force }); processes.delete(pid); },
  } };
}
test('registry persists aliases and rejects duplicate JARs, file collisions and stale revisions', async () => fixture(async ({ add, jar, folder, manager, reopen }) => {
  const state = await add(); assert.equal(state.instances[0].name, '订单服务');
  assert.equal(jarPaths(state.instances[0]).directory, folder);
  await assert.rejects(add(), /已登记|冲突/);
  const other = path.join(folder, 'other.jar'); await writeFile(other, 'other');
  await assert.rejects(add({ jar: other, pidName: state.instances[0].pidName }), /冲突/);
  await assert.rejects(manager.request('remove', { id: state.instances[0].id, revision: 0 }), /刷新/);
  await assert.rejects(add({ jar: other, logName: '../outside.log' }), /文件名/);
  await assert.rejects(add({ jar: other, jvmArgs: ['-jar', jar] }), /JVM/);
  manager = await reopen(); assert.equal((await manager.request('get')).instances[0].jar, jar);
}));
test('start, restart, stop and reopen preserve exact arguments, append logs and do not delete source files', async () => {
  const fake = fakeRuntime();
  await fixture(async ({ add, manager, folder, jar, reopen }) => {
    const state = await add(), item = state.instances[0], paths = jarPaths(item);
    await writeFile(paths.logPath, 'history\n');
    const result = await manager.request('command', { id: item.id, command: 'start' });
    assert.equal(result.status.state, 'running');
    assert.deepEqual(fake.calls[0].args, ['-Xmx64m', '-jar', jar, '--label=hello world']);
    assert.equal(fake.calls[0].cwd, folder);
    assert.equal(await readFile(paths.logPath, 'utf8'), 'history\n');
    assert.equal(Number(await readFile(paths.pidPath, 'utf8')), result.status.pid);
    await assert.rejects(manager.request('command', { id: item.id, command: 'start' }), /已在运行/);
    await assert.rejects(manager.request('remove', { id: item.id, revision: state.revision }), /先停止/);
    manager = await reopen(); assert.equal((await manager.request('statuses'))[0].state, 'running');
    const restarted = await manager.request('command', { id: item.id, command: 'restart' }); assert.notEqual(restarted.status.pid, result.status.pid);
    await manager.request('command', { id: item.id, command: 'stop' });
    assert.equal((await manager.request('statuses'))[0].state, 'stopped');
    await manager.request('remove', { id: item.id, revision: state.revision });
    assert.equal(await readFile(jar, 'utf8'), 'fixture'); assert.equal(await readFile(paths.logPath, 'utf8'), 'history\n');
  }, fake.dependencies);
});
test('replace stops first, stages ordered chunks, preserves backups and starts only on request', async () => {
  const fake = fakeRuntime();
  let javaAvailable = true;
  fake.dependencies.detect = async () => ({ found: javaAvailable, executable: fake.java, output: 'Java unavailable' });
  await fixture(async ({ add, manager, jar, folder }) => {
    const { id } = (await add()).instances[0];
    const begin = () => manager.request('replace-begin', { id, expectedPath: jar });
    await manager.request('command', { id, command: 'start' });
    await assert.rejects(manager.request('replace-begin', { id, expectedPath: jar }, { allowControl: false }), /权限/);
    await assert.rejects(manager.request('replace-begin', { id, expectedPath: jar }, { allowEdit: false }), /权限/);
    await assert.rejects(manager.request('replace-begin', { id, expectedPath: jar + '.other' }), /路径/);
    assert.equal((await manager.request('statuses'))[0].state, 'running');
    for (const backup of [true, false]) {
      const previous = await readFile(jar);
      const session = { id, ...await begin() };
      assert.equal((await manager.request('statuses'))[0].state, 'stopped');
      await assert.rejects(begin(), /正在替换/);
      await assert.rejects(manager.request('command', { id, command: 'start' }), /替换/);
      const chunk = { ...session, offset: 0, data: Buffer.from('first').toString('base64') };
      await assert.rejects(manager.request('replace-chunk', chunk, { session: 'different' }), /会话/);
      await manager.request('replace-chunk', chunk);
      await assert.rejects(manager.request('replace-chunk', chunk), /位置/);
      await manager.request('replace-chunk', { ...chunk, offset: 5, data: Buffer.from('second').toString('base64') });
      assert.deepEqual(await readFile(jar), previous);
      const result = await manager.request('replace-finish', { ...session, size: 11, backup, start: backup });
      assert.equal(await readFile(jar, 'utf8'), 'firstsecond');
      if (backup) assert.deepEqual(await readFile(result.backup), previous);
      else assert.equal(result.backup, '');
      assert.equal((await manager.request('statuses'))[0].state, backup ? 'running' : 'stopped');
    }
    for (const cancel of [false, true]) {
      const session = { id, ...await begin() };
      await manager.request('replace-chunk', { ...session, offset: 0, data: 'YQ==' });
      if (cancel) await manager.request('replace-cancel', session);
      else await assert.rejects(manager.request('replace-finish', { ...session, size: 4, backup: false, start: true }), /不完整/);
      assert.equal(await readFile(jar, 'utf8'), 'firstsecond');
    }
    assert.equal((await readdir(folder)).filter(name => name.endsWith('.bak')).length, 1);
    assert.equal((await readdir(folder)).some(name => name.endsWith('.tmp')), false);
    const changed = { id, ...await begin() };
    await manager.request('replace-chunk', { ...changed, offset: 0, data: 'YQ==' });
    await writeFile(jar, 'another deployment');
    await assert.rejects(manager.request('replace-finish', { ...changed, size: 1, backup: true, start: true }), /原文件已变化/);
    assert.equal(await readFile(jar, 'utf8'), 'another deployment');
    const failedStart = { id, ...await begin() };
    await manager.request('replace-chunk', { ...failedStart, offset: 0, data: 'YQ==' });
    javaAvailable = false;
    const installed = await manager.request('replace-finish', { ...failedStart, size: 1, backup: true, start: true });
    assert.match(installed.startError, /Java unavailable/);
    assert.equal(await readFile(jar, 'utf8'), 'a');
    assert.equal(await readFile(installed.backup, 'utf8'), 'another deployment');
  }, fake.dependencies);
});

test('restore selects one historical backup, preserves it, and only stops after checking the selection', async () => {
  await fixture(async ({ add, manager, jar, folder, reopen }) => {
    const { id } = (await add()).instances[0], base = { id, expectedPath: jar };
    const old = path.basename(jar) + '.2026-01-02T03-04-05-678Z.0123abcd.bak';
    const newer = old.replace('2026-01', '2026-02');
    const other = 'other.jar' + old.slice(path.basename(jar).length);
    for (const name of [old, newer, other, old + '.tmp']) await writeFile(path.join(folder, name), name);
    manager = await reopen();
    await manager.request('command', { id, command: 'start' });
    assert.deepEqual(await manager.request('replace-backups', base), [newer, old]);
    const restore = { ...base, start: true, backup: true };
    for (const name of [other, '../' + old, old.replace('2026', '2000')]) {
      await assert.rejects(manager.request('replace-restore', { ...restore, name }));
    }
    for (const options of [{ allowControl: false }, { allowEdit: false }]) {
      await assert.rejects(manager.request('replace-restore', { ...restore, name: old }, options), /权限/);
    }
    assert.equal((await manager.request('statuses'))[0].state, 'running');
    const result = await manager.request('replace-restore', { ...restore, name: old });
    assert.equal(result.started, true);
    assert.equal(await readFile(jar, 'utf8'), old);
    assert.equal(await readFile(result.backup, 'utf8'), 'fixture');
    assert.equal(await readFile(path.join(folder, old), 'utf8'), old);
    assert.equal((await manager.request('statuses'))[0].state, 'running');
    const stopped = await manager.request('replace-restore', { ...restore, name: newer, start: false, backup: false });
    assert.equal(stopped.backup, '');
    assert.equal(await readFile(jar, 'utf8'), newer);
    assert.equal((await manager.request('statuses'))[0].state, 'stopped');
    await rm(jar);
    const recovered = await manager.request('replace-restore', { ...restore, name: old });
    assert.equal(recovered.started, true);
    assert.equal(recovered.backup, '');
    assert.equal(await readFile(jar, 'utf8'), old);
  }, fakeRuntime().dependencies);
});

test('replacement targets the script or program entry and respects backend permissions and execution mode', async () => {
  await fixture(async ({ manager, add, folder }) => {
    const script = path.join(folder, 'main.js'), program = path.join(folder, process.platform === 'win32' ? 'app.exe' : 'app');
    for (const [kind, target] of [['script', script], ['program', program]]) {
      await writeFile(target, 'old', { mode: 0o750 });
      const mode = (await stat(target)).mode;
      const state = await add({ kind, workDir: folder, program: kind === 'script' ? process.execPath : program, script });
      const { id } = state.instances.at(-1);
      const begin = { id, expectedPath: target };
      await assert.rejects(manager.request('replace-begin', begin, { allowBackend: false }), /权限/);
      const session = { id, ...await manager.request('replace-begin', begin) };
      await manager.request('replace-chunk', { ...session, offset: 0, data: 'YWJj' });
      await manager.request('replace-finish', { ...session, size: 3, start: false, backup: false });
      assert.equal(await readFile(target, 'utf8'), 'abc');
      assert.equal((await stat(target)).mode, mode);
    }
  }, fakeRuntime().dependencies);
});

test('Windows inventory samples preserve argument and process birth information', { skip: process.platform !== 'win32' }, async () => {
  const batch = await inspectWindowsProcesses([process.pid, process.pid, 0, 1, 'bad', -1]);
  assert.equal(batch.size, 1);
  const sample = batch.get(process.pid);
  const individual = await inspectJava(process.pid);
  assert.ok(sameProcessBirth(individual, sample));
  assert.deepEqual(sample.args, individual.args);
  assert.equal(sample.executable, individual.executable);
  assert.equal(sample.commandLine, individual.command);
  assert.ok(sample.memory > 0 && Number.isFinite(sample.cpuSeconds));
});
test('service inventory batches only visible PIDs, retries missing records and never reuses samples for commands', async () => {
  const fake = fakeRuntime(), batches = [], single = [];
  const dependencies = {
    ...fake.dependencies,
    inspect: async pid => { single.push(pid); return fake.dependencies.inspect(pid); },
    inspectMany: async pids => {
      batches.push(pids);
      if (batches.length > 1) throw new Error('batch unavailable');
      return new Map([[pids[0], fake.processes.get(pids[0])]]);
    },
  };
  await fixture(async ({ add, manager, folder }) => {
    await add();
    await writeFile(path.join(folder, 'second.jar'), 'fixture');
    await writeFile(path.join(folder, 'test.exe'), 'fixture');
    await add({jar: path.join(folder, 'second.jar')});
    const state = await add({kind: 'program', program: path.join(folder, 'test.exe')});
    for (const [index, item] of state.instances.entries()) {
      const pid = 14001 + index;
      const paths = jarPaths(item);
      await writeFile(paths.pidPath, String(pid));
      const identity = {pid, created: String(pid), executable: fake.java, jar: item.jar};
      await writeFile(paths.identityPath, JSON.stringify(identity));
      fake.processes.set(pid, {...identity, args: ['-jar', item.jar]});
    }
    const list = () => manager.request('statuses', {}, {allowBackend: false});
    assert.deepEqual((await list()).map(row => row.state), ['running', 'running']);
    assert.deepEqual(batches, [[14001, 14002]]);
    assert.deepEqual(single, [14002]);
    fake.processes.set(14001, {...fake.processes.get(14001), created: 'reused'});
    await assert.rejects(manager.request('command', {id: state.instances[0].id, command: 'stop'}), /身份/);
    assert.equal(single.at(-1), 14001);
    assert.equal(fake.calls.length, 0);
    assert.deepEqual((await list()).map(row => row.state), ['unknown', 'running']);
    assert.equal(batches.length, 2);
  }, dependencies);
});
test('PID reuse, missing PID, malformed PID and legacy PID cannot terminate another process', async () => {
  const fake = fakeRuntime();
  await fixture(async ({ add, manager }) => {
    const item = (await add()).instances[0], paths = jarPaths(item);
    await writeFile(paths.pidPath, '12345'); fake.processes.set(12345, { pid: 12345, executable: fake.java, args: ['-jar', item.jar], created: 'new' });
    assert.equal((await manager.request('statuses'))[0].state, 'unknown');
    for (const command of ['stop', 'force-stop', 'start', 'restart']) await assert.rejects(manager.request('command', { id: item.id, command }), /身份/);
    await writeFile(paths.identityPath, JSON.stringify({ pid: 12345, executable: fake.java, jar: item.jar, created: 'old' }));
    assert.equal((await manager.request('statuses'))[0].state, 'unknown');
    await rm(paths.pidPath); assert.equal((await manager.request('statuses'))[0].state, 'unknown');
    await writeFile(paths.pidPath, 'bad'); assert.equal((await manager.request('statuses'))[0].state, 'unknown');
    assert.equal(fake.calls.length, 0);
  }, fake.dependencies);
});
test('stop timeout keeps process and blocks restart until an explicit force stop', async () => {
  const fake = fakeRuntime(), original = fake.dependencies.signal;
  fake.dependencies.signal = async (pid, force) => { if (force) await original(pid, force); };
  await fixture(async ({ add, manager }) => {
    const item = (await add()).instances[0]; await manager.request('command', { id: item.id, command: 'start' });
    await assert.rejects(manager.request('replace-begin', { id: item.id, expectedPath: item.jar }), /仍未退出/);
    assert.equal(await readFile(item.jar, 'utf8'), 'fixture');
    await assert.rejects(manager.request('command', { id: item.id, command: 'restart' }), /仍未退出/);
    assert.equal(fake.calls.filter(call => call.args).length, 1);
    assert.equal((await manager.request('statuses'))[0].state, 'running');
    await manager.request('command', { id: item.id, command: 'force-stop' });
    assert.equal((await manager.request('statuses'))[0].state, 'stopped');
  }, fake.dependencies);
});
test('missing Java prevents launch; crashes and bounded log tail are reported', async () => {
  const fake = fakeRuntime(); let available = false;
  fake.dependencies.detect = async () => ({ found: available, executable: fake.java, output: 'Java unavailable' });
  await fixture(async ({ add, manager }) => {
    const item = (await add()).instances[0], paths = jarPaths(item);
    await assert.rejects(manager.request('command', { id: item.id, command: 'start' }), /Java unavailable/);
    assert.equal(fake.calls.length, 0); available = true;
    const started = await manager.request('command', { id: item.id, command: 'start' }); fake.processes.delete(started.status.pid);
    const status = (await manager.request('statuses'))[0]; assert.equal(status.state, 'exited'); assert.equal(status.exitCode, 7);
    await writeFile(paths.logPath, 'old\n'.repeat(40000) + 'latest 中文\n');
    const log = await manager.request('log-tail', { id: item.id });
    assert.equal(log.truncated, true); assert.ok(Buffer.byteLength(log.text) <= 128 * 1024); assert.match(log.text, /latest 中文/);
  }, fake.dependencies);
});
test('silent mode discards output; malformed registries are preserved', async () => {
  const fake = fakeRuntime();
  await fixture(async ({ add, manager, directory }) => {
    const item = (await add({ logMode: 'silent' })).instances[0];
    await manager.request('command', { id: item.id, command: 'start' }); assert.equal(fake.calls[0].output, undefined);
    await manager.request('command', { id: item.id, command: 'stop' });
    await manager.close(); const file = path.join(directory, 'jar/instances.json'); await writeFile(file, '{broken');
    await assert.rejects(createJarManager(directory), /JSON/); assert.equal(await readFile(file, 'utf8'), '{broken');
  }, fake.dependencies);
});
test('Windows command line parsing keeps spaced and escaped -jar paths exact', () => {
  assert.deepEqual(windowsArguments('"C:\\Program Files\\Java\\java.exe" -Xmx64m -jar "D:\\apps\\订单 服务.jar" "--label=hello world"'), ['C:\\Program Files\\Java\\java.exe', '-Xmx64m', '-jar', 'D:\\apps\\订单 服务.jar', '--label=hello world']);
  assert.deepEqual(windowsArguments('java "" "a\\\"b" "C:\\dir\\\\"'), ['java', '', 'a"b', 'C:\\dir\\']);
  const jar = path.resolve('test.jar'), executable = path.resolve('java');
  assert.equal(matchesJar({ jar }, { pid: 123, args: ['-jar', `${jar}.backup`], executable, created: '1' }, { pid: 123, jar, executable, created: '1' }), false);
});

test('real Java lifecycle on the current OS, including manager reopen and spaced paths', { timeout: 120000 }, async context => {
  const java = await detectJava({ executable: process.env.DEVKIT_TEST_JAVA || '' });
  if (!java.found) { context.skip('Java not installed; run with JAVA_HOME/PATH or DEVKIT_TEST_JAVA'); return; }
  const execute = promisify(execFile), bin = path.dirname(java.executable), extension = process.platform === 'win32' ? '.exe' : '';
  const javac = path.join(bin, `javac${extension}`), jarTool = path.join(bin, `jar${extension}`);
  try { await execute(javac, ['-version']); } catch { context.skip('JDK compiler unavailable'); return; }
  await fixture(async ({ folder, jar, add, manager, reopen }) => {
    const source = path.join(folder, 'JarFixture.java');
    await writeFile(source, 'public class JarFixture { public static void main(String[] args) throws Exception { System.out.println("fixture:" + String.join("|", args)); System.out.flush(); if (args.length > 0 && args[0].equals("exit")) System.exit(7); while(true) Thread.sleep(100); } }');
    await execute(javac, ['--release', '8', '-encoding', 'UTF-8', source], { timeout: 20000 });
    await execute(jarTool, ['cfe', jar, 'JarFixture', '-C', folder, 'JarFixture.class'], { timeout: 20000 });
    const item = (await add({ executable: java.executable })).instances[0];
    try {
      await manager.request('command', { id: item.id, command: 'start' });
      assert.match((await manager.request('log-tail', { id: item.id })).text, /fixture:--label=hello world/);
      manager = await reopen(); assert.equal((await manager.request('statuses'))[0].state, 'running');
      await manager.request('command', { id: item.id, command: 'restart' });
      await manager.request('command', { id: item.id, command: 'stop' });
      assert.equal((await manager.request('statuses'))[0].state, 'stopped');
      const state = await manager.request('get');
      await manager.request('upsert', { revision: state.revision, instance: { ...item, appArgs: ['exit'] } });
      await assert.rejects(manager.request('command', { id: item.id, command: 'start' }), /启动/);
      assert.equal((await manager.request('statuses'))[0].state, 'exited');
    } finally { await manager.request('command', { id: item.id, command: 'force-stop' }).catch(() => {}); }
  }, {}, { ascii: process.platform === 'win32' });
});

test('precise birth IDs reject PID reuse within the same second', () => {
  const record = { created: '1700000000', birthId: '1700000000100000' };
  assert.ok(sameProcessBirth(record, { ...record }));
  assert.equal(sameProcessBirth(record, { ...record, birthId: '1700000000200000' }), false);
  assert.equal(sameProcessBirth(record, { ...record, unknown: true }), false);
  const legacy = { created: record.created, startedAt: '2023-11-14T22:13:20.150Z' };
  assert.ok(sameProcessBirth(legacy, record));
  assert.equal(sameProcessBirth(legacy, { ...record, birthId: '1700000000200000' }), false);
});

test('Apple Silicon reports kernel argv boundaries and a stable birth identity', { skip: process.platform !== 'darwin' }, async () => {
  const args = ['-e', 'setInterval(() => {}, 10000)', '--', 'two words', '', '中文 路径', '--option=value with spaces'];
  const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore' });
  const exited = once(child, 'exit');
  try {
    await once(child, 'spawn');
    const identity = await inspectJava(child.pid);
    assert.deepEqual(identity?.args?.slice(1), args);
    assert.equal(identity.executable, await realpath(process.execPath));
    assert.match(identity.birthId, /^\d+$/);
    assert.ok(sameProcessBirth(identity, await inspectJava(child.pid)));
    const members = await groupMembers(child.pid);
    assert.ok(hasGroupWitness({ business: identity }, members));
    assert.equal(hasGroupWitness({ business: { ...identity, birthId: 'stale' } }, members), false);
    const { darwinGroupBirths } = await import('./darwin-process.mjs');
    assert.equal((await darwinGroupBirths(child.pid + 1, [child.pid])).get(child.pid), 'moved');
  } finally {
    child.kill();
    await exited;
  }
  assert.equal(await inspectJava(child.pid), null);
});

test('service memory respects nested v2 and v1 hard limits, not soft limits or unlimited sentinels', async () => {
  const { cgroupLimit, serviceMemory } = await import('./jar-runtime.mjs');
  const v2 = '41 11 0:18 / /sys/fs/cgroup rw - cgroup2 cgroup rw';
  const v1 = '42 11 0:18 / /sys/fs/cgroup/memory rw - cgroup cgroup rw,memory';
  const pid = 2100, sample = { pid, created: '2222' };
  const files = {
    '/proc/2100/cgroup': '0::/pool/nested\n',
    '/proc/self/mountinfo': v2,
    '/proc/2100/stat': '2100 (app) job) S ' + '0 '.repeat(18) + '2222 0 0',
    '/sys/fs/cgroup/pool/nested/memory.max': '536870912',
    '/sys/fs/cgroup/pool/nested/memory.high': '2048',
    '/sys/fs/cgroup/pool/memory.max': '268435456',
    '/sys/fs/cgroup/memory.max': 'max',
    '/sys/fs/cgroup/memory/pool/memory.limit_in_bytes': '9223372036854771712',
    '/sys/fs/cgroup/memory/memory.limit_in_bytes': '16777216',
  };
  const read = async file => {
    if (!Object.hasOwn(files, file)) throw Object.assign(new Error('private host path'), { code: 'EACCES' });
    return files[file];
  };
  const dependencies = { platform: 'linux', read, capacity: () => 2 ** 30 };
  const physical = { physicalMemory: 2 ** 30 };
  assert.deepEqual(await serviceMemory(sample, dependencies), { ...physical, cgroupMemoryLimit: 268435456 });
  assert.deepEqual(await serviceMemory({ ...sample, created: '9876' }, dependencies), physical);
  let calls = 0;
  const moved = file => file === '/proc/2100/cgroup' && ++calls > 1 ? '0::/moved' : read(file);
  assert.deepEqual(await serviceMemory(sample, { ...dependencies, read: moved }), physical);
  assert.equal(await cgroupLimit('0::/\n2:cpu,memory:/pool', v1, read), 16777216);
  files['/sys/fs/cgroup/memory/memory.limit_in_bytes'] = '9223372036854771712';
  assert.equal(await cgroupLimit('2:memory:/pool', v1, read), null);
  files['/sys/fs/cgroup/pool/nested/memory.max'] = 'max';
  files['/sys/fs/cgroup/pool/memory.max'] = 'max';
  assert.deepEqual(await serviceMemory(sample, dependencies), { ...physical, cgroupMemoryLimit: null });
  files['/sys/fs/cgroup/pool/memory.max'] = '0';
  assert.deepEqual(await serviceMemory(sample, dependencies), { ...physical, cgroupMemoryLimit: 0 });
  files['/sys/fs/cgroup/pool/memory.max'] = '-88';
  assert.deepEqual(await serviceMemory(sample, dependencies), physical);
  delete files['/sys/fs/cgroup/pool/memory.max'];
  assert.deepEqual(await serviceMemory(sample, dependencies), physical);
  assert.equal(await cgroupLimit('0::/../../secret', v2, () => assert.fail('outside hierarchy')), undefined);
  for (const platform of ['win32', 'darwin']) {
    assert.deepEqual(await serviceMemory(sample, { ...dependencies, platform, read: () => assert.fail('no procfs') }), physical);
  }
});

test('old stop metadata stays undated and stale launches cannot donate an exit to the next run', async () => {
  const fake = fakeRuntime();
  const original = fake.dependencies.launch;
  const first = Promise.withResolvers();
  let count = 0;
  fake.dependencies.launch = async (...args) => {
    const child = await original(...args);
    if (++count === 1) child.ended = first.promise;
    return child;
  };
  await fixture(async ({ add, manager, reopen }) => {
    const item = (await add()).instances[0], paths = jarPaths(item);
    const run = command => manager.request('command', { id: item.id, command });
    const older = (await run('start')).status;
    fake.processes.delete(older.pid);
    await run('start');
    first.resolve({ code: 42, at: '2024-01-01T12:34:56.000Z' });
    const results = await Promise.all(Array.from({ length: 10 }, () => manager.request('statuses')));
    for (const [status] of results) {
      assert.equal(status.state, 'running');
      assert.equal(status.exitedAt, undefined);
    }
    const record = JSON.parse(await readFile(paths.identityPath, 'utf8'));
    assert.equal(record.lastExit, undefined);
    await run('stop');
    const stopped = JSON.parse(await readFile(paths.identityPath, 'utf8'));
    assert.ok(stopped.stoppedAt);
    for (const key of ['serviceId', 'runId', 'lastExit']) delete stopped[key];
    await writeFile(paths.identityPath, JSON.stringify(stopped));
    manager = await reopen();
    const [legacy] = await manager.request('statuses');
    assert.equal(legacy.state, 'stopped');
    assert.equal(legacy.exitedAt, undefined);
    assert.equal(legacy.exitCode, undefined);
    await writeFile(paths.identityPath, JSON.stringify({ ...stopped, serviceId: item.id, runId: 'new',
      lastExit: { runId: 'old', exitedAt: '2026-01-01T12:00:00.000Z', exitCode: 5 } }));
    assert.equal((await manager.request('statuses'))[0].exitedAt, undefined);
  }, fake.dependencies);
});

test('a reopened manager can stop an identified live legacy process without a run ID or exit event', async () => {
  const fake = fakeRuntime();
  await fixture(async ({ add, manager, reopen }) => {
    const item = (await add()).instances[0], paths = jarPaths(item);
    for (const command of ['stop', 'force-stop']) {
      const { status } = await manager.request('command', { id: item.id, command: 'start' });
      const identity = JSON.parse(await readFile(paths.identityPath, 'utf8'));
      delete identity.runId; delete identity.serviceId;
      await writeFile(paths.identityPath, JSON.stringify(identity));
      manager = await reopen();
      assert.equal((await manager.request('statuses'))[0].state, 'running');
      const stopped = (await manager.request('command', { id: item.id, command })).status;
      assert.equal(stopped.state, 'stopped');
      assert.equal(stopped.exitedAt, undefined);
      assert.equal(stopped.exitCode, undefined);
      assert.equal(fake.processes.has(status.pid), false);
      await assert.rejects(stat(paths.pidPath), { code: 'ENOENT' });
    }
  }, fake.dependencies);
});

test('Linux rechecks only a first empty argv after signalling, without trusting a changed process', { skip: process.platform !== 'linux' }, async () => {
  for (const scenario of ['gone', 'same', 'still-empty', 'reused', 'changed-path', 'changed-args', 'unknown', 'initial-path', 'initial-args', 'later-empty']) {
    const fake = fakeRuntime();
    let checks = 0, signals = 0;
    fake.dependencies.signal = async () => { signals++; };
    fake.dependencies.inspect = async pid => {
      const sample = fake.processes.get(pid);
      if (!signals || !sample) return sample || null;
      checks++;
      if (checks === 1) {
        if (scenario === 'initial-path') return { ...sample, executable: sample.executable + '.other', args: [] };
        if (scenario === 'initial-args') return { ...sample, args: ['java', '-version'] };
        return scenario === 'later-empty' ? sample : { ...sample, args: [] };
      }
      switch (scenario) {
        case 'gone': fake.processes.delete(pid); return null;
        case 'same':
          if (checks === 2) return sample;
          fake.processes.delete(pid); return null;
        case 'reused': return { ...sample, created: String(pid + 1) };
        case 'changed-path': return { ...sample, executable: sample.executable + '.other' };
        case 'changed-args': return { ...sample, args: ['java', '-version'] };
        case 'unknown': return { pid, unknown: true };
        default: return { ...sample, args: [] };
      }
    };
    await fixture(async ({ add, manager }) => {
      const item = (await add()).instances[0];
      const { pidPath, identityPath } = jarPaths(item);
      const cmd = command => manager.request('command', { id: item.id, command });
      const { status } = await cmd('start');
      const original = await readFile(identityPath, 'utf8');
      if (scenario === 'gone' || scenario === 'same') {
        const result = await cmd('stop');
        assert.equal(result.status.state, 'stopped');
        assert.equal(result.status.exitedAt, undefined);
        await assert.rejects(stat(pidPath), { code: 'ENOENT' });
      } else {
        await assert.rejects(cmd('stop'), /身份无法核实/, scenario);
        assert.equal(checks, scenario.startsWith('initial-') ? 1 : 2, scenario);
        assert.equal(await readFile(pidPath, 'utf8'), String(status.pid));
        assert.equal(await readFile(identityPath, 'utf8'), original);
      }
      assert.equal(signals, 1, scenario);
    }, fake.dependencies);
  }
});

test('staged replacement validates, cancels and backs up before stopping, then reconciles without replay', async () => {
  const fake = fakeRuntime();
  let available = true, refuseStop = false;
  const signal = fake.dependencies.signal;
  fake.dependencies.signal = async (...args) => {
    if (refuseStop) throw Error('fixture stop denied');
    return signal(...args);
  };
  fake.dependencies.detect = async () => ({ found: available, executable: fake.java, output: 'Java unavailable' });
  await fixture(async ({ add, manager, jar, folder }) => {
    const { id } = (await add()).instances[0];
    const zip = new (await import('jszip')).default();
    zip.file('META-INF/MANIFEST.MF', 'Manifest-Version: 1.0\n');
    const bytes = await zip.generateAsync({ type: 'nodebuffer' });
    await writeFile(jar, bytes);
    await manager.request('command', { id, command: 'start' });
    const stopped = () => fake.calls.filter(call => call.signal).length;
    const prepare = async (input = bytes) => {
      const staged = await manager.request('replace-stage', { id, expectedPath: jar, filename: 'new.jar', size: input.length });
      const request = { id, token: staged.token };
      await manager.request('replace-chunk', { ...request, offset: 0, data: input.toString('base64') });
      const verified = await manager.request('replace-verify', request);
      assert.equal(verified.running, true);
      return { ...request, size: input.length, backup: true, start: true };
    };
    await assert.rejects(manager.request('replace-stage', { id, expectedPath: jar, filename: 'new.exe', size: 10 }), /格式/);
    await assert.rejects(manager.request('replace-stage', { id, expectedPath: jar, filename: 'new.jar', size: 10 }, { allowControl: false }), /权限/);
    await assert.rejects(prepare(Buffer.from('bad')), /完整的 JAR/);
    const cancelled = await prepare();
    await manager.request('replace-cancel', cancelled);
    assert.equal(stopped(), 0);
    assert.equal((await readdir(folder)).some(name => name.endsWith('.tmp')), false);
    const stale = await prepare();
    await writeFile(jar, bytes);
    const rejected = await manager.request('replace-finish', stale);
    assert.equal(rejected.installed, false);
    assert.match(rejected.failure, /原文件已变化/);
    assert.equal(stopped(), 0);
    refuseStop = true;
    const blocked = await manager.request('replace-finish', await prepare());
    assert.equal(blocked.ok, false);
    assert.equal(blocked.installed, false);
    assert.equal(blocked.state, 'running');
    assert.equal(blocked.canStart, false);
    assert.match(blocked.failure, /stop denied/);
    assert.deepEqual(await readFile(blocked.backup), bytes);
    assert.deepEqual(await readFile(jar), bytes);
    refuseStop = false;
    const ready = await prepare();
    await assert.rejects(manager.request('replace-finish', { ...ready, backup: false }), /自动备份/);
    assert.equal(stopped(), 0);
    available = false;
    const result = await manager.request('replace-finish', ready);
    assert.equal(stopped(), 1);
    assert.equal(result.installed, true);
    assert.equal(result.canStart, true);
    assert.match(result.startError, /Java unavailable/);
    assert.deepEqual(await readFile(result.backup), bytes);
    assert.deepEqual(await manager.request('replace-result', ready), result);
    await assert.rejects(manager.request('replace-result', ready, { session: 'other' }), /回执/);
    await assert.rejects(manager.request('replace-finish', ready), /失效/);
    available = true;
    const restarted = await manager.request('replace-start', ready);
    assert.equal(restarted.state, 'running');
    const name = path.basename(result.backup);
    const restore = { id, ...await manager.request('replace-stage', { id, expectedPath: jar, name }) };
    await manager.request('replace-verify', restore);
    await writeFile(result.backup, 'changed since review');
    const failed = await manager.request('replace-finish', { ...restore, size: bytes.length, backup: true, start: true });
    assert.match(failed.failure, /备份已变化/);
    assert.equal(stopped(), 1);
  }, fake.dependencies);
});
