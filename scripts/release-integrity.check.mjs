import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, symlink, writeFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stageXcap, checkRpmXcap } from './xcap.mjs';
import { createPackage, createPackageWithOptions } from '@electron/asar';
import { publishRelease } from './publish-release.mjs';
import { buildFingerprint, desktopCommand, desktopSources, releaseAssets, releaseTargets, sha256, validateIdentity, verifyDesktopResources, verifyReleaseSearch, verifyRuntime } from './release-integrity.mjs';
import { fileURLToPath } from 'node:url';
import { desktopLocales } from './desktop-locales.mjs';
import { cleanArtifacts } from './clean-artifacts.mjs';
import { supportedPluginFor, validateCatalog } from '../server/plugin-catalog.mjs';
import { fixtureCatalog, pluginManifest, publicKey, signedCatalog } from './plugin-fixture.mjs';
import { libraryName } from '../shared/plugin-catalog-v3.mjs';

for (const { platform, folder } of releaseTargets('1.0.0')) {
  test(folder + ' keeps Chinese and fallback locales and excludes internal design materials', async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'devkit-locales-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const mac = platform === 'darwin';
    const runtime = mac ? path.join(root, 'DevKit.app') : root;
    const packs = path.join(runtime, mac ? 'Contents/Frameworks/Electron Framework.framework/Versions/A/Resources' : 'locales');
    const file = name => path.join(packs, mac ? name + '.lproj/locale.pak' : name + '.pak');
    await mkdir(path.join(root, 'docs'));
    for (const name of mac ? ['en', 'zh_CN', 'zh_TW', 'zh_TW_FEMININE', 'de', 'de_NEUTER'] : ['en-US', 'zh-CN', 'zh-TW', 'de']) {
      await mkdir(path.dirname(file(name)), { recursive: true });
      await writeFile(file(name), name);
      if (mac && !name.endsWith('NEUTER') && !name.endsWith('FEMININE')) {
        await mkdir(path.join(runtime, 'Contents/Resources', name + '.lproj'), { recursive: true });
      }
    }
    await writeFile(path.join(packs, 'icudtl.dat'), 'keep');
    await assert.rejects(verifyDesktopResources(root, platform), /Unexpected Electron locale/);
    await desktopLocales(runtime, platform, { prune: true });
    await verifyDesktopResources(root, platform);
    await mkdir(path.join(root, 'official-plugins'));
    await assert.rejects(verifyDesktopResources(root, platform), /Installed plugin data/);
    await verifyDesktopResources(root, platform, { installed: true });
    await rmdir(path.join(root, 'official-plugins'));
    for (const file of [libraryName, 'CATALOG-V3.JSON', 'catalog-head.json', '.catalog-head.json', 'sample.devkit-plugin']) {
      const nested = path.join(root, 'docs', file);
      await writeFile(nested, 'unexpected');
      await assert.rejects(verifyDesktopResources(root, platform), /Installed plugin data/);
      await rm(nested);
    }
    await assert.rejects(readFile(file('de')), { code: 'ENOENT' });
    if (mac) {
      assert.equal(await readFile(file('zh_TW_FEMININE'), 'utf8'), 'zh_TW_FEMININE');
      await assert.rejects(readFile(file('de_NEUTER')), { code: 'ENOENT' });
    }
    assert.equal(await readFile(path.join(packs, 'icudtl.dat'), 'utf8'), 'keep');
    await mkdir(path.join(root, 'docs/design'));
    await assert.rejects(verifyDesktopResources(root, platform), /design materials/);
    await rm(file(mac ? 'en' : 'en-US'));
    await assert.rejects(desktopLocales(runtime, platform), /Missing Electron locale|ENOENT/);
  });
}

test('an isolated catalog is signed and covers every supported target', async () => {
  const doc = fixtureCatalog();
  const plugins = validateCatalog(doc,publicKey);
  const platforms = releaseTargets('1.0.0').map(({platform,arch}) => platform + '-' + arch);
  assert.ok(plugins.every(p => platforms.some(target => supportedPluginFor(p,target)) && p.category && p.categoryName && p.categoryEn && p.icon));
  for (const target of platforms) {
    const supported=plugins.filter(item=>supportedPluginFor(item,target));
    for (const kind of ['driver','tool','workspace','enhancement','renderer','protocol'])
      assert.ok(supported.some(p=>p.kind===kind),target+' missing '+kind);
  }
  doc.receipts[0].plugins[0].version = '99.0.0';
  assert.throws(() => validateCatalog(doc,publicKey), /签名/);
});

