import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, symlink, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createPackage } from '@electron/asar';
import { buildFingerprint, desktopSources, releaseTargets, sha256, validateIdentity, verifyReleaseSearch, verifyRuntime } from './release-integrity.mjs';
import { searchStaticFiles, taskWorkerPath } from '../shared/web-assets.mjs';
import { cleanArtifacts } from './clean-artifacts.mjs';
import { pendingPluginUploads, pluginFilename, pluginReleaseUrl, pluginVersions, validatePluginCatalog } from './plugin-versions.mjs';

const samplePlugins = Object.entries(pluginVersions).map(([id, version]) => {
  const filename = pluginFilename(id);
  return { id, version, filename, sha256: sha256(id), size: id.length, url: pluginReleaseUrl + filename };
});

test('plugin filenames include the target only for SSH and new versions never overwrite old packages', () => {
  assert.equal(pluginFilename('mermaid', '1.0.0'), 'mermaid-1.0.0.devkit-plugin');
  assert.equal(pluginFilename('project-todos', '1.0.0'), 'project-todos-1.0.0.devkit-plugin');
  for (const target of ['win32-x64', 'linux-x64', 'linux-arm64'])
    assert.equal(pluginFilename('ssh-node-' + target, '1.0.0'), `ssh-node-${target}-1.0.0.devkit-plugin`);
  for (const invalid of ['1', '01.0.0', '1.0.0-beta', sha256('mermaid')])
    assert.throws(() => pluginFilename('mermaid', invalid));
  validatePluginCatalog({ plugins: samplePlugins });
  const [first, ...rest] = samplePlugins;
  for (const change of [{ version: '1' }, { filename: first.id + '-' + first.sha256 + '.devkit-plugin' }, { sha256: '' }, { url: 'other' }])
    assert.throws(() => validatePluginCatalog({ plugins: [{ ...first, ...change }, ...rest] }));
  const assets = samplePlugins.map(item => ({ name: item.filename, size: item.size, digest: 'sha256:' + item.sha256 }));
  assert.deepEqual(pendingPluginUploads(samplePlugins, assets), []);
  assert.throws(() => pendingPluginUploads([{ ...first, sha256: sha256('other') }], assets), /Bump/);
  const update = { ...first, filename: pluginFilename(first.id, '2.1.3'), version: '2.1.3' };
  assert.deepEqual(pendingPluginUploads([update, ...rest], assets), [update]);
});

test('release search verifies the portal allowlist, tokenizer, model, index and WASM bytes', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-search-release-'));
  async function put(file, value) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, value);
  }
  try {
    const dist = path.join(root, 'dist');
    const assets = [...searchStaticFiles];
    await put('dist/' + taskWorkerPath, 'worker');
    for (const name of assets) {
      await put('public/' + name, 'data');
      await put('dist/' + name, 'data');
    }
    for (const suffix of ['mjs', 'wasm']) {
      const file = 'assets/ort-wasm-simd-threaded-fixture.' + suffix;
      await put('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.' + suffix, suffix);
      await put('dist/' + file, suffix);
      assets.push(file);
    }
    await put('dist/.vite/manifest.json', JSON.stringify({
      'portal.html': { file: 'portal.html', dynamicImports: ['search'] }, search: { file: taskWorkerPath, assets },
    }));
    await verifyReleaseSearch(root, dist);
    await put('dist/task-search/action-vectors.json', 'stale');
    await assert.rejects(verifyReleaseSearch(root, dist), /action-vectors/);
  } finally {
    assert.equal(path.dirname(root), tmpdir());
    await rm(root, { recursive: true, force: true });
  }
});

