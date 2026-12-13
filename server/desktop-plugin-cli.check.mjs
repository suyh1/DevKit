import { pluginManifest, publicKey, signedCatalog } from '../scripts/plugin-fixture.mjs';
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
  for (const name of ['desktop-plugin-cli', 'plugin-commands', 'official-plugins', 'offline-plugins', 'plugin-download',
    'plugin-library-http', 'http-listener', 'atomic-file', 'project-lock'])
    await cp(new URL('./' + name + '.mjs', import.meta.url), path.join(bin, name + '.mjs'));
  for (const name of ['plugin-library-address', 'workspace-plugins', 'plugin-contract-v2', 'sharing'])
    await cp(new URL('../shared/' + name + '.mjs', import.meta.url), path.join(root, 'shared', name + '.mjs'));
  const module = await readFile(new URL('./plugin-catalog.mjs', import.meta.url), 'utf8');
  await writeFile(path.join(bin, 'plugin-catalog.mjs'), module.replace(/-----BEGIN PUBLIC KEY-----[^]+?-----END PUBLIC KEY-----/, publicKey.trim()));
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: root, APPDATA: root };
  delete env.DEVKIT_PREVIEW_PROFILE;
  delete env.DEVKIT_DEV_PLUGIN_DIR;
  const appData = process.platform === 'darwin' ? path.join(root, 'Library', 'Application Support') : root;
  const directory = path.join(appData, 'DevKit', 'official-plugins');
  const zip = new JSZip();
  const manifest = pluginManifest('mermaid', '1.1.0', { name: '绘图' });
  zip.file('plugin.json', JSON.stringify(manifest));
  zip.file('mermaid.min.js', '/* verified module */');
  const bytes = await zip.generateAsync({ type: 'nodebuffer' });
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const filename = 'mermaid-1.1.0.devkit-plugin';
  const url = 'https://github.com/suyh1/DevKit-Plugins/releases/download/official-plugins/' + filename;
  const catalogFile = path.join(root, 'official-plugins.json');
  await writeFile(catalogFile, signedCatalog({ ...manifest, filename, sha256, size: bytes.length, url }));
  await mkdir(directory,{recursive:true});
  await cp(catalogFile,path.join(directory,'catalog.json'));
  const offline = '本地 插件.devkit-plugin';
  await writeFile(path.join(root, offline), bytes);
  const cli = path.join(bin, 'desktop-plugin-cli.mjs');
  const command = profile => (...args) => execute(process.execPath, [cli, 'plugin', ...args], {
    env: profile ? { ...env, DEVKIT_PREVIEW_PROFILE: profile } : env, cwd: root, windowsHide: true, timeout: 15_000,
  });
  return { root, env, cli, command, run: command(), directory, catalogFile, filename, sha256, offline };
}

test('a separate desktop CLI and live workbench share the user profile and verified packages', async t => {
  const { root, run, directory, catalogFile, offline } = await fixture(t);
  const host = createOfficialPluginStore({ publicKey, directory, catalogFile });
  assert.match((await run('--help')).stdout, /devkit plugin install/);
  await assert.rejects(run('install'), { code: 1 });
  await assert.rejects(run('enable', 'nonexistent'), { code: 1 });
  await assert.rejects(run('uninstall', 'mermaid', 'extra'), { code: 1 });
  assert.equal(JSON.parse((await run('list', '--json')).stdout)[0].status, 'available');
  const observed = Promise.withResolvers();
  t.after(host.onChange(() => { if (host.has('mermaid')) observed.resolve(); }));
  await run('import', offline);
  const timeout = setTimeout(() => observed.reject(new Error('Host missed the external install')), 5000);
  try { await observed.promise; } finally { clearTimeout(timeout); }
  assert.equal(await readFile(host.file('mermaid', 'mermaid.min.js'), 'utf8'), '/* verified module */');
  await run('disable', 'mermaid');
  assert.equal(host.has('mermaid'), false);
  await run('enable', 'mermaid');
  assert.equal(host.has('mermaid'), true);
  await run('uninstall', 'mermaid');
  assert.equal(host.list()[0].status, 'available');
  assert.deepEqual(JSON.parse((await run('offline', '--json')).stdout).packages, []);
  await assert.rejects(run('install', 'mermaid', '--offline'), /设置离线插件文件夹/);
  await run('folder', '.');
  assert.equal(await host.offlineFolder(), root);
  assert.match((await run('folder')).stdout, /离线插件文件夹/);
  assert.match((await run('offline')).stdout, /mermaid.*未安装.*本地 插件/);
  assert.equal(JSON.parse((await run('offline', '--json')).stdout).packages[0].plugin.id, 'mermaid');
  await assert.rejects(run('install', 'other', '--offline'), /没有找到/);
  assert.match((await run('install', 'mermaid', '--offline')).stdout, /1.1.0 已启用/);
  assert.equal(host.has('mermaid'), true);
  await run('disable', 'mermaid');
  assert.match((await run('install', 'mermaid', '--offline')).stdout, /已停用/);
  assert.equal(host.has('mermaid'), false);
  await run('folder', '--clear');
  assert.equal(await host.offlineFolder(), '');
  assert.equal(host.list()[0].status, 'disabled');
  await run('uninstall', 'mermaid');
  await run('install', offline);
  assert.equal(host.has('mermaid'), true);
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
    assert.match((await client('lan', address)).stdout, /mermaid/);
    await assert.rejects(client('install', 'other', '--lan', address), { code: 1 });
    const result = await client('install', 'mermaid', '--lan', address);
    assert.match(result.stdout, /mermaid.*1\.1\.0/);
    assert.ok(result.stdout.includes(address));
    assert.equal(await readFile(target.file('mermaid', 'mermaid.min.js'), 'utf8'), '/* verified module */');
    assert.equal(await target.offlineFolder(), '');
    assert.equal(source.has('mermaid'), false);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 5000);
    try { await closed; } finally { clearTimeout(force); }
  }
  if (process.platform !== 'win32') assert.equal(child.exitCode, 0, errors || output);
  await assert.rejects(client('lan', address, '--json'), /无法连接/);
  assert.equal(target.has('mermaid'), true);
});
