import integrationCatalog from '../scripts/integration-catalog.cjs';
import { fixtureSharing, fixture as serviceFixture, serviceTest, guestFixtures } from '../scripts/service-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, rmdir, realpath, stat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { createProjectHost } from './project-host.mjs';
import { createProjectStore } from './project-store.mjs';
import { createLanWorkspaces } from './lan-workspaces.mjs';
import { emptySharingServices } from '../shared/sharing.mjs';
import { buffer } from 'node:stream/consumers';
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js';
import { unpackTar } from 'modern-tar';
const { createProjectArchive } = await serviceFixture('project-archive');
import { configureOfficialPlugins } from './official-plugins.mjs';

const integration = process.env.DEVKIT_TEST_PLUGINS === '1' ? serviceTest : test.skip;
let plugins;
test.before(async () => {
  if (process.env.DEVKIT_TEST_PLUGINS !== '1') return;
  const { testPackage } = await import('../scripts/test-plugins.mjs');
  plugins = configureOfficialPlugins(await mkdtemp(path.join(os.tmpdir(), 'devkit-archive-plugins-')),{catalogFile:integrationCatalog});
  await plugins.importFile(await testPackage('project-archive'));
});
test.after(async () => {
  if (plugins) await rm(plugins.directory, { recursive: true, force: true });
});

serviceTest('an unavailable archive provider cannot create a root or read products', async () => {
  const archive = createProjectArchive('', undefined, { has: () => false, onChange: () => () => {} });
  assert.equal(archive.available, false);
  await assert.rejects(archive.request('add-root', { path: os.tmpdir() }), { status: 404 });
  await assert.rejects(archive.download({ id: 'missing' }), { status: 404 });
  await archive.close();
});

const projects = ['comm', 'logistics', 'politics', 'template', 'testing', 'water'];
async function fixture(t) {
  const tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'devkit-archive-')));
  const cfg = path.join(tmp, 'configs'),
    code = path.join(tmp, 'code'),
    output = path.join(tmp, 'result');
  await mkdir(cfg);
  await mkdir(output);
  for (const p of projects) {
    for (const sub of ['node_modules', 'example/node_modules', '.git', 'src', 'empty'])
      await mkdir(path.join(code, p, sub), { recursive: true });
    for (const file of [
      'node_modules/a',
      'example/node_modules/b',
      '.git/config',
      '.env.production',
      '.env.example',
      'src/中文 文件.js',
      'package.json',
    ])
      await writeFile(path.join(code, p, file), p);
  }
  const manager = await createProjectArchive(cfg);
  t.after(async () => {
    await manager.close();
    await rm(tmp, { recursive: true, force: true });
  });
  const root = await manager.request('add-root', { path: code });
  const rule = {
    rootId: root.id,
    projects,
    mode: 'children',
    hidden: true,
    format: 'zip',
    excludes: [{ name: 'node_modules', scope: 'first' }],
  };
  return { manager, rule, code, output, cfg };
}
async function finish(manager, rule, ctx, expectedStatus = '完成') {
  const { id } = await manager.request('start', { requestId: randomUUID(), ...rule }, ctx);
  for (let i = 0; i < 1000; i++) {
    const job = await manager.request('status', { id }, ctx);
    if (job.finished) {
      assert.equal(job.status, expectedStatus, job.error);
      return job;
    }
    await delay(10);
  }
  assert.fail('任务未结束');
}
async function product(manager, job, p, ctx) {
  return buffer((await manager.download({ id: job.id, name: p.name }, ctx)).stream);
}

