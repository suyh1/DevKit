// Run with the installed Electron executable in Node mode. Exercise the ZIP
// modules inside app.asar without using any real profiles or configuration.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyDesktopResources } from './release-integrity.mjs';

assert.ok(process.versions.electron && process.env.ELECTRON_RUN_AS_NODE === '1');
const mac = process.platform === 'darwin';
const bin = path.dirname(process.execPath);
const directory = mac ? path.resolve(bin, '../../..') : bin;
await verifyDesktopResources(directory, process.platform, { installed: true });
const server = path.join(bin, mac ? '../Resources' : 'resources', 'app.asar', 'server');
const { saveSelectedConfigArchive } = await import(pathToFileURL(path.join(server, 'config-archive.mjs')));
const { prepareConfigRestore, applyConfigRestore } = await import(pathToFileURL(path.join(server, 'config-restore.mjs')));
const temp = await mkdtemp(path.join(tmpdir(), 'devkit-installed-configs-'));
try {
  const source = path.join(temp, 'source'), target = path.join(temp, 'target');
  const content = '离线配置 1234\n'.repeat(4096);
  await mkdir(source);
  await writeFile(path.join(source, '文档.txt'), content);
  const folder = path.join(temp, '离线备份');
  await mkdir(folder);
  const archive = await saveSelectedConfigArchive(source, folder, undefined, { folder: true });
  assert.equal(archive, path.join(folder, 'DevKit-configs.zip'));
  const prepared = await prepareConfigRestore(target, archive);
  assert.equal(prepared.files, 1);
  await prepared.queue();
  await applyConfigRestore(target);
  assert.equal(await readFile(path.join(target, '文档.txt'), 'utf8'), content);
  console.log('Installed Electron resources and offline ZIP round trip verified');
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 3 });
}
