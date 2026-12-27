import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, stat, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import http from 'node:http';
import { createJarManager, jarPaths, normalizeJar } from './jar-manager.mjs';
import { detectJava } from './jar-process.mjs';
import { createJarAutostart } from './jar-autostart.mjs';

const execute = promisify(execFile);

test('a visible supervisor port cannot acknowledge startup before publication completes', { timeout: 45000 }, async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'devkit-publication-')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 4 }));
  const item = normalizeJar({ name: 'publication', jar: path.join(root, 'sample.jar'), logMode: 'silent' });
  const registry = path.join(root, 'registry.json');
  await writeFile(item.jar, '');
  await writeFile(registry, JSON.stringify({ instances: [item] }));
  // Isolate builtin hooks, signal handlers and the worker's process identity.
  // Hold the write callback until the real loopback request has been handled
  // or queued. Fail at launch validation so no JVM or retry timer is needed.
  const probe = `
    import fs from 'node:fs/promises';
    import http from 'node:http';
    import { syncBuiltinESMExports } from 'node:module';
    import { supervisorPath, supervisorRequest } from ${JSON.stringify(new URL('./jar-supervisor-client.mjs', import.meta.url).href)};
    const item = ${JSON.stringify(item)};
    const { writeFile, realpath } = fs, createServer = http.createServer;
    const received = Promise.withResolvers();
    let attempts = 0, result, server, visible = false;
    http.createServer = (...args) => {
      server = createServer(...args);
      server.once('request', req => req.once('end', () => setImmediate(received.resolve)));
      return server;
    };
    fs.writeFile = async (file, data, options) => {
      await writeFile(file, data, options);
      if (file !== supervisorPath(item) || !JSON.parse(data).port) return;
      visible = true;
      result = supervisorRequest(item, 'start-result').catch(error => error.message);
      await received.promise;
      if (process.argv.includes('--reject')) throw Error('publication failed');
    };
    fs.realpath = async (file, ...args) => {
      if (visible && file === item.jar) { attempts++; throw Error('launch checked'); }
      return realpath(file, ...args);
    };
    syncBuiltinESMExports();
    let failure;
    try { await import(${JSON.stringify(new URL('./jar-supervisor-worker.mjs', import.meta.url).href)}); }
    catch (error) { failure = error.message; }
    const response = await result;
    if (!failure) await supervisorRequest(item, 'force-stop');
    else server.close();
    console.log(JSON.stringify({ attempts, response, failure }));
  `;
  for (const reject of [false, true]) {
    const { stdout } = await execute(process.execPath, ['--input-type=module', '--eval', probe, '--', 'worker',
      '--registry', registry, '--id', item.id, ...(reject ? ['--reject'] : [])], { timeout: 20000, windowsHide: true });
    const result = JSON.parse(stdout);
    if (reject) assert.deepEqual(result, { attempts: 0, response: 'publication failed', failure: 'publication failed' });
    else assert.deepEqual(result, { attempts: 1, response: 'launch checked' });
  }
});

