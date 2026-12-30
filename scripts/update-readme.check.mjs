import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, writeFile, stat, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { copyReadme, updateReadme } from './update-readme.mjs';
import { root } from './desktop-files.mjs';

const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const template = await readFile(path.join(root, 'docs/README.template.md'), 'utf8');
const englishTemplate = await readFile(path.join(root, 'docs/README.en.template.md'), 'utf8');
const execute = promisify(execFile);
const tool = (id, name, description = '本地转换') => ({ id, name, english: `Tool ${id}`, description });
const category = ids => [{ key: 'test', name: '测试分类', description: '测试用途', ids }];

async function fixture(run, projectLocal = false) {
  const parent = projectLocal ? path.join(root, 'artifacts') : tmpdir();
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(path.join(parent, 'devkit-readme-'));
  try {
    await mkdir(path.join(directory, 'src'));
    await mkdir(path.join(directory, 'scripts'));
    await writeFile(path.join(directory, 'scripts/readme-en.json'), JSON.stringify({
      categories: { test: 'Test category' }, tools: { one: 'First task', two: 'Second task', three: 'Third task' },
      modules: { nginx: 'Manage Nginx' },
    }));
    await cp(path.join(root, 'app-icon.svg'), path.join(directory, 'app-icon.svg'));
    await mkdir(path.join(directory, 'docs'));
    await cp(path.join(root, 'docs/assets'), path.join(directory, 'docs/assets'), { recursive: true });
    await writeFile(path.join(directory, 'package.json'), JSON.stringify(manifest));
    await writeFile(path.join(directory, 'docs/README.template.md'), template);
    await writeFile(path.join(directory, 'docs/README.en.template.md'), englishTemplate);
    await writeFile(path.join(directory, 'src/catalog.ts'), `export const categories = ${JSON.stringify(category(['one', 'two']))};`);
    // Exercise real imported/spread definitions rather than extracting text with regexes.
    await writeFile(path.join(directory, 'src/more.ts'), `export const more = ${JSON.stringify([tool('two', '旧工具')])};`);
    await writeFile(path.join(directory, 'src/tools.ts'), `import { more } from './more'; export const tools = [${JSON.stringify(tool('one', '首个工具'))}, ...more];`);
    await run(directory);
  } finally {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(parent));
    assert.ok(path.basename(directory).startsWith('devkit-readme-'));
    await rm(directory, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  }
}