integration('六项目两种排除深度、合包或分包、持久规则及成品', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2025-12-31T18:04:05Z'));
  const { manager, rule, output, cfg } = await fixture(t);
  await manager.request('save-preset', { ...rule, name: '前端六项目', password: 'never-save-me' });
  const naming = { ruleName: '前端六项目', timeZone: 'Asia/Shanghai', outputPath: output };
  const name = 'code-bak-前端六项目-20260101020405';
  const job = await finish(manager, { ...rule, ...naming });
  assert.deepEqual(job.products.map(product => product.name), [name + '.zip']);
  assert.equal(job.saved, path.join(output, name + '.zip'));
  assert.deepEqual(await readdir(output), [name + '.zip']);
  const reader = new ZipReader(new Uint8ArrayReader(await product(manager, job, job.products[0])));
  const entries = await reader.getEntries();
  for (const p of projects) {
    const names = entries.map((e) => e.filename);
    assert.ok(names.includes(p + '/example/node_modules/b'));
    assert.ok(!names.includes(p + '/node_modules/a'));
    assert.ok(!names.includes(p + '/.env.production'));
    assert.ok(names.includes(p + '/.env.example'));
    assert.ok(names.includes(p + '/empty/'));
    assert.equal(
      Buffer.from(
        await entries.find((e) => e.filename === p + '/src/中文 文件.js').getData(new Uint8ArrayWriter()),
      ).toString(),
      p,
    );
  }
  await reader.close();
  const native = path.join(output, 'unpacked');
  await mkdir(native);
  const zipPath = job.saved;
  if (process.platform === 'win32') {
    const script = [
      '$shell=New-Object -ComObject Shell.Application',
      '$src=$shell.NameSpace($env:ARCHIVE_TEST_ZIP)',
      '$dst=$shell.NameSpace($env:ARCHIVE_TEST_DIR)',
      "if (!$src -or !$dst) {throw 'Explorer ZIP namespace unavailable'}",
      '$dst.CopyHere($src.Items(),1556)',
      "for($i=0;$i -lt 100 -and !(Test-Path (Join-Path $env:ARCHIVE_TEST_DIR 'water/package.json'));$i++){Start-Sleep -Milliseconds 100}",
    ].join(';');
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      timeout: 20000,
      env: { ...process.env, ARCHIVE_TEST_ZIP: zipPath, ARCHIVE_TEST_DIR: native },
    });
  } else if (process.platform === 'darwin') execFileSync('ditto', ['-x', '-k', zipPath, native]);
  else execFileSync('unzip', ['-q', zipPath, '-d', native]);
  assert.equal(await readFile(path.join(native, 'comm', 'src', '中文 文件.js'), 'utf8'), 'comm');
  assert.equal(await readFile(path.join(native, 'water', 'package.json'), 'utf8'), 'water');
  const recursive = {
    ...rule,
    ...naming,
    excludes: [{ name: 'node_modules', scope: 'any' }],
    format: 'tar.gz',
    separate: true,
  };
  const six = await finish(manager, recursive);
  assert.equal(six.saved, path.join(output, name));
  assert.deepEqual(six.products.map(product => product.name), projects.map(project => project + '.tar.gz'));
  assert.deepEqual((await readdir(six.saved)).sort(), six.products.map(product => product.name).sort());
  for (const p of six.products) {
    const tar = await unpackTar(gunzipSync(await product(manager, six, p)));
    const names = tar.map((e) => e.header.name);
    assert.ok(names.every((n) => !n.includes('node_modules')));
    assert.equal(new Set(names.map((n) => n.split('/')[0])).size, 1);
    assert.ok(names.some((n) => n.endsWith('/package.json')));
  }
  await manager.close();
  const again = await createProjectArchive(cfg);
  try {
    const state = await again.request('get');
    assert.equal(state.presets[0].name, '前端六项目');
    assert.equal(state.presets[0].rule.excludes[0].scope, 'first');
    assert.equal(state.jobs.length, 2);
    assert.ok(
      !(await readFile(path.join(cfg, 'sharing', 'project-archive.json'), 'utf8')).includes('never-save-me'),
    );
    assert.equal((await finish(again, state.presets[0].rule)).products.length, 1);
  } finally {
    await again.close();
  }
});