test('the desktop and standalone service exclude optional libraries and native modules', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const runtime = JSON.parse(await readFile(new URL('./server-runtime.json', import.meta.url), 'utf8'));
  assert.ok(!manifest.dependencies.prettier && !manifest.devDependencies.prettier);
  for (const name of ['prettier','@faker-js/faker','@serialport/bindings-cpp','@serialport/stream','@novnc/novnc','basic-ftp','protobufjs','markdown-it','modern-tar']) {
    assert.ok(!manifest.dependencies[name], name);
    assert.ok(!runtime.includes(name), name);
  }
});

test('release excludes optional search payloads even when unreferenced', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-search-release-'));
  async function put(file, value) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, value);
  }
  try {
    const dist = path.join(root, 'dist');
    await put('scripts/runtime-assets.json', await readFile(new URL('./runtime-assets.json', import.meta.url)));
    await put('dist/.vite/runtime-chunks.json', '[]');
    await put('dist/.vite/manifest.json', JSON.stringify({ 'portal.html': { file: 'portal.html' } }));
    await verifyReleaseSearch(root, dist);
    await put('dist/licenses/ui-components.txt', 'UI notices');
    await put('dist/assets/border-beam-abcdefgh.js', 'export default {}');
    await put('dist/.vite/runtime-chunks.json', '["assets/border-beam-abcdefgh.js"]');
    await verifyReleaseSearch(root, dist);
    await put('dist/.vite/runtime-chunks.json', '["assets/index.es-abcdefgh.js"]');
    await assert.rejects(verifyReleaseSearch(root, dist), /Unexpected asset payload/);
    await put('dist/.vite/runtime-chunks.json', '["assets/border-beam-abcdefgh.js"]');
    await put('dist/licenses/unknown.txt', 'unknown');
    await assert.rejects(verifyReleaseSearch(root, dist), /payload/);
    await rm(path.join(dist, 'licenses/unknown.txt'));
    for (const name of ['assets/ort-wasm-test.wasm', 'assets/model.onnx', 'task-search/worker.js', 'assets/future-unlisted.js', 'assets/mermaid.min-abcdefgh.js', 'private/.offline-source.json', libraryName, 'catalog-v3.json', 'catalog-head.json', '.catalog-next.json', '.plugin-group-commit.json', '.devkit-library-v3.json', 'dev-plugins.json', 'catalog-candidate.json']) {
      await put('dist/' + name, 'stale');
      await assert.rejects(verifyReleaseSearch(root, dist), /payload/);
      await rm(path.join(dist, name));
    }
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
test('desktop-only command has reproducible bytes and all launchers route it without a window', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const command = await desktopCommand(root);
  assert.equal(command.archive, 'check-offline.mjs');
  assert.equal(sha256(command.content), sha256((await desktopCommand(root)).content));
  assert.doesNotMatch(command.content.toString(), /official-plugins|document\.querySelector|window\.devkit/);
  const policy = JSON.parse(await readFile(path.join(root, 'scripts/runtime-assets.json')));
  assert.ok(!policy.sources.includes(command.archive));
  for (const name of ['build/cli/devkit-macos.sh','build/cli/devkit.cmd','scripts/make-deb.py']) {
    const script = await readFile(path.join(root, name), 'utf8');
    assert.match(script, /ELECTRON_RUN_AS_NODE=1/);
    assert.match(script, /app\.asar[\\/]desktop-cli\.mjs/);
    if (name.endsWith('.py')) assert.ok(script.includes('plugin|offline|'));
  }
});