test('release collection rejects modified, stale and wrong-architecture packages', () => {
  const bytes = Buffer.from('installer'), target = releaseTargets('1.4.0')[2];
  const identity = { ...target, version: '1.4.0', buildSha256: 'build', sha256: sha256(bytes), bytes: bytes.length };
  assert.equal(validateIdentity(identity, target, '1.4.0', bytes, 'build'), sha256(bytes));
  for (const change of [{ arch: 'x64' }, { version: '1.3.0' }, { name: '../wrong.deb' }, { format: 'dir' }, { buildSha256: 'old' }, { bytes: 0 }, { sha256: 'corrupted' }]) assert.throws(() => validateIdentity({ ...identity, ...change }, target, '1.4.0', bytes, 'build'));
  assert.throws(() => validateIdentity(identity, target, '1.4.0', Buffer.from('changed'), 'build'));
  const macTarget = releaseTargets('1.4.0')[3];
  assert.deepEqual(macTarget, { platform: 'darwin', arch: 'arm64', format: 'dmg', folder: 'macos-arm64', name: 'DevKit_1.4.0_arm64.dmg' });
  validateIdentity({ ...macTarget, version: '1.4.0', buildSha256: 'build', sha256: sha256(bytes), bytes: bytes.length }, macTarget, '1.4.0', bytes, 'build');
});
test('runtime inspection detects stale lazy chunks, desktop source and app versions in real ASAR archives', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-release-check-'));
  try {
    const stage = path.join(root, 'stage'), archive = path.join(root, 'app.asar');
    await mkdir(path.join(stage, 'dist', 'assets'), { recursive: true });
    await mkdir(path.join(root, 'dist', 'assets'), { recursive: true });
    await mkdir(path.join(root, 'electron'), { recursive: true });
    for (const name of ['server', 'shared']) {
      await mkdir(path.join(root, name)); await mkdir(path.join(stage, name));
      await writeFile(path.join(root, name, 'model.mjs'), name); await writeFile(path.join(stage, name, 'model.mjs'), name);
    }
    await writeFile(path.join(stage, 'package.json'), JSON.stringify({ version: '1.4.0' }));
    for (const [name, content] of [['index.html', 'index'], ['assets/worker.js', 'worker']]) {
      await writeFile(path.join(root, 'dist', name), content); await writeFile(path.join(stage, 'dist', name), content);
    }
    for (const name of desktopSources) {
      await writeFile(path.join(root, 'electron', name), name); await writeFile(path.join(stage, name), name);
    }
    await mkdir(path.join(root, 'build', 'icons'), { recursive: true });
    await writeFile(path.join(root, 'build', 'icons', '128x128.png'), 'icon');
    await writeFile(path.join(stage, 'tray-icon.png'), 'icon');
    const catalog = JSON.stringify({ plugins: samplePlugins });
    await mkdir(path.join(root, 'dist', '.vite'));
    await writeFile(path.join(root, 'dist', '.vite', 'official-plugins.json'), catalog);
    await writeFile(path.join(stage, 'official-plugins.json'), catalog);
    await writeFile(path.join(root, 'server', 'todo-lists.mjs'), 'optional backend');
    await createPackage(stage, archive);
    const fingerprint = await verifyRuntime(root, archive, '1.4.0');
    assert.match(fingerprint, /^[a-f0-9]{64}$/);
    assert.equal(await buildFingerprint(root), fingerprint);
    await writeFile(path.join(root, 'electron', 'desktop-preferences.cjs'), 'changed settings');
    await assert.rejects(verifyRuntime(root, archive, '1.4.0'), /desktop-preferences.cjs/);
    await writeFile(path.join(root, 'electron', 'desktop-preferences.cjs'), 'desktop-preferences.cjs');
    await writeFile(path.join(root, 'build', 'icons', '128x128.png'), 'changed icon');
    await assert.rejects(verifyRuntime(root, archive, '1.4.0'), /tray-icon.png/);
    await writeFile(path.join(root, 'build', 'icons', '128x128.png'), 'icon');
    await assert.rejects(verifyRuntime(root, archive, '1.3.0'), /version/);
    await writeFile(path.join(root, 'dist', 'assets', 'worker.js'), 'new worker');
    await assert.rejects(verifyRuntime(root, archive, '1.4.0'), /worker.js/);
    assert.notEqual(await buildFingerprint(root), fingerprint);
    await writeFile(path.join(root, 'dist', 'assets', 'worker.js'), 'worker');
    await writeFile(path.join(root, 'server', 'model.mjs'), 'changed server');
    await assert.rejects(verifyRuntime(root, archive, '1.4.0'), /server\/model.mjs/);
    await writeFile(path.join(root, 'server', 'model.mjs'), 'server');
    await writeFile(path.join(root, 'electron', 'preload.cjs'), 'new bridge');
    await assert.rejects(verifyRuntime(root, archive, '1.4.0'), /preload.cjs/);
    await mkdir(path.join(stage, 'ssh-node'));
    await writeFile(path.join(stage, 'ssh-node', 'linux-arm64.gz'), 'optional binary');
    const corrupted = path.join(root, 'corrupted.asar');
    await createPackage(stage, corrupted);
    await assert.rejects(verifyRuntime(root, corrupted, '1.4.0'), /Optional plugin payload/);
  } finally {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('devkit-release-check-'));
    await rm(root, { recursive: true, force: true });
  }
});