integration('同一授权下每条规则独立保存，重启后的保存重试使用该次执行的位置', async (t) => {
  const { manager, rule, output, cfg } = await fixture(t);
  const other = path.join(path.dirname(output), 'other');
  await mkdir(other);
  const a = await manager.request('create-preset', { ...rule, name: '甲', outputPath: output });
  const b = await manager.request('create-preset', { ...rule, name: '乙', outputPath: other });
  const jobB = await finish(manager, b.rule);
  assert.equal(path.dirname(jobB.saved), other);
  assert.ok((await stat(jobB.saved)).isFile());
  assert.match(path.basename(jobB.saved), /^code-bak-乙-\d{14}\.zip$/);
  await rmdir(output);
  const failed = await finish(manager, a.rule, undefined, '保存失败');
  await manager.request('save-preset', { ...rule, id: a.id, name: '甲', outputPath: other });
  await manager.close();
  await mkdir(output);
  const reopened = await createProjectArchive(cfg);
  try {
    const retried = await reopened.request('retry-output', { id: failed.id });
    assert.equal(retried.status, '完成', retried.error);
    assert.equal(path.dirname(retried.saved), output);
    assert.ok((await stat(retried.saved)).isFile());
    assert.equal(path.basename(retried.saved), failed.products[0].name);
  } finally {
    await reopened.close();
  }
});

integration('同秒执行保留旧成品，保存到来源目录时跳过打包成品', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2025-12-31T18:04:05Z'));
  const { manager, rule, code } = await fixture(t);
  const input = { ...rule, ruleName: '日报/前端', timeZone: 'Asia/Shanghai', outputPath: code };
  const stem = 'code-bak-日报_前端-20260101020405';
  const first = await finish(manager, { ...input, mode: 'current' });
  const oldZip = await readFile(first.saved);
  assert.equal(first.saved, path.join(code, stem + '.zip'));
  await writeFile(path.join(code, 'comm', 'new-source'), 'fresh');
  const second = await finish(manager, { ...input, mode: 'current' });
  assert.equal(second.saved, path.join(code, stem + '-2.zip'));
  assert.deepEqual(await readFile(first.saved), oldZip);
  assert.notDeepEqual(await readFile(second.saved), oldZip);
  const one = await finish(manager, { ...input, projects: ['comm'], separate: true });
  const two = await finish(manager, { ...input, projects: ['comm'], separate: true });
  assert.equal(one.saved, path.join(code, stem));
  assert.equal(two.saved, path.join(code, stem + '-2'));
  assert.deepEqual(await readdir(two.saved), ['comm.zip']);
  const preview = await manager.request('preview', { ...input, mode: 'current' });
  assert.ok(preview.names.every(name => !name.includes(stem)));
  assert.equal(preview.skipped.filter(entry => entry.reason === '打包成品').length, 4);
});

integration('升级时把旧保存目录迁移到已启用另存的规则，清除来源固定排除项', async (t) => {
  const { manager, rule, output, cfg } = await fixture(t);
  await manager.request('create-preset', { ...rule, name: '另存' });
  await manager.request('create-preset', { ...rule, name: '仅下载' });
  await manager.close();
  const file = path.join(cfg, 'sharing', 'project-archive.json');
  const legacy = JSON.parse(await readFile(file, 'utf8'));
  Object.assign(legacy.roots[0], { output, outputCanonical: output, excludes: ['example'] });
  legacy.presets[0].rule.saveOutput = true;
  await writeFile(file, JSON.stringify(legacy));
  const reopened = await createProjectArchive(cfg);
  try {
    const { presets: [saved, downloadable] } = await reopened.request('get');
    assert.equal(saved.rule.outputPath, output);
    assert.equal(downloadable.rule.saveOutput, false);
    const persisted = JSON.parse(await readFile(file, 'utf8'));
    for (const field of ['output', 'outputCanonical', 'excludes']) assert.ok(!(field in persisted.roots[0]));
    assert.ok((await reopened.request('browse', { ...saved.rule, folder: ['comm'] })).includes('example'));
    const { names } = await reopened.request('preview', saved.rule);
    assert.ok(names.includes('comm/example/node_modules/b'));
    assert.ok(!names.includes('comm/node_modules/a'));
  } finally {
    await reopened.close();
  }
});