test('runtime inspection detects stale lazy chunks, desktop source and app versions in real ASAR archives', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-release-check-'));
  try {
    const stage = path.join(root, 'stage'), archive = path.join(root, 'app.asar');
    await mkdir(path.join(stage, 'dist', 'assets'), { recursive: true });
    await mkdir(path.join(root, 'dist', 'assets'), { recursive: true });
    await mkdir(path.join(root, 'scripts'));
    await writeFile(path.join(root, 'scripts/runtime-assets.json'), JSON.stringify({ sources: ['server/model.mjs', 'shared/model.mjs'] }));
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
    await mkdir(path.join(root, 'dist', '.vite'));
    await writeFile(path.join(root, 'server', 'todo-lists.mjs'), 'optional backend');
    await createPackage(stage, archive);
    const fingerprint = await verifyRuntime(root, archive, '1.4.0');
    assert.match(fingerprint, /^[a-f0-9]{64}$/);
    assert.equal(await buildFingerprint(root), fingerprint);
    if (['win32-x64', 'darwin-arm64', 'linux-x64', 'linux-arm64'].includes(process.platform+'-'+process.arch)) {
      const target = process.platform+'-'+process.arch;
      await assert.rejects(verifyRuntime(root, archive, '1.4.0', target), /xcap.node/);
      const nativeArchive = path.join(root, 'native.asar');
      await stageXcap(fileURLToPath(new URL('../', import.meta.url)), stage, process.platform, process.arch);
      await createPackageWithOptions(stage, nativeArchive, { unpack: '**/*.node' });
      assert.equal(await verifyRuntime(root, nativeArchive, '1.4.0', target), fingerprint);
      await writeFile(nativeArchive+'.unpacked/xcap.node', 'corrupted');
      await assert.rejects(verifyRuntime(root, nativeArchive, '1.4.0', target), /Unexpected XCap/);
      await rm(path.join(stage, 'xcap.node'));
      await rm(path.join(stage, 'LICENSE-node-screenshots'));
    }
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
    for (const name of ['region-capture.cjs','region-preload.cjs','capture-scroll.cjs','capture-visibility.cjs']) {
      assert.ok(desktopSources.includes(name));
      await writeFile(path.join(root, 'electron', name), 'changed selection');
      await assert.rejects(verifyRuntime(root, archive, '1.4.0'), /region-|capture-/);
      await writeFile(path.join(root, 'electron', name), name);
    }
    await writeFile(path.join(root, 'electron', 'preload.cjs'), 'new bridge');
    await assert.rejects(verifyRuntime(root, archive, '1.4.0'), /preload.cjs/);
    for (const [file, expected] of [
      ['node_modules/ssh2/' + libraryName, /Optional plugin payload.*plugin-catalog-v3/],
      ['node_modules/ssh2/catalog-v3.json', /Optional plugin payload.*catalog-v3/],
      ['node_modules/prettier/standalone.mjs', /Optional plugin payload.*node_modules\/prettier/],
      ['node_modules/@serialport/binding.node', /Optional plugin payload.*serialport/],
      ['node_modules/@faker-js/index.js', /Optional plugin payload.*faker-js/],
      ['server/linux-manual/guide.md', /Optional plugin payload.*linux-manual/],
      ['server/future/service.mjs', /Optional plugin payload.*future/],
      ['node_modules/new-package/index.js', /Optional plugin payload.*new-package/],
      ['ssh-node/linux-arm64.gz', /Optional plugin payload.*ssh-node/],
    ]) {
      const payload = path.join(stage, file);
      await mkdir(path.dirname(payload), { recursive: true });
      await writeFile(payload, 'optional plugin');
      const corrupted = path.join(root, file.replaceAll('/', '_') + '.asar');
      await createPackage(stage, corrupted);
      await assert.rejects(verifyRuntime(root, corrupted, '1.4.0'), expected);
      await rm(payload);
      await rmdir(path.dirname(payload));
    }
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
    const pluginFile = bytes => `sketch-${sha256(bytes)}.devkit-plugin`;
    const currentPlugin = await put('release-1.10.0/sketch-1.0.0.devkit-plugin', 'current');
    const superseded = await put('release-1.10.0/' + pluginFile('superseded'), 'superseded');
    const changedPlugin = await put('release-1.10.0/' + pluginFile('edited'), 'unknown data');
    const describe = (id, bytes) => ({
      ...pluginManifest(id, '1.0.0'), filename: id + '-1.0.0.devkit-plugin',
      sha256: sha256(bytes), size: Buffer.byteLength(bytes),
    });
    const current = describe('sketch', 'current');
    const signed = signedCatalog(current);
    const currentCatalog = await put('release-1.10.0/' + libraryName, signed);
    const echoPackage = await put('test-plugins/echo-1.0.0.devkit-plugin');
    const formatterPackage = await put('test-plugins/cleaner-1.0.0.devkit-plugin');
    const searchPackage = await put('test-plugins/matcher-1.0.0.devkit-plugin');
    const fixturePackage = await put('test-plugins/sketch-1.0.0.devkit-plugin');
    const userPackage = await put('my-offline-library/echo-1.0.0.devkit-plugin');
    const userFile = await put('test-plugins/my-test.devkit-plugin');
    const oldPlugin = await put('release-1.7.0/agent-runtime-linux-arm64-1.0.0.devkit-plugin');
    const fixtures = [];
    for (const file of [echoPackage, formatterPackage, searchPackage, fixturePackage, oldPlugin]) {
      fixtures.push(describe(path.basename(file).split('-1.0.0.')[0], await readFile(file)));
    }
    await writeFile(path.join(fixture, libraryName), signedCatalog(...fixtures));
    const editedFixture = await put('release-1.5.0/echo-1.0.0.devkit-plugin', 'unknown user package');
    const historical = await put('release-1.6.0/official-plugins.json', 'unrecognized historical data');
    const offlineCopy = await put('release-1.1.0/DevKit-linux-x64/library/' + libraryName, signed);
    const offlineHistory = await put('release-1.0.0/DevKit-darwin-arm64/.catalogs/old/receipt.json');
    await put('release-1.10.0/DevKit_1.10.0_x64-setup.exe.build.json', 'current receipt');
    const backup = 'previous-release-1.10.0-20261117-130001/';
    const copied = await put(backup + 'DevKit_1.10.0_x64-setup.exe', 'current binary');
    await put(backup + 'DevKit_1.10.0_x64-setup.exe.build.json', 'current receipt');
    const altered = await put('previous-release-1.10.0-20261117-130002/DevKit_1.10.0_x64-setup.exe', 'current binary');
    await put('previous-release-1.10.0-20261117-130002/DevKit_1.10.0_x64-setup.exe.build.json', 'altered receipt');
    const missingProof = await put('previous-release-1.10.0-20261117-130003/DevKit_1.10.0_x64-setup.exe', 'current binary');
    const privatePath = 'previous-release-1.10.0-20261117-130004/';
    await put(privatePath + 'DevKit_1.10.0_x64-setup.exe', 'current binary');
    await put(privatePath + 'DevKit_1.10.0_x64-setup.exe.build.json', 'current receipt');
    const privateCopy = await put(privatePath + 'notes.txt');
    const oldRpm = await put('linux-x64-rpm/DevKit-1.0.0-1.x86_64.rpm');
    const oldProof = await put('linux-x64-rpm/DevKit-1.0.0-1.x86_64.rpm.build.json');
    const otherRpm = await put('linux-x64-rpm/unrelated-1.0.0-1.x86_64.rpm');
    const previous = await put('linux-arm64/DevKit_1.9.0-1_arm64.deb');
    const oldMac = await put('macos-arm64/DevKit_1.9.0_arm64.dmg');
    const recentMac = await put('macos-arm64/DevKit_1.10.0_arm64.dmg', 'current dmg');
    const prerelease = await put('release-1.10.0-rc.1/DevKit_ProjectCenter_1.10.0-rc.1_node24.zip');
    const old = await put('release-1.8.0/DevKit_ProjectCenter_1.8.0_node24.zip');
    const oldBackup = await put('previous-release-1.8.0-20261117-130000/DevKit_ProjectCenter_1.8.0_node24.zip');
    const duplicate = await put('windows-x64/DevKit_1.10.0_x64-setup.exe', 'current binary');
    await put('windows-x64/DevKit_1.10.0_x64-setup.exe.build.json', 'current receipt');
    const unrelated = await put('windows-x64/custom-tools.exe');
    const nsis7z = await put('windows-x64/DevKit-1.10.0-x64.nsis.7z');
    const nsisZip = await put('windows-x64/devkit-1.10.0-x64.nsis.zip');
    const unrelatedZip = await put('windows-x64/my-archive.nsis.7z');
    const unknownReleaseFile = await put('release-1.4.0/my-notes.txt');
    const installedData = await put('release-1.2.0/DevKit-win32-x64/official-plugins/sketch.json');
    const portableData = await put('release-1.3.0/DevKit-win32-x64/configs/projects.json');
    const work = await put('desktop-runtime/DevKit-win32-x64/resources/app.asar');
    const commandWork = await put('desktop-package-AbC123/linux-arm64/check-offline.mjs');
    const customCommand = await put('user-files/check-offline.mjs');
    const testData = await put('project-server-check-AbC789/first/configs/projects.json');
    const unrecognizedVersion = await put('release-99.0.0/notes.txt');
    const options = { publicKey, directory: fixture, includeWork: true, deduplicate: true };
    for (const invalid of ['not JSON', JSON.stringify({ plugins: [current] }), signed.replace('"sketch"', '"edited"')]) {
      await writeFile(currentCatalog, invalid);
      assert.ok(!(await cleanArtifacts({ ...options, dryRun: true })).removed.includes(path.relative(fixture, superseded)));
      await readFile(superseded);
    }
    await writeFile(currentCatalog, signed);
    await writeFile(currentPlugin, 'changed');
    assert.ok(!(await cleanArtifacts({ ...options, dryRun: true })).removed.includes(path.relative(fixture, superseded)));
    await readFile(superseded);
    await writeFile(currentPlugin, 'current');
    const preview = await cleanArtifacts({ ...options, dryRun: true });
    assert.deepEqual(preview.kept, ['1.10.0', '1.10.0-rc.1']);
    await readFile(old);
    await readFile(copied);
    const result = await cleanArtifacts(options);
    await assert.rejects(readFile(commandWork), { code: 'ENOENT' });
    await readFile(customCommand);
    assert.deepEqual(result, preview);
    for (const item of [nsis7z, nsisZip]) await assert.rejects(readFile(item), { code: 'ENOENT' });
    await readFile(unrelatedZip);
    for (const filename of [oldRpm, oldProof, copied, previous, oldMac, old, oldBackup, duplicate, work, testData, superseded, oldPlugin, fixturePackage, searchPackage, echoPackage, formatterPackage]) {
      await assert.rejects(readFile(filename), { code: 'ENOENT' });
    }
    for (const filename of [otherRpm, altered, missingProof, privateCopy, recent, recentMac, prerelease, unrelated, unknownReleaseFile, installedData, portableData, unrecognizedVersion, currentPlugin, currentCatalog, changedPlugin, userPackage, userFile, editedFixture, historical, offlineCopy, offlineHistory]) await readFile(filename);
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

for (const [version, count] of [['4.2.4', 11], ['5.0.1', 12]]) test(`only verified installers, standalone ZIP and five proofs enter release ${version}`, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'devkit-public-assets-'));
  t.after(() => rm(directory, { recursive:true, force:true }));
  const put = async (name, value) => writeFile(path.join(directory, name), typeof value === 'string' ? value : JSON.stringify(value));
  const buildSha256 = sha256('source'), files = [];
  for (const {name, folder} of releaseTargets(version)) {
    await put(name, name);
    files.push({ name, target:folder, bytes:name.length, sha256:sha256(name), buildSha256 });
  }
  await put('release.json', { version, buildSha256, files });
  await put('SHA256SUMS', files.map(file => file.sha256 + '  ' + file.name).join('\n') + '\n');
  const zip = 'DevKit_ProjectCenter_' + version + '_node24.zip';
  const server = { version, name:zip, bytes:zip.length, sha256:sha256(zip) };
  const proof = { version, zip, sha256:server.sha256, actualExtractedNodeServer:true };
  await put(zip, zip);
  await put('project-server.json', server);
  await put('project-server-verification.json', proof);
  await put('PROJECT-SERVER-SHA256SUMS', server.sha256 + '  ' + zip + '\n');
  await put('unrelated.zip', 'must never be uploaded');
  await put('scratch.exe', 'scratch');
  const assets = await releaseAssets(directory, version);
  assert.equal(assets.length, count);
  assert.equal(assets.some(file => file.name.endsWith('.dmg')), version !== '4.2.4');
  assert.deepEqual(assets.slice(0, files.length + 1).map(file => file.name), [...files.map(file => file.name), zip]);
  assert.ok(assets.every(item => item.size > 0 && /^sha256:[0-9a-f]{64}$/.test(item.digest)));
  await put('project-server-verification.json', { ...proof, sha256:sha256('other build') });
  await assert.rejects(releaseAssets(directory, version), /Standalone server/);
  await put('project-server-verification.json', proof);
  await put('PROJECT-SERVER-SHA256SUMS', server.sha256 + '  unwanted.zip');
  await assert.rejects(releaseAssets(directory, version), /checksums/);
  await put(files[1].name, 'changed');
  await assert.rejects(releaseAssets(directory, version), /Desktop release mismatch/);
});

