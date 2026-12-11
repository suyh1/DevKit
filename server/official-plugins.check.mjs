import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { selectSshRuntime } from './ssh-workspace-deploy.mjs';
import { sshNodeVersion } from './ssh-node-runtimes.mjs';

test('official packages install online and offline, survive retries and protect in-flight work across stores', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'devkit-plugin-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const archive = new JSZip();
  archive.file('plugin.json', JSON.stringify({ id: 'mermaid', version: '1' }));
  archive.file('mermaid.min.js', '/* fixture */');
  const packed = await archive.generateAsync({ type: 'nodebuffer' });
  const sha256 = createHash('sha256').update(packed).digest('hex'), filename = 'mermaid-' + sha256 + '.devkit-plugin';
  const url = 'https://github.com/suyh1/DevKit/releases/download/official-plugins/' + filename;
  const catalogFile = path.join(folder, 'official-plugins.json'), offline = path.join(folder, filename);
  await writeFile(catalogFile, JSON.stringify({ plugins: [{ name: 'Mermaid', id: 'mermaid', version: '1', size: packed.length, sha256, filename, url }] }));
  await writeFile(offline, packed);
  const directory = path.join(folder, 'plugins');
  let corrupt = true;
  const store = createOfficialPluginStore({ catalogFile, directory, fetchPackage: async target => {
    assert.equal(target, url);
    return new Response(corrupt ? Buffer.alloc(packed.length) : packed);
  } });
  const host = createOfficialPluginStore({ catalogFile, directory });
  await assert.rejects(store.install('mermaid'), /校验失败/);
  assert.equal(host.has('mermaid'), false);
  corrupt = false;
  await store.install('mermaid');
  assert.equal(await readFile(host.publicFile('mermaid', 'mermaid.min.js'), 'utf8'), '/* fixture */');
  assert.throws(() => host.publicFile('mermaid', 'plugin.json'));
  assert.throws(() => host.file('mermaid', '../plugin.json'));
  await host.withPlugin('mermaid', async () => {
    await assert.rejects(store.change('mermaid', 'uninstall'), /正在处理任务/);
  });
  await store.change('mermaid', 'disable');
  assert.equal(host.has('mermaid'), false);
  await store.change('mermaid', 'enable');
  await store.change('mermaid', 'uninstall');
  await store.importFile(offline);
  await writeFile(offline, Buffer.from('damaged'));
  await assert.rejects(store.importFile(offline), /校验失败/);
  assert.equal(host.has('mermaid'), true);
});

test('remote management reuses the target environment and suggests only a matching optional runtime', async () => {
  for (const key of ['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-arm64']) {
    const target = { key, platform: key.split('-')[0] };
    const options = { exists: async () => false, version: async () => ['v26.0.0'], loadRuntime: () => assert.fail('already installed') };
    assert.equal((await selectSshRuntime(target, options)).runner, 'node');
    options.version = async () => ['v20.0.0'];
    options.loadRuntime = () => null;
    await assert.rejects(selectSshRuntime(target, options), error => error.message.includes('同一 SSH 账号') && error.message.includes('官方插件') === (target.platform !== 'darwin'));
    if (target.platform === 'darwin') continue;
    options.loadRuntime = () => ({ sha256: 'test' });
    assert.equal((await selectSshRuntime(target, options)).portable, true);
    options.exists = async () => true;
    options.version = async () => ['v' + sshNodeVersion];
    assert.equal((await selectSshRuntime(target, options)).node, undefined);
  }
});