test('independent supervisor: env profiles, live log rotation, health failure, reopen, retry exhaustion and manual cancellation', { timeout: 150000 }, async context => {
  const java = await detectJava({ executable: process.env.DEVKIT_TEST_JAVA || '' });
  if (!java.found) { context.skip('Java unavailable'); return; }
  const suffix = process.platform === 'win32' ? '.exe' : '', bin = path.dirname(java.executable);
  try { await execute(path.join(bin, `javac${suffix}`), ['-version']); } catch { context.skip('JDK unavailable'); return; }
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'devkit-supervisor-'))), folder = path.join(directory, process.platform === 'win32' ? 'java app' : '中文 app'); await mkdir(folder);
  const jar = path.join(folder, 'service.jar'), source = path.join(folder, 'DaemonFixture.java');
  await writeFile(source, `import java.nio.file.*; public class DaemonFixture { public static void main(String[] a) throws Exception { System.out.println("PROFILE:"+System.getenv("APP_MODE")); System.out.println("ARG:"+String.join("|",a)); if(a[0].equals("burst")){String line=new String(new char[1000]).replace('\\0','A');for(int i=0;i<1500;i++)System.out.println(line);System.out.println("BURST-END");} if(a[0].equals("crash")){Path file=Paths.get("crash-count");int n=Files.exists(file)?Integer.parseInt(new String(Files.readAllBytes(file),"UTF-8")):0;Files.write(file,Integer.toString(n+1).getBytes("UTF-8"));System.out.println("CRASH:"+(n+1));Thread.sleep(1200);System.exit(7);} if(a[0].equals("exit"))System.exit(0); while(true)Thread.sleep(100); } }`);
  await execute(path.join(bin, `javac${suffix}`), ['--release', '8', '-encoding', 'UTF-8', source]);
  await execute(path.join(bin, `jar${suffix}`), ['cfe', jar, 'DaemonFixture', '-C', folder, 'DaemonFixture.class']);
  let code = 200;
  const httpServer = http.createServer((_request, response) => { response.writeHead(code); response.end(); });
  await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  let manager = await createJarManager(directory), item;
  async function save(values) {
    const state = await manager.request('get');
    const next = await manager.request('upsert', { revision: state.revision, instance: { ...item, ...values } }); item = next.instances[0];
  }
  async function wait(predicate, limit = 45000) {
    const deadline = Date.now() + limit; let last;
    while (Date.now() < deadline) { last = (await manager.request('statuses'))[0]; if (await predicate(last)) return last; await delay(150); }
    throw new Error('Supervisor condition failed: ' + JSON.stringify(last));
  }
  try {
    await save({ name: '运行保障测试', jar, executable: java.executable, jvmArgs: ['-Xmx64m'], appArgs: ['burst'], logMode: 'file', stopTimeout: 5, env: { APP_MODE: 'base' }, profiles: [{ id: 'test', name: '测试', env: { APP_MODE: 'test' } }], profile: 'test', health: { type: 'http', url: `http://127.0.0.1:${httpServer.address().port}/`, interval: 60, timeout: 1, grace: 0, failures: 2 }, rotation: { enabled: true, maxMB: 1, days: 1, files: 3 } });
    await manager.request('command', { id: item.id, command: 'start' });
    const first = await wait(status => status.health.state === 'healthy');
    const paths = jarPaths(item);
    assert.ok(first.memory > 0);
    assert.ok(first.physicalMemory > 0);
    assert.equal(first.exitedAt, undefined);
    await wait(async () => (await manager.request('log-tail', { id: item.id })).text.includes('BURST-END'));
    const archives = (await readdir(folder)).filter(name => name.startsWith(`${item.logName}.devkit-`));
    assert.ok(archives.length > 0); let combined = '';
    for (const name of [...archives, item.logName]) { const file = path.join(folder, name); assert.ok((await stat(file)).size <= 1024 * 1024); combined += await readFile(file, 'utf8'); }
    assert.match(combined, /PROFILE:test/); assert.match(combined, /BURST-END/);
    await manager.close(); manager = await createJarManager(directory);
    const restored = await wait(status => status.health.state === 'healthy'); assert.equal(restored.pid, first.pid);
    code = 503;
    assert.equal((await manager.request('health-check', { id: item.id })).state, 'degraded');
    assert.equal((await manager.request('health-check', { id: item.id })).state, 'unhealthy');
    assert.equal((await manager.request('statuses'))[0].state, 'running');
    code = 200; assert.equal((await manager.request('health-check', { id: item.id })).state, 'healthy');
    const stopTime = Date.now();
    const stopped = (await manager.request('command', { id: item.id, command: 'stop' })).status;
    assert.ok(Date.parse(stopped.exitedAt) >= stopTime && Date.parse(stopped.exitedAt) <= Date.now());
    assert.ok(stopped.exitCode != null || stopped.exitSignal);
    await manager.close(); manager = await createJarManager(directory);
    const history = (await manager.request('statuses'))[0];
    assert.equal(history.exitedAt, stopped.exitedAt);
    assert.equal(history.exitCode, stopped.exitCode);
    assert.equal(history.memory, undefined);
    await manager.request('command', { id: item.id, command: 'start' });
    const forced = (await manager.request('command', { id: item.id, command: 'force-stop' })).status;
    assert.ok(Date.parse(forced.exitedAt) > Date.parse(stopped.exitedAt));
    if (process.platform !== 'win32') assert.equal(forced.exitSignal, 'SIGKILL');
    context.diagnostic('Observed stop and forced exit separately, including manager reopen');
    await save({ appArgs: ['crash'], health: { type: 'none' }, restart: { enabled: true, maxRetries: 2, delay: 1, maxDelay: 2, stable: 60 } });
    await manager.request('command', { id: item.id, command: 'start' });
    const exhausted = await wait(status => status.supervision?.state === 'exhausted');
    assert.equal(exhausted.supervision.attempts, 2); assert.equal(await readFile(path.join(folder, 'crash-count'), 'utf8'), '3');
    assert.equal(exhausted.supervision.active, false);
    const crash = await wait(status => status.exitCode === 7);
    assert.ok(Date.parse(crash.exitedAt) > Date.parse(forced.exitedAt));
    assert.equal((await manager.request('statuses'))[0].exitedAt, crash.exitedAt);
    await save({ profile: '' });
    await save({ restart: { enabled: true, maxRetries: 5, delay: 2, maxDelay: 2, stable: 60 } });
    await manager.request('command', { id: item.id, command: 'start' });
    await wait(status => status.supervision?.state === 'backoff');
    await manager.request('command', { id: item.id, command: 'stop' });
    const count = await readFile(path.join(folder, 'crash-count'), 'utf8'); await delay(2300);
    assert.equal(await readFile(path.join(folder, 'crash-count'), 'utf8'), count);
    assert.equal((await manager.request('statuses'))[0].supervision, undefined);
    await save({ appArgs: ['exit'] });
    await assert.rejects(manager.request('command', { id: item.id, command: 'start' }), /启动/);
    const exited = await wait(status => status.exitCode === 0);
    assert.equal(exited.supervision.state, 'exited'); assert.equal(exited.supervision.attempts, 0);
    assert.ok(Date.parse(exited.exitedAt) > Date.parse(crash.exitedAt));
    await manager.close(); manager = await createJarManager(directory);
    const retired = await wait(async status => !(await stat(paths.supervisorPath).catch(() => null)) && status.state === 'exited');
    assert.equal(retired.exitedAt, exited.exitedAt);
    assert.equal(retired.exitCode, 0);
    assert.ok(Date.parse(retired.checkedAt) > Date.parse(retired.exitedAt));
  } finally {
    if (item) await manager.request('command', { id: item.id, command: 'force-stop' }).catch(error => context.diagnostic(error.message));
    await manager.close(); httpServer.closeAllConnections(); await new Promise(resolve => httpServer.close(resolve));
    await rm(directory, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  }
});

test('optional actual Windows tasks: login lifecycle and boot privilege result', { skip: process.platform !== 'win32' || process.env.DEVKIT_TEST_STARTUP !== '1' }, async context => {
  const directory = await mkdtemp(path.join(tmpdir(), 'devkit-task-'));
  const tool = createJarAutostart(path.join(directory, 'instances.json'));
  const item = { id: '00000000-0000-0000-0000-' + String(Date.now()).slice(-12), stopTimeout: 5 };
  try { for (const mode of ['login', 'boot']) await context.test(mode, async child => {
    try { const result = await tool.install(item, mode); assert.equal(result.enabled, true); assert.equal(result.mode, mode); }
    catch (error) { if (mode === 'boot' && /管理员/.test(error.message)) { assert.match((await tool.get(item)).error, /管理员/); child.diagnostic('Boot registration denied by OS; permission error correctly surfaced.'); } else throw error; }
    finally { await tool.remove(item); }
    assert.equal((await tool.get(item)).enabled, false);
  }); }
  finally { await tool.remove(item); await rm(directory, { recursive: true, force: true }); }
});