test('README follows added/removed/renamed tools, categories, descriptions and version', async () => fixture(async directory => {
  await assert.rejects(updateReadme({ directory, check: true }), /docs:update/);
  assert.equal(await updateReadme({ directory }), true);
  const filename = path.join(directory, 'README.zh-CN.md');
  assert.match(await readFile(filename, 'utf8'), /2 个离线工具/);
  const homepage = path.join(directory, 'README.md');
  for (const source of [filename, homepage]) {
    const guide = await readFile(source, 'utf8');
    assert.ok(guide.includes(source === filename ? '下载全部插件' : 'Download all plugins'));
    assert.ok(guide.includes(source === filename ? '递归扫描' : 'subfolders at any depth'));
    assert.match(guide, /github\.com\/suyh1\/DevKit-Plugins/);
    assert.match(guide, /releases\/tag\/plugin-catalog-v3\)/);
    assert.ok(guide.includes('plugin-catalog-v3.json'));
    assert.doesNotMatch(guide, /\.devkit-plugin\]\(https:/);
    for (const command of ['plugin folder "./plugins"', 'plugin offline', 'plugin install <id> --offline', 'plugin folder --clear'])
      assert.ok(guide.includes('devkit ' + command), 'Missing offline instructions: ' + command);
  }
  for (const name of ['plugin-catalog-v3.json', 'catalog-v3.json', 'catalog-head.json'])
    await assert.rejects(readFile(path.join(directory, name)), {code:'ENOENT'});
  assert.match(await readFile(homepage, 'utf8'), /2 offline tools in 1 categories/);
  assert.match(await readFile(homepage, 'utf8'), /href="README.zh-CN.md"/);
  assert.match(await readFile(filename, 'utf8'), /href="README.md"/);
  const before = await stat(filename, { bigint: true });
  assert.equal(await updateReadme({ directory }), false);
  assert.equal(await updateReadme({ directory, check: true }), false);
  assert.equal((await stat(filename, { bigint: true })).mtimeNs, before.mtimeNs);

  await writeFile(path.join(directory, 'package.json'), JSON.stringify({ ...manifest, version: '9.8.7', devDependencies: { ...manifest.devDependencies, electron: '99.0.0' } }));
  await writeFile(path.join(directory, 'src/more.ts'), `export const more = ${JSON.stringify([tool('two', '重命名工具', '甲 | 乙\n<script> & {{host}}'), tool('three', '新增工具')])};`);
  await writeFile(path.join(directory, 'src/tools.ts'), "export { more as tools } from './more';");
  await writeFile(path.join(directory, 'src/catalog.ts'), `export const categories = ${JSON.stringify(category(['three', 'two']))};`);
  const old = await readFile(filename, 'utf8');
  await assert.rejects(updateReadme({ directory, check: true }), /docs:update/);
  assert.equal(await readFile(filename, 'utf8'), old);
  await updateReadme({ directory });
  const current = await readFile(filename, 'utf8');
  assert.match(current, /DevKit_9\.8\.7_x64-setup\.exe/);
  assert.match(current, /DevKit_9\.8\.7-1_arm64\.deb/);
  assert.match(current, /DevKit-9\.8\.7-1\.x86_64\.rpm/);
  assert.match(current, /DevKit-9\.8\.7-1\.aarch64\.rpm/);
  assert.match(current, /bundle:kylin:server:arm64/);
  assert.match(current, /DevKit_9\.8\.7_arm64\.dmg/);
  assert.match(current, /release-9\.8\.7/);
  assert.match(current, /Electron 99\.0\.0/);
  assert.match(current, /甲 &#124; 乙<br>&lt;script&gt; &amp; \{\{host\}\}/);
  assert.ok(current.indexOf('| 新增工具 |') < current.indexOf('| 重命名工具 |'));
  assert.doesNotMatch(current, /首个工具|旧工具/);
  const english = await readFile(homepage, 'utf8');
  assert.match(english, /DevKit_9\.8\.7_x64-setup\.exe/);
  assert.match(english, /Third task \| 新增工具/);
  assert.doesNotMatch(english, /First task/);
  for (const stale of [homepage, filename]) {
    await writeFile(stale, 'outdated');
    await assert.rejects(updateReadme({ directory, check: true }), /docs:update/);
    await updateReadme({ directory });
  }
}));

test('incomplete or ambiguous registries fail without replacing the previous README', async () => fixture(async directory => {
  await updateReadme({ directory });
  const filename = path.join(directory, 'README.md');
  const previous = await readFile(filename, 'utf8');
  for (const ids of [['one'], ['one', 'two', 'two'], ['one', 'missing']]) {
    await writeFile(path.join(directory, 'src/catalog.ts'), `export const categories = ${JSON.stringify(category(ids))};`);
    await assert.rejects(updateReadme({ directory }), /README/);
    assert.equal(await readFile(filename, 'utf8'), previous);
  }
}));

test('full-page module names, descriptions and categories follow the same registry as navigation', async () => fixture(async directory => {
  const source = modules => `export const categories = ${JSON.stringify(category(['one', 'two']))}; export const workspaceModules = ${JSON.stringify(modules)};`;
  await writeFile(path.join(directory, 'src/catalog.ts'), source([{ id: 'nginx', name: 'Nginx 配置', description: '主文件和附属文件', category: '工作台' }]));
  await updateReadme({ directory });
  assert.match(await readFile(path.join(directory, 'README.zh-CN.md'), 'utf8'), /\| Nginx 配置 \| 工作台 \| 主文件和附属文件 \|/);
  await writeFile(path.join(directory, 'src/catalog.ts'), source([{ id: 'nginx', name: '配置管理', description: '实例与进程', category: '本机服务' }]));
  await assert.rejects(updateReadme({ directory, check: true }), /docs:update/);
  await updateReadme({ directory });
  assert.match(await readFile(path.join(directory, 'README.zh-CN.md'), 'utf8'), /\| 配置管理 \| 本机服务 \| 实例与进程 \|/);
  await writeFile(path.join(directory, 'src/catalog.ts'), source([{ id: 'nginx', name: '配置管理' }]));
  await assert.rejects(updateReadme({ directory }), /工作台模块定义不完整/);
}));

test('unknown template tokens and missing packaging commands stop generation', async () => fixture(async directory => {
  await writeFile(path.join(directory, 'docs/README.template.md'), '{{MISSPELLED_TOKEN}}');
  await assert.rejects(updateReadme({ directory }), /MISSPELLED_TOKEN/);
  await writeFile(path.join(directory, 'docs/README.template.md'), template);
  await writeFile(path.join(directory, 'package.json'), JSON.stringify({ ...manifest, scripts: {} }));
  await assert.rejects(updateReadme({ directory }), /打包命令不存在/);
}));