test('artifact cleanup keeps the two newest versions and removes only managed outputs', async () => {
  const temp = await realpath(tmpdir());
  const fixture = await mkdtemp(path.join(temp, 'devkit-artifact-check-'));
  const artifacts = path.join(fixture, 'artifacts');
  async function put(relative, content = relative) {
    const filename = path.join(artifacts, relative);
    await mkdir(path.dirname(filename), { recursive: true });
    await writeFile(filename, content);
    return filename;
  }
  try {
    const recent = await put('release-1.10.0/DevKit_1.10.0_x64-setup.exe', 'current binary');
    const pluginFile = bytes => `mermaid-${sha256(bytes)}.devkit-plugin`;
    const currentPlugin = await put('release-1.10.0/mermaid-1.0.0.devkit-plugin', 'current');
    const superseded = await put('release-1.10.0/' + pluginFile('superseded'), 'superseded');
    const changedPlugin = await put('release-1.10.0/' + pluginFile('edited'), 'unknown data');
    await put('release-1.10.0/official-plugins.json', JSON.stringify({ plugins: [{ id: 'mermaid', version: '1.0.0', filename: path.basename(currentPlugin), sha256: sha256('current') }] }));
    const oldPlugin = await put('release-1.7.0/ssh-node-linux-arm64-1.0.0.devkit-plugin');
    await put('release-1.10.0/DevKit_1.10.0_x64-setup.exe.build.json', 'current receipt');
    const previous = await put('linux-arm64/DevKit_1.9.0-1_arm64.deb');
    const oldMac = await put('macos-arm64/DevKit_1.9.0_arm64.dmg');
    const recentMac = await put('macos-arm64/DevKit_1.10.0_arm64.dmg', 'current dmg');
    const prerelease = await put('release-1.10.0-rc.1/DevKit_ProjectCenter_1.10.0-rc.1_node24.zip');
    const old = await put('release-1.8.0/DevKit_ProjectCenter_1.8.0_node24.zip');
    const oldBackup = await put('previous-release-1.8.0-20261117-130000/DevKit_ProjectCenter_1.8.0_node24.zip');
    const duplicate = await put('windows-x64/DevKit_1.10.0_x64-setup.exe', 'current binary');
    await put('windows-x64/DevKit_1.10.0_x64-setup.exe.build.json', 'current receipt');
    const unrelated = await put('windows-x64/custom-tools.exe');
    const unknownReleaseFile = await put('release-1.4.0/my-notes.txt');
    const portableData = await put('release-1.3.0/DevKit-win32-x64/configs/projects.json');
    const work = await put('desktop-runtime/DevKit-win32-x64/resources/app.asar');
    const testData = await put('project-server-check-AbC789/first/configs/projects.json');
    const unrecognizedVersion = await put('release-99.0.0/notes.txt');
    const options = { directory: fixture, includeWork: true, deduplicate: true };
    const preview = await cleanArtifacts({ ...options, dryRun: true });
    assert.deepEqual(preview.kept, ['1.10.0', '1.10.0-rc.1']);
    await readFile(old);
    const result = await cleanArtifacts(options);
    assert.deepEqual(result, preview);
    for (const filename of [previous, oldMac, old, oldBackup, duplicate, work, testData, superseded, oldPlugin]) {
      await assert.rejects(readFile(filename), { code: 'ENOENT' });
    }
    for (const filename of [recent, recentMac, prerelease, unrelated, unknownReleaseFile, portableData, unrecognizedVersion, currentPlugin, changedPlugin]) await readFile(filename);
    assert.deepEqual((await cleanArtifacts(options)).removed, []);

    const linked = path.join(fixture, 'linked-project');
    await mkdir(linked);
    await symlink(artifacts, path.join(linked, 'artifacts'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(cleanArtifacts({ directory: linked }), /Unsafe artifacts directory/);
  } finally {
    const resolved = await realpath(fixture);
    assert.equal(path.relative(temp, path.dirname(resolved)), '');
    assert.ok(path.basename(resolved).startsWith('devkit-artifact-check-'));
    await rm(fixture, { recursive: true, force: true });
  }
});