integration('AES ZIP 分卷可解密，内容一致，错误口令失败', async (t) => {
  const { manager, rule, code, output } = await fixture(t);
  const payload = randomBytes(2 * 1024 ** 2 + 512);
  await writeFile(path.join(code, 'comm', 'large.bin'), payload);
  const job = await finish(manager, {
    ...rule,
    mode: 'current',
    folder: ['comm'],
    encrypt: true,
    password: 'sample-pass',
    splitMiB: 1,
    outputPath: output,
  });
  assert.equal(job.products.length, 3);
  assert.match(job.products[0].name, /\.z01$/);
  assert.match(job.products.at(-1).name, /\.zip$/);
  assert.deepEqual((await readdir(output)).sort(), job.products.map(item => item.name).sort());
  assert.equal(job.saved, path.join(output, job.products.at(-1).name));
  const readers = await Promise.all(
    job.products.map(async (p) => new Uint8ArrayReader(await product(manager, job, p))),
  );
  const archive = new ZipReader(readers);
  const file = (await archive.getEntries()).find((e) => e.filename === 'comm/large.bin');
  assert.equal(file.encrypted, true);
  await assert.rejects(() => file.getData(new Uint8ArrayWriter(), { password: 'incorrect' }));
  assert.deepEqual(Buffer.from(await file.getData(new Uint8ArrayWriter(), { password: 'sample-pass' })), payload);
  await archive.close();
});