test('checked-in README matches the actual application registry and current template', async () => {
  assert.equal(await updateReadme({ check: true }), false);
});

test('desktop and collected documentation preserve guides and licenses without shipping design sources', async () => fixture(async directory => {
  const destination = path.join(directory, 'runtime');
  await mkdir(destination);
  await writeFile(path.join(destination, 'LICENSE'), 'Electron license fixture');
  await copyReadme(destination, 'LICENSE-DevKit');
  assert.equal(await readFile(path.join(destination, 'LICENSE'), 'utf8'), 'Electron license fixture');
  assert.equal(await readFile(path.join(destination, 'LICENSE-DevKit'), 'utf8'), await readFile(path.join(root, 'LICENSE'), 'utf8'));
  for (const filename of ['README.md', 'README.zh-CN.md']) {
    const text = await readFile(path.join(destination, filename), 'utf8');
    assert.ok(text.includes('](LICENSE-DevKit)'));
    assert.ok(text.includes('src="app-icon.svg"'));
  }
  assert.deepEqual(await readFile(path.join(destination, 'app-icon.svg')), await readFile(path.join(root, 'app-icon.svg')));
  const collected = path.join(directory, 'release');
  await mkdir(collected);
  await copyReadme(collected);
  assert.deepEqual(await readFile(path.join(collected, 'LICENSE')), await readFile(path.join(root, 'LICENSE')));
  for (const folder of [destination, collected]) {
    for (const name of ['project-center.md', 'workspace-sharing.md', 'qrcode-generator-license.md', 'tool-workflows.md', 'assets/download-en.svg', 'assets/download-zh-CN.svg']) {
      assert.deepEqual(await readFile(path.join(folder, 'docs', name)), await readFile(path.join(root, 'docs', name)));
    }
    for (const name of ['design', 'README.template.md', 'README.en.template.md']) {
      await assert.rejects(stat(path.join(folder, 'docs', name)), { code: 'ENOENT' });
    }
  }
  const existing = path.join(collected, 'docs/design');
  await mkdir(existing);
  await writeFile(path.join(existing, 'notes.md'), 'local notes');
  await copyReadme(collected);
  assert.equal(await readFile(path.join(existing, 'notes.md'), 'utf8'), 'local notes');
}));

async function copyPackagingScripts(directory) {
  await mkdir(path.join(directory, 'server'), { recursive: true });
  for (const name of ['clean-artifacts.mjs', 'desktop-files.mjs', 'xcap.mjs', 'desktop-locales.mjs', 'release-integrity.mjs', 'release-targets.mjs', '../server/plugin-catalog.mjs', '../shared/plugin-catalog-v3.mjs', '../shared/plugin-contract-v2.mjs', '../shared/workspace-plugins.mjs', '../shared/sharing.mjs', 'update-readme.mjs', 'package-desktop.mjs', 'package-all.mjs', 'package-project-server.mjs', 'package-project-server.py', 'runtime-assets.json', 'server-runtime.json', 'server-runtime-files.json']) {
    await cp(path.join(root, 'scripts', name), path.join(directory, 'scripts', name));
  }
}

test('direct desktop and collect-only entrypoints refresh README and block on invalid features before packaging', async () => fixture(async directory => {
  await copyPackagingScripts(directory);
  for (const args of [
    ['scripts/package-desktop.mjs', '--platform=unsupported', '--format=dir'],
    ['scripts/package-all.mjs', '--collect-only'],
  ]) {
    const filename = path.join(directory, 'README.md');
    await writeFile(filename, 'stale');
    // Deliberately stop after the documentation hook: no runtime downloads or builds.
    await assert.rejects(execute(process.execPath, args, { cwd: directory, windowsHide: true }), error => {
      assert.match(error.stderr, args[0].includes('desktop') ? /Unsupported desktop target/ : /ENOENT: .*scandir .*dist/);
      return true;
    });
    assert.match(await readFile(filename, 'utf8'), /2 offline tools/);
    await writeFile(filename, 'keep previous README');
    await writeFile(path.join(directory, 'src/catalog.ts'), 'export const categories = [];');
    await assert.rejects(execute(process.execPath, args, { cwd: directory, windowsHide: true }), error => {
      assert.match(error.stderr, /README 工具注册表为空/);
      return true;
    });
    assert.equal(await readFile(filename, 'utf8'), 'keep previous README');
    await writeFile(path.join(directory, 'src/catalog.ts'), `export const categories = ${JSON.stringify(category(['one', 'two']))};`);
  }
}, true));

