import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, symlink, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import { configRestoreDirectory } from './config-archive.mjs';
import { pendingConfigRestore, prepareConfigRestore, readRestoredPlugins } from './config-restore.mjs';

const run = promisify(execFile);
import {fixtureCatalog, onlineFixture, publicKey} from '../scripts/plugin-fixture.mjs';
import {catalogKey} from './plugin-catalog.mjs';
const inventory = [
  { id: 'duo', version: '1.0.0', enabled: true },
  { id: 'unknown-archive-extension', version: '2.1.3', enabled: false },
];

async function fixture(t, plugins) {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-restore-cli-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const configs = path.join(root, 'configs'), store = path.join(root, 'plugin store');
  const archive = path.join(root, '配置备份 test.zip');
  const project = path.join(configs, 'projects', 'demo.json');
  await mkdir(path.dirname(project), { recursive: true });
  await mkdir(store);
  const signed = Buffer.from(JSON.stringify(onlineFixture(fixtureCatalog().receipts.flatMap(r=>r.plugins)).snapshot));
  // The child process uses the real CLI with a disposable catalog trust root.
  for(const dir of ['server','shared'])await cp(fileURLToPath(new URL('../'+dir+'/',import.meta.url)),path.join(root,dir),{
    recursive:true,filter:file=>!file.endsWith('.check.mjs')
  });
  await symlink(fileURLToPath(new URL('../node_modules/',import.meta.url)),path.join(root,'node_modules'),'junction');
  const start=path.join(root,'server/start.mjs'), verifier=path.join(root,'server/plugin-catalog.mjs');
  await writeFile(verifier,(await readFile(verifier,'utf8')).replaceAll('\r\n','\n').replace(catalogKey,publicKey));
  await writeFile(path.join(store,'catalog-v3.json'),signed);
  await writeFile(path.join(store,'.catalog-head.json'),JSON.stringify(JSON.parse(signed).head));
  await writeFile(project, '{"name":"original"}');
  await writeFile(path.join(store, 'sentinel.txt'), 'untouched');
  const zip = new JSZip();
  zip.file('configs/projects/demo.json', '{"name":"restored"}');
  if (plugins) zip.file('configs/.devkit-plugin-inventory.json', JSON.stringify({ schema: 1, plugins }));
  await writeFile(archive, await zip.generateAsync({ type: 'nodebuffer' }));
  const env = { ...process.env, DEVKIT_PROJECT_DATA: configs, DEVKIT_PLUGIN_DIR: store };
  delete env.DEVKIT_DEV_PLUGIN_DIR;
  const cli = async (...args) => {
    const { stdout } = await run(process.execPath, [start, '--restore-configs', archive, ...args], {
      cwd: root, env, windowsHide: true, timeout: 20000,
    });
    return stdout;
  };
  async function checkState(name) {
    assert.equal(await readFile(project, 'utf8'), JSON.stringify({ name }));
    assert.deepEqual((await readdir(store)).sort(), ['.catalog-head.json','catalog-v3.json','sentinel.txt']);
    assert.deepEqual(await readFile(path.join(store,'catalog-v3.json')),signed);
    assert.equal(await readFile(path.join(store, 'sentinel.txt'), 'utf8'), 'untouched');
    await assert.rejects(readFile(path.join(configs, '.devkit-plugin-inventory.json')), { code: 'ENOENT' });
  }
  return { configs, archive, cli, checkState };
}

test('standalone restore previews missing and unknown plugins, then restores only the business data', async t => {
  const { configs, cli, checkState } = await fixture(t, inventory);
  const area = path.join(configs, configRestoreDirectory);
  const preview = await cli('--preview');
  assert.match(preview, /预览/);
  assert.ok(preview.includes(configs));
  assert.doesNotMatch(preview, /已恢复/);
  assert.ok(preview.includes(path.join(area, 'configs-before-restore-')));
  assert.match(preview, /预计备份位置/);
  await checkState('original');
  assert.equal(await pendingConfigRestore(configs), undefined);
  assert.deepEqual(await readRestoredPlugins(configs), {});
  assert.deepEqual(await readdir(area), []);

  const restored = await cli();
  assert.match(restored, /已恢复 配置备份 test\.zip/);
  for (const report of [preview, restored]) {
    assert.match(report, /duo[^\n]*尚未安装/);
    assert.match(report, /unknown-archive-extension[^\n]*未收录/);
  }
  await checkState('restored');
  assert.equal(await pendingConfigRestore(configs), undefined);
  assert.deepEqual(await readRestoredPlugins(configs), { pluginInventory: inventory });
  const backups = (await readdir(area)).filter(name => name.startsWith('configs-before-restore-'));
  assert.equal(backups.length, 1);
  assert.ok(restored.includes(path.join(area, backups[0])));
  assert.equal(await readFile(path.join(area, backups[0], 'projects', 'demo.json'), 'utf8'), '{"name":"original"}');
});

test('standalone preview and restore still accept a legacy ZIP with no plugin inventory', async t => {
  const { configs, cli, checkState } = await fixture(t);
  const preview = await cli('--preview');
  assert.match(preview, /预览/);
  assert.match(preview, /没有插件清单/);
  await checkState('original');
  assert.equal(await pendingConfigRestore(configs), undefined);
  const restored = await cli();
  assert.match(restored, /已恢复/);
  assert.match(restored, /没有插件清单/);
  await checkState('restored');
  assert.equal(await pendingConfigRestore(configs), undefined);
  assert.deepEqual(await readRestoredPlugins(configs), {});
});

test('preview cannot apply or replace an already queued restore of the same ZIP', async t => {
  const { configs, archive, cli, checkState } = await fixture(t, inventory);
  const prepared = await prepareConfigRestore(configs, archive);
  const pending = await prepared.queue();
  await assert.rejects(cli('--preview'), /已有配置备份等待恢复/);
  await checkState('original');
  assert.deepEqual(await pendingConfigRestore(configs), pending);
});