integration('新建规则与来源一起保存，重名保留原配置，删除规则与撤销来源各自生效', async (t) => {
  const { manager, rule, code, output } = await fixture(t);
  const source = { path: code, output, excludes: ['example'] };
  const input = { ...rule, mode: 'current', projects: [], name: '交付源码', outputPath: output, source };
  const results = await Promise.allSettled([
    manager.request('create-preset', input),
    manager.request('create-preset', input),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.match(results.find((r) => r.status === 'rejected').reason.message, /同名/);
  const state = await manager.request('get');
  assert.equal(state.roots.length, 2);
  assert.equal(state.presets.length, 1);
  const preset = state.presets[0];
  const root = state.roots.find((r) => r.id === preset.rule.rootId);
  assert.ok(!('output' in root) && !('fixedExcludes' in root));
  assert.equal(preset.rule.outputPath, output);
  assert.equal(preset.rule.saveOutput, true);
  const preview = await manager.request('preview', preset.rule);
  assert.ok(preview.names.includes('code/comm/example/node_modules/b'));
  const guest = { create: true, owner: 'visitor:test', named: true };
  await assert.rejects(manager.request('create-preset', input, guest), /权限/);
  await assert.rejects(manager.request('browse-host-directory', { hostId: 'ssh' }, guest), /权限/);
  assert.ok(
    (await manager.request('get', {}, guest)).roots.every((r) => !r.path && !r.outputPath && !r.fixedExcludes),
  );
  const shared = (await manager.request('get', {}, guest)).presets[0].rule;
  assert.equal(shared.outputPath, '');
  await assert.rejects(manager.request('start', { ...shared, outputPath: code, requestId: randomUUID() }, guest), /权限/);
  const copy = await manager.request('create-preset', { ...shared, name: '我的规则' }, guest);
  await manager.request('delete-preset', { id: preset.id });
  assert.equal((await manager.request('get')).roots.length, 2);
  assert.equal((await manager.request('get', {}, guest)).presets[0].id, copy.id);
  await manager.request('remove-root', { id: root.id });
  assert.equal((await manager.request('get', {}, guest)).presets.length, 0);
});

integration('规则按 ID 改名和切换授权，保留所选格式及点目录开关', async (t) => {
  const { manager, rule, code } = await fixture(t);
  const { hidden, ...input } = rule;
  const saved = await manager.request('create-preset', { ...input, format: 'tar.gz', name: '旧名称' });
  assert.equal(saved.rule.format, 'tar.gz');
  assert.equal(saved.rule.hidden, false);
  assert.ok((await manager.request('preview', saved.rule)).names.includes('comm/.git/config'));
  const other = await manager.request('add-root', { path: path.join(code, 'comm') });
  const edited = { ...saved.rule, mode: 'current', projects: [], rootId: other.id, hidden: true, id: saved.id, name: '新名称' };
  await manager.request('save-preset', edited);
  const [actual] = (await manager.request('get')).presets;
  assert.equal(actual.id, saved.id);
  assert.equal(actual.name, edited.name);
  assert.equal(actual.rule.rootId, other.id);
  assert.equal(actual.rule.hidden, true);
  await manager.request('create-preset', { ...input, name: '另一条规则' });
  await assert.rejects(manager.request('save-preset', { ...edited, name: '另一条规则' }), /同名/);
  await assert.rejects(manager.request('save-preset', edited, { create: true, owner: 'visitor:a', named: true }), /权限/);
  await manager.request('remove-root', { id: input.rootId });
  assert.deepEqual((await manager.request('get')).presets.map(p => p.id), [saved.id]);
});

integration('访客权限、路径边界、重复提交和主机路径', async (t) => {
  const { manager, rule } = await fixture(t);
  const ctx = { owner: 'visitor:A', named: true, create: true, download: true };
  await assert.rejects(manager.request('add-root', { path: '/' }, ctx), /权限/);
  await assert.rejects(manager.request('preview', { ...rule, folder: ['..'] }, ctx));
  await assert.rejects(manager.request('start', rule, { ...ctx, create: false }), /权限/);
  const requestId = randomUUID(),
    j = await finish(manager, { ...rule, requestId }, ctx);
  assert.equal((await manager.request('start', { ...rule, requestId }, ctx)).id, j.id);
  await assert.rejects(
    manager.download({ id: j.id, name: j.products[0].name }, { ...ctx, owner: 'visitor:B' }),
    /权限/,
  );
  await assert.rejects(
    manager.download({ id: j.id, name: j.products[0].name }, { ...ctx, download: false }),
    /权限/,
  );
  await manager.request('remove-root', { id: rule.rootId });
  await assert.rejects(manager.download({ id: j.id, name: j.products[0].name }, ctx), /权限/);
});

integration('DevKit 间使用目标机本地目录和会话，原地生成后经中心下载', async (t) => {
  const { manager: target, cfg, rule } = await fixture(t);
  const parent = path.dirname(cfg),
    a = path.join(parent, 'controller');
  await mkdir(a);
  const store = await createProjectStore(path.join(parent, 'settings'));
  await mkdir(path.join(parent, '.vite'));
  await writeFile(path.join(parent, 'portal.html'), 'fixture');
  await writeFile(
    path.join(parent, '.vite', 'manifest.json'),
    JSON.stringify({ 'portal.html': { file: 'portal.html' } }),
  );
  const server = await createProjectHost(store, parent, { pluginServices: guestFixtures({ 'project-archive': ['project-archive', target] }) });
  const socket = createServer();
  await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const services = emptySharingServices(fixtureSharing);
  services['project-archive'] = { enabled: true, create: true, download: true };
  const password = 'peer-fixture-pass';
  await server.start({ host: '127.0.0.1', port, services, password });
  const lan = await createLanWorkspaces(a),
    center = await createProjectArchive(a, lan);
  try {
    const [host] = await lan.hostRequest('save', {
      name: 'target',
      mode: 'share',
      address: 'http://127.0.0.1:' + port,
      password,
    });
    const r = await center.request('add-root', { hostId: host.id, path: rule.rootId, label: '前端项目' });
    await assert.rejects(
      center.request(
        'preview',
        { ...rule, rootId: r.id },
        { owner: 'visitor:test', create: true, localOnly: true },
      ),
    );
    const preview = await center.request('preview', { ...rule, rootId: r.id });
    assert.equal(preview.files, 24);
    const job = await finish(center, { ...rule, rootId: r.id, outputPath: parent });
    assert.equal((await stat(job.saved)).size, job.products[0].size);
    assert.match(path.basename(job.saved), /^code-bak-前端项目-\d{14}\.zip$/);
    const zip = new ZipReader(new Uint8ArrayReader(await product(center, job, job.products[0])));
    assert.ok((await zip.getEntries()).some((e) => e.filename === 'water/package.json'));
    await zip.close();
    assert.equal((await target.request('get')).jobs.length, 1);
  } finally {
    await center.close();
    lan.close();
    await server.stop();
    await store.close();
  }
});
