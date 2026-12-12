import { signedCatalog, publicKey } from '../scripts/plugin-fixture.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import { createOfficialPluginStore } from './official-plugins.mjs';

const execute = promisify(execFile);

test('a separate desktop CLI and live workbench share the user profile and verified packages', async t => {
  // Keep the fixture under the project so Node resolves the same zip reader as the desktop host.
  const root = await mkdtemp(path.resolve('.devkit cli-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const bin = path.join(root, 'server');
  await mkdir(bin);
  for (const name of ['desktop-plugin-cli', 'plugin-commands', 'official-plugins', 'atomic-file', 'project-lock'])
    await cp(new URL('./' + name + '.mjs', import.meta.url), path.join(bin, name + '.mjs'));
  const module = await readFile(new URL('./plugin-catalog.mjs', import.meta.url), 'utf8');
  await writeFile(path.join(bin, 'plugin-catalog.mjs'), module.replace(/-----BEGIN PUBLIC KEY-----[^]+?-----END PUBLIC KEY-----/, publicKey.trim()));
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: root, APPDATA: root };
  delete env.DEVKIT_PREVIEW_PROFILE;
  const appData = process.platform === 'darwin' ? path.join(root, 'Library', 'Application Support') : root;
  const directory = path.join(appData, 'DevKit', 'official-plugins');
  const zip = new JSZip();
  zip.file('plugin.json', JSON.stringify({ id: 'mermaid', version: '1.0.0' }));
  zip.file('mermaid.min.js', '/* verified module */');
  const bytes = await zip.generateAsync({ type: 'nodebuffer' });
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const filename = 'mermaid-1.0.0.devkit-plugin';
  const url = 'https://github.com/suyh1/DevKit-Plugins/releases/download/official-plugins/' + filename;
  const catalogFile = path.join(root, 'official-plugins.json');
  await writeFile(catalogFile, signedCatalog({ id: 'mermaid', name: '绘图', version: '1.0.0', filename, sha256, size: bytes.length, url }));
  const offline = '本地 插件.devkit-plugin';
  await writeFile(path.join(root, offline), bytes);
  const run = (...args) => execute(process.execPath, [path.join(bin, 'desktop-plugin-cli.mjs'), 'plugin', ...args], { env, cwd: root, windowsHide: true });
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
  await run('install', offline);
  assert.equal(host.has('mermaid'), true);
});
