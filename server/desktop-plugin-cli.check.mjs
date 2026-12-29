import { pluginManifest, publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
import { onlineFixture } from '../scripts/sign-fixture.mjs';
import { libraryName } from '../shared/plugin-catalog-v3.mjs';
import { pluginBase } from './plugin-catalog.mjs';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import { createOfficialPluginStore } from './official-plugins.mjs';

const execute = promisify(execFile);

async function fixture(t) {
  // Keep the fixture under the project so Node resolves the same zip reader as the desktop host.
  const root = await mkdtemp(path.resolve('.devkit cli-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const bin = path.join(root, 'server');
  await mkdir(bin);
  for (const name of ['desktop-plugin-cli', 'desktop-plugin-directory', 'plugin-commands', 'official-plugins', 'offline-plugins', 'plugin-download',
    'plugin-group-commit', 'plugin-group-plan', 'plugin-library-http', 'http-listener', 'atomic-file', 'project-lock'])
    await cp(new URL('./' + name + '.mjs', import.meta.url), path.join(bin, name + '.mjs'));
  for (const name of ['plugin-library-address', 'workspace-plugins', 'plugin-contract-v2', 'plugin-catalog-v3', 'sharing'])
    await cp(new URL('../shared/' + name + '.mjs', import.meta.url), path.join(root, 'shared', name + '.mjs'));
  const module = await readFile(new URL('./plugin-catalog.mjs', import.meta.url), 'utf8');
  await writeFile(path.join(bin, 'plugin-catalog.mjs'), module.replace(/-----BEGIN PUBLIC KEY-----[^]+?-----END PUBLIC KEY-----/, publicKey.trim()));
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: root, APPDATA: root };
  delete env.DEVKIT_PREVIEW_PROFILE;
  delete env.DEVKIT_DEV_PLUGIN_DIR;
  delete env.DEVKIT_DEV_ROOT;
  const directory = path.join(root, 'official-plugins');
  const zip = new JSZip();
  const manifest = pluginManifest('sketch', '1.1.0', { name: '绘图' });
  zip.file('plugin.json', JSON.stringify(manifest));
  zip.file('sketch.min.js', '/* verified module */');
  const bytes = await zip.generateAsync({ type: 'nodebuffer' });
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const filename = 'sketch-1.1.0.devkit-plugin';
  const item = { ...manifest, filename, sha256, size: bytes.length, url: pluginBase + filename };
  const catalogFile = path.join(root, libraryName);
  const [receipt] = JSON.parse(signedCatalog(item)).receipts;
  await writeFile(catalogFile, JSON.stringify(receipt));
  await mkdir(directory, { recursive: true });
  const saved = onlineFixture([item]).snapshot;
  await writeFile(path.join(directory,'catalog-v3.json'), JSON.stringify(saved));
  await writeFile(path.join(directory,'.catalog-head.json'), JSON.stringify(saved.head));
  const offline = '本地 插件.devkit-plugin';
  await writeFile(path.join(root, offline), bytes);
  const cli = path.join(bin, 'desktop-plugin-cli.mjs');
  const command = profile => (...args) => execute(process.execPath, [cli, 'plugin', ...args], {
    env: profile ? { ...env, DEVKIT_PREVIEW_PROFILE: profile } : env, cwd: root, windowsHide: true, timeout: 15_000,
  });
  return { root, env, cli, command, run: command(), directory, catalogFile, filename, sha256, offline };
}

test('a separate desktop CLI and live workbench share the installation directory and verified packages', async t => {
  const { root, run, directory, catalogFile, offline } = await fixture(t);
  const host = createOfficialPluginStore({ publicKey, directory, catalogFile });
  assert.match((await run('--help')).stdout, /devkit plugin install/);
  await assert.rejects(run('install'), { code: 1 });
  await assert.rejects(run('enable', 'nonexistent'), { code: 1 });
  await assert.rejects(run('uninstall', 'sketch', 'extra'), { code: 1 });
  const remote = JSON.parse((await run('list', '--json')).stdout);
  assert.deepEqual(remote.map(row => row.id), ['sketch']);
  assert.equal(remote[0].status, 'available');
  const observed = Promise.withResolvers();
  t.after(host.onChange(() => { if (host.has('sketch')) observed.resolve(); }));
  await run('import', offline);
  const installed = JSON.parse(await readFile(path.join(directory, 'sketch.json')));
  assert.deepEqual(installed.proof, JSON.parse(await readFile(catalogFile)));
  const timeout = setTimeout(() => observed.reject(new Error('Host missed the external install')), 5000);
  try { await observed.promise; } finally { clearTimeout(timeout); }
  assert.equal(await readFile(host.file('sketch', 'sketch.min.js'), 'utf8'), '/* verified module */');
  await run('disable', 'sketch');
  assert.equal(host.has('sketch'), false);
  await run('enable', 'sketch');
  assert.equal(host.has('sketch'), true);
  await run('uninstall', 'sketch');
  assert.equal(host.list()[0].status, 'available');
  assert.deepEqual(JSON.parse((await run('offline', '--json')).stdout).packages, []);
  await assert.rejects(run('install', 'sketch', '--offline'), /设置离线插件文件夹/);
  await run('folder', '.');
  assert.equal(await host.offlineFolder(), root);
  assert.match((await run('folder')).stdout, /离线插件文件夹/);
  assert.match((await run('offline')).stdout, /sketch.*未安装.*本地 插件/);
  assert.equal(JSON.parse((await run('offline', '--json')).stdout).packages[0].plugin.id, 'sketch');
  await assert.rejects(run('install', 'other', '--offline'), /没有找到/);
  assert.match((await run('install', 'sketch', '--offline')).stdout, /1.1.0 已启用/);
  assert.equal(host.has('sketch'), true);
  await run('disable', 'sketch');
  assert.match((await run('install', 'sketch', '--offline')).stdout, /已停用/);
  assert.equal(host.has('sketch'), false);
  await run('folder', '--clear');
  assert.equal(await host.offlineFolder(), '');
  assert.equal(host.list()[0].status, 'disabled');
  await run('uninstall', 'sketch');
  await run('install', offline);
  assert.equal(host.has('sketch'), true);
});

test('the sharing CLI serves a separate client profile over loopback and stops with the process', async t => {
  const { root, env, cli, command, run, directory, catalogFile, filename, sha256, offline } = await fixture(t);
  const receiver = path.join(root, 'receiver'), client = command(receiver);
  const source = createOfficialPluginStore({ publicKey, directory, catalogFile });
  const target = createOfficialPluginStore({ publicKey, directory: path.join(receiver, 'official-plugins'), catalogFile });
  const probe = http.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const address = 'http://127.0.0.1:' + port;
  await run('folder', '.');
  const child = spawn(process.execPath, [cli, 'plugin', 'share', '127.0.0.1', String(port)], {
    env, cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(child, 'close');
  let output = '', errors = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
  try {
    await t.waitFor(() => assert.ok(output.includes(address), errors || output), { timeout: 10_000 });
    const json = (await client('lan', 'localhost:' + port, '--json')).stdout;
    const scan = JSON.parse(json);
    assert.equal(scan.address, address);
    assert.equal(scan.packages.length, 1);
    assert.equal(scan.packages[0].filename, filename);
    assert.equal(scan.packages[0].plugin.sha256, sha256);
    assert.ok(!json.includes(offline) && !json.includes(path.basename(root)));
    assert.match((await client('lan', address)).stdout, /sketch/);
    await assert.rejects(client('install', 'other', '--lan', address), { code: 1 });
    const result = await client('install', 'sketch', '--lan', address);
    assert.match(result.stdout, /sketch.*1\.1\.0/);
    assert.ok(result.stdout.includes(address));
    assert.equal(await readFile(target.file('sketch', 'sketch.min.js'), 'utf8'), '/* verified module */');
    assert.equal(await target.offlineFolder(), '');
    assert.equal(source.has('sketch'), false);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 5000);
    try { await closed; } finally { clearTimeout(force); }
  }
  if (process.platform !== 'win32') assert.equal(child.exitCode, 0, errors || output);
  await assert.rejects(client('lan', address, '--json'), /无法连接/);
  assert.equal(target.has('sketch'), true);
});

test('desktop CLI reverts a verified local package and reports the exact skipped release', async t=>{
  const {directory,catalogFile,run,root,offline}=await fixture(t);
  const store=createOfficialPluginStore({directory,catalogFile,publicKey});
  await run('import',offline);
  const zip=new JSZip();
  const manifest=pluginManifest('sketch','1.2.0',{name:'绘图'});
  zip.file('plugin.json',JSON.stringify(manifest));
  zip.file('sketch.min.js','updated');
  const bytes=await zip.generateAsync({type:'nodebuffer'});
  const file='sketch-1.2.0.devkit-plugin';
  await writeFile(path.join(root,file),bytes);
  await writeFile(catalogFile,signedCatalog({...manifest,filename:file,size:bytes.length,
    sha256:createHash('sha256').update(bytes).digest('hex')}));
  await run('import',file);
  assert.equal(store.current('sketch').version,'1.2.0');
  assert.match((await run('rollback','sketch')).stdout,/回退至 v1.1.0.*跳过 v1.2.0/);
  assert.equal(store.current('sketch').version,'1.1.0');
});