test('Node wrapper and direct Python server packager ship the freshly generated README and guides', async context => {
  const python = process.env.DEVKIT_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  try { await execute(python, ['--version'], { windowsHide: true }); }
  catch { context.skip('Python unavailable; set DEVKIT_PYTHON to exercise ZIP packaging'); return; }
  await fixture(async directory => {
    await copyPackagingScripts(directory);
    await cp(path.join(root, 'LICENSE'), path.join(directory, 'LICENSE'));
    const policy = JSON.parse(await readFile(path.join(directory, 'scripts/runtime-assets.json'), 'utf8'));
    policy.sources = ['shared/scrollbars.css', 'shared/focus.css', 'shared/text-controls.css', 'server/plugin-catalog.mjs', 'shared/plugin-catalog-v3.mjs'];
    await writeFile(path.join(directory, 'scripts/runtime-assets.json'), JSON.stringify(policy));
    for (const folder of ['dist/.vite', 'dist/assets', 'server', 'shared']) await mkdir(path.join(directory, folder), { recursive: true });
    for (const sheet of ['scrollbars.css', 'focus.css', 'text-controls.css']) {
      await cp(path.join(root, 'shared', sheet), path.join(directory, 'shared', sheet));
    }
    for (const name of JSON.parse(await readFile(path.join(root, 'scripts/server-runtime.json'), 'utf8'))) {
      await cp(path.join(root, 'node_modules', name), path.join(directory, 'node_modules', name), { recursive: true });
    }
    await writeFile(path.join(directory, 'dist/portal.html'), '<!doctype html><title>Fixture</title>');
    await writeFile(path.join(directory, 'dist/transfer.html'), '<!doctype html><title>Transfer</title>');
    await writeFile(path.join(directory, 'dist/assets/transfer-abcdefgh.js'), '');
    await writeFile(path.join(directory, 'dist/.vite/runtime-chunks.json'), JSON.stringify(['assets/transfer-abcdefgh.js']));
    await writeFile(path.join(directory, 'dist/.vite/manifest.json'), JSON.stringify({
      'portal.html': { file: 'portal.html' },
      'transfer.html': { file: 'assets/transfer-abcdefgh.js' },
    }));
    const guide = '# Fixture guide\n[Sharing](workspace-sharing.md#setup)';
    await writeFile(path.join(directory, 'docs/project-center.md'), guide);
    await writeFile(path.join(directory, 'docs/workspace-sharing.md'), '# Setup');
    await writeFile(path.join(directory, 'docs/fixture-license.txt'), 'Fixture license');
    await mkdir(path.join(directory, 'docs/design/screenshots'), { recursive: true });
    await writeFile(path.join(directory, 'docs/design/screenshots/README.md'), 'Internal notes');
    await writeFile(path.join(directory, 'docs/design/screenshots/example.png'), 'Internal screenshot');
    for (const [command, args] of [
      [process.execPath, ['scripts/package-project-server.mjs']],
      [python, ['scripts/package-project-server.py']],
    ]) {
      const old = path.join(directory, 'artifacts/release-0.1.0');
      const previous = path.join(directory, 'artifacts/release-0.2.0');
      await mkdir(old, { recursive: true });
      await mkdir(previous, { recursive: true });
      await writeFile(path.join(old, 'DevKit_ProjectCenter_0.1.0_node24.zip'), 'old fixture package');
      await writeFile(path.join(previous, 'DevKit_ProjectCenter_0.2.0_node24.zip'), 'previous fixture package');
      await writeFile(path.join(directory, 'README.md'), 'outdated');
      await execute(command, args, { cwd: directory, windowsHide: true, env: { ...process.env, DEVKIT_PYTHON: python, DEVKIT_NODE: process.execPath } });
      await assert.rejects(readFile(path.join(old, 'DevKit_ProjectCenter_0.1.0_node24.zip')), { code: 'ENOENT' });
      assert.equal(await readFile(path.join(previous, 'DevKit_ProjectCenter_0.2.0_node24.zip'), 'utf8'), 'previous fixture package');
      const release = path.join(directory, `artifacts/release-${manifest.version}`);
      const expected = await readFile(path.join(directory, 'README.md'), 'utf8');
      assert.match(expected, /2 offline tools/);
      assert.equal(await readFile(path.join(release, 'README.zh-CN.md'), 'utf8'), await readFile(path.join(directory, 'README.zh-CN.md'), 'utf8'));
      assert.equal(await readFile(path.join(release, 'README.md'), 'utf8'), expected);
      assert.equal(await readFile(path.join(release, 'LICENSE'), 'utf8'), await readFile(path.join(root, 'LICENSE'), 'utf8'));
      assert.equal(await readFile(path.join(release, 'docs/project-center.md'), 'utf8'), guide);
      assert.equal(await readFile(path.join(release, 'docs/fixture-license.txt'), 'utf8'), 'Fixture license');
      await assert.rejects(stat(path.join(release, 'docs/design')), { code: 'ENOENT' });
      const { stdout } = await execute(python, ['-c',
        `import sys,zipfile,json
from pathlib import Path
root=Path(sys.argv[1])
with zipfile.ZipFile(sys.argv[2]) as z:
 assert z.read("README.md")== (root/"README.md").read_bytes()
 assert z.read("README.zh-CN.md")== (root/"README.zh-CN.md").read_bytes()
 assert all(z.read(p)==(root/p).read_bytes() for p in ("docs/assets/download-en.svg","docs/assets/download-zh-CN.svg"))
 assert z.read("app-icon.svg")== (root/"app-icon.svg").read_bytes()
 assert "docs/README.en.template.md" not in z.namelist()
 assert z.read("LICENSE")== (root/"LICENSE").read_bytes()
 metadata = json.loads(z.read("package.json"))
 assert metadata["author"] == {"name": "suyh1", "email": "suyhem@163.com"}
 assert metadata["license"] == json.loads((root/"package.json").read_text(encoding="utf-8"))["license"]
 assert z.read("docs/project-center.md")== (root/"docs/project-center.md").read_bytes()
 assert z.read("docs/fixture-license.txt")== (root/"docs/fixture-license.txt").read_bytes()
 assert z.read("docs/workspace-sharing.md")== (root/"docs/workspace-sharing.md").read_bytes()
 assert b"](docs/workspace-sharing.md#setup)" in z.read("GUIDE.zh-CN.md")
 assert not any(name.startswith("docs/design/") for name in z.namelist())
 assert "docs/README.template.md" not in z.namelist()
 assert z.read("shared/scrollbars.css") == (root/"shared/scrollbars.css").read_bytes()
 assert z.read("shared/focus.css") == (root/"shared/focus.css").read_bytes()
 assert z.read("shared/text-controls.css") == (root/"shared/text-controls.css").read_bytes()
 assert z.read("shared/plugin-catalog-v3.mjs") == (root/"shared/plugin-catalog-v3.mjs").read_bytes()
 assert not any(Path(name).name in ('plugin-catalog-v3.json','catalog-v3.json','catalog-head.json') for name in z.namelist())
 assert "dist/transfer.html" in z.namelist()
 assert "dist/index.html" not in z.namelist()
 assert "node_modules/socks/build/index.js" in z.namelist()
 assert "node_modules/smart-buffer/build/smartbuffer.js" in z.namelist()
 assert "node_modules/ssh2/lib/index.js" in z.namelist()
 assert "node_modules/@zip.js/zip.js/index.js" in z.namelist()
 assert "node_modules/@zip.js/zip.js/dist/zip.js" not in z.namelist()
 assert not any(name.endswith(".node") for name in z.namelist())
 assert z.testzip() is None
print("ZIP verified")`,
        directory, path.join(release, `DevKit_ProjectCenter_${manifest.version}_node24.zip`),
      ], { windowsHide: true });
      assert.match(stdout, /ZIP verified/);
      const identity = JSON.parse(await readFile(path.join(release, 'project-server.json'), 'utf8'));
      assert.equal(identity.pluginCatalogSha256, undefined);
    }
    // A runtime allowlist mistake must not leak a catalog or replace the last good ZIP.
    const archive = path.join(directory, 'artifacts', 'release-' + manifest.version, `DevKit_ProjectCenter_${manifest.version}_node24.zip`);
    const good = await readFile(archive);
    policy.sources.push('shared/plugin-catalog-v3.json');
    await writeFile(path.join(directory, 'shared/plugin-catalog-v3.json'), 'private offline library');
    await writeFile(path.join(directory, 'scripts/runtime-assets.json'), JSON.stringify(policy));
    await assert.rejects(execute(python, ['scripts/package-project-server.py'], {
      cwd: directory, windowsHide: true, env: { ...process.env, DEVKIT_NODE: process.execPath },
    }), /Plugin data found in standalone service: shared\/plugin-catalog-v3\.json/);
    assert.deepEqual(await readFile(archive), good);
  }, true);
});