test('draft recovery uploads only missing or changed assets and never edits a public release', () => {
  const tag = '5.0.1', notes = 'Release notes', notesFile = '/tmp/notes.md', repository = 'example/DevKit';
  const assets = Array.from({length:10}, (_, i) => ({ name:'asset-' + i, size:i + 1, digest:'sha256:' + sha256(String(i)) }));
  let remote;
  const writes = [];
  let damaged = false;
  const gh = (...args) => {
    if (args[0] === 'api') {
      assert.equal(args[1], 'repos/example/DevKit/releases/99');
      return JSON.stringify(remote);
    }
    assert.equal(args[0], 'release');
    assert.equal(args[2], tag);
    if (args[1] === 'view') {
      if (!remote) throw Object.assign(Error('Missing'), { stderr:'release not found\n' });
      return String(remote.id) + '\n';
    }
    writes.push(args[1]);
    if (args[1] === 'create') {
      assert.ok(args.includes('--verify-tag') && args.includes('--draft'));
      remote = { id:99, tag_name:tag, draft:true, prerelease:false, assets:[] };
    } else if (args[1] === 'upload') {
      assert.equal(remote.draft, true);
      for (const name of args.slice(4)) {
        const item = assets.find(file => file.name === name);
        remote.assets = remote.assets.filter(file => file.name !== name);
        remote.assets.push({ ...item, state:'uploaded' });
      }
      if (damaged) remote.assets.at(-1).digest = 'changed';
    } else {
      assert.equal(args[1], 'edit');
      assert.ok(args.includes('--draft=false') && args.includes('--latest'));
      Object.assign(remote, { draft:false, name:'DevKit ' + tag, body:notes });
    }
  };
  const run = () => publishRelease({ tag, assets, repository, notes, notesFile, gh });
  damaged = true;
  assert.throws(run, /Draft failed/);
  assert.deepEqual(writes.splice(0), ['create', 'upload']);
  remote.assets.shift();
  damaged = false;
  assert.deepEqual(run(), { assets:10, bytes:55, uploaded:2 });
  assert.deepEqual(writes.splice(0), ['upload', 'edit']);
  assert.equal(run().uploaded, 0);
  remote.assets[0].size++;
  assert.throws(run, /Published release differs/);
  remote.draft = true;
  remote.assets.push({ name:'user.zip' });
  assert.throws(run, /Unexpected or duplicate/);
  assert.deepEqual(writes, []);
});

test('RPM XCap build receipts bind the target and the exact staged bytes', () => {
  const bytes = Buffer.from('built module');
  const receipt = {arch: 'arm64', sha256: sha256(bytes)};
  checkRpmXcap(bytes, 'linux-arm64', receipt);
  for (const target of ['win32-x64', 'darwin-arm64', 'linux-x64'])
    assert.throws(() => checkRpmXcap(bytes, target, receipt), /RPM XCap/);
  assert.throws(() => checkRpmXcap(bytes.subarray(1), 'linux-arm64', receipt), /RPM XCap/);
  assert.throws(() => checkRpmXcap(bytes, 'linux-arm64'), /RPM XCap/);
});
