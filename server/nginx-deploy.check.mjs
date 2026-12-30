import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { brotliCompressSync, brotliDecompressSync, gzipSync, gunzipSync } from 'node:zlib';
import { chmod, stat, mkdtemp, mkdir, readFile, realpath, rename, rm, writeFile, symlink } from 'node:fs/promises';
import { createNginxManager } from './nginx-manager.mjs';
import { createProjectHost } from './project-host.mjs';
import { createProjectStore } from './project-store.mjs';
import { createLanWorkspaces } from './lan-workspaces.mjs';
import { createSharedWorkspaces } from './shared-workspaces.mjs';
import { emptySharingServices } from '../shared/sharing.mjs';
import { managedRequest, fullAccess } from './managed-workspace.mjs';

const digest = (value) => createHash('sha256').update(value).digest('hex');
const all = { edit: true, control: true, deploy: true };
async function fixture(t, hooks = {}) {
  const work = await mkdtemp(
    path.join(
      await realpath(process.env.RUNNER_TEMP || (process.platform === 'win32' ? process.cwd() : tmpdir())),
      'devkit-deploy-',
    ),
  );
  const prefix = path.join(work, 'nginx'),
    directory = path.join(prefix, 'html'),
    main = path.join(prefix, 'nginx.conf');
  const web = path.join(prefix, 'sites', 'web.conf');
  await mkdir(path.dirname(web), { recursive: true });
  await mkdir(directory);
  await writeFile(main, 'http { include sites/*.conf; }');
  await writeFile(
    web,
    'server { listen 8080; server_name test.example; root html; location / { } location /assets/ { alias assets/; } location ~ /foo { root $host; } }',
  );
  const config = path.join(work, 'configs');
  const manager = await createNginxManager(config, hooks);
  t.after(async () => {
    await manager.close();
    await rm(work, { recursive: true, force: true });
  });
  const instance = { name: 'test', platform: 'any', main, prefix, files: [], executable: '' };
  const {
    instances: [{ id }],
  } = await manager.request('upsert', { revision: 0, instance });
  const { revision } = await managedRequest(manager, 'nginx', 'dist-targets', { id });
  function call(action, data = {}, access = fullAccess, session = 'one') {
    return managedRequest(manager, 'nginx', 'dist-' + action, { id, revision, directory, ...data }, access, session);
  }
  const home = path.join(directory, 'index.html'),
    other = path.join(directory, 'manifest.json');
  await writeFile(home, 'original');
  await writeFile(other, '{}');
  return { call, directory, home, other, main, web, work, manager, id, revision };
}
const files = ['index.html', 'manifest.json', 'assets/new-321.js'].map((name, i) => ({
  name,
  size: 4,
  hash: digest('new' + i),
}));
async function upload(call) {
  const { token, plan, changed, takeover } = await call('plan', { files });
  await call('chunk', {
    token,
    chunks: changed.map((i) => ({ name: files[i].name, offset: 0, data: Buffer.from('new' + i).toString('base64') })),
  });
  return { token, plan, confirm: true, takeover };
}

// Keep the input order independent of the server's sort, filtering, and pagination.
function bundle(contents) {
  const parts = Object.entries(contents).map(([name, value]) => ({ name, bytes: Buffer.from(value) }));
  const files = parts.map(({ name, bytes }) => ({ name, size: bytes.length, hash: digest(bytes) }));
  const chunk = (slot) => {
    const { name, bytes } = parts[slot];
    return { name, offset: 0, data: bytes.toString('base64') };
  };
  return {
    files, chunk,
    preview: (call, extra = {}) => call('plan', { selectionVersion: 1, files, ...extra }),
    async preserving(call, extra = {}) {
      const first = await this.preview(call, extra);
      return select(call, first, { preserve: true }, { ...extra, filter: first.configs ? 'config' : '' });
    },
    send: (call, plan) => call('chunk', { token: plan.token, chunks: plan.changed.map(chunk) }),
  };
}
const key = ({ token, plan }) => ({ token, plan });
const confirm = (plan, rules = 'unchanged') => ({ ...key(plan), confirm: true, takeover: plan.takeover, rules });
const select = (call, plan, change, view = {}) => call('select', { ...key(plan), change, ...view });
const row = (plan, name) => {
  const found = plan.files.find((item) => item.name === name);
  assert.ok(found, 'missing preview row: ' + name);
  return found;
};
async function populate(directory, contents) {
  for (const [name, value] of Object.entries(contents)) {
    const file = path.join(directory, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, value);
  }
}
async function assertContents(directory, contents) {
  for (const [name, value] of Object.entries(contents))
    assert.deepEqual(await readFile(path.join(directory, name)), Buffer.from(value), name);
}

test('static include paths, aliases, inherited roots, warnings and stale grants', async (t) => {
  const { call, web, directory } = await fixture(t);
  const scan = await call('targets');
  assert.equal(scan.targets[0].directory, directory);
  assert.equal(scan.targets[0].address, 'http://test.example:8080/');
  assert.equal(scan.targets[1].directory, path.resolve(directory, '..', 'assets'));
  assert.match(scan.warnings.join(''), /正则/);
  for (const access of [
    { ...all, edit: false },
    { ...all, control: false },
    { ...all, deploy: 1 },
  ])
    await assert.rejects(call('targets', {}, access), { status: 403 });
  await assert.rejects(call('targets', { scope: 'local', scopeAccess: { edit: true, control: true } }, all), {
    status: 403,
  });
  await assert.rejects(call('grant', { scope: 'local', scopeAccess: fullAccess }, all), { status: 403 });
  await assert.rejects(call('plan', { files }, all), { status: 403 });
  await call('grant');
  const { token } = await call('plan', { files }, all);
  await assert.rejects(call('list', { token }, all, 'stolen'), /会话/);
  await call('cancel', { token }, all);
  await writeFile(web, 'server { root other; }');
  assert.equal((await call('targets', {}, all)).targets.length, 0);
  await assert.rejects(call('plan', { files }, all), /变化/);
});

test('deploy, leave unlisted uploads intact, reject duplicate commit and restore previous version', async (t) => {
  const { call, directory, home, other } = await fixture(t);
  const keep = path.join(directory, 'uploads', 'avatar.png');
  await mkdir(path.dirname(keep));
  await writeFile(keep, 'photo');
  const request = await upload(call);
  await assert.rejects(call('plan', { files }), /未完成/);
  await assert.rejects(call('commit', { ...request, takeover: [] }), /逐项确认/);
  const result = await call('commit', { ...request, remember: true });
  assert.equal((await call('targets')).directory, directory);
  assert.equal(await readFile(home, 'utf8'), 'new0');
  await assert.rejects(call('commit', request), /过期/);
  assert.equal((await call('status', request)).id, result.id);
  const { token, plan } = await call('rollback', { backup: result.id });
  await call('commit', { token, plan, confirm: true });
  assert.equal(await readFile(home, 'utf8'), 'original');
  assert.equal(await readFile(other, 'utf8'), '{}');
  assert.equal(await readFile(keep, 'utf8'), 'photo');
  await call('protect', { backup: result.id, protect: true });
  await assert.rejects(call('delete', { backup: result.id }), /保护/);
});

test('entry switch failure restores overwritten files without deleting unrelated files', async (t) => {
  const { call, home, other } = await fixture(t, {
    beforeDeployPublish(name) {
      if (name === 'index.html') throw Error('模拟写入失败');
    },
  });
  await assert.rejects(call('commit', await upload(call)), /已恢复/);
  assert.equal(await readFile(home, 'utf8'), 'original');
  assert.equal(await readFile(other, 'utf8'), '{}');
  const [failed] = await call('history');
  assert.equal(failed.failed, true);
  assert.equal(failed.size, 10);
});

test('rejects protected directories, links, invalid manifests, incomplete uploads, external changes', async (t) => {
  const { call, home, directory, main } = await fixture(t);
  for (const p of [path.parse(directory).root, path.dirname(directory), path.dirname(main)])
    await assert.rejects(call('plan', { directory: p, files }));
  await assert.rejects(call('plan', { directory: directory + path.sep + '..' + path.sep + 'html', files }), /绝对/);
  for (const name of [
    '../index.html',
    'data/../../outside.sml',
    '%2e%2e/outside.sml',
    'data/./file',
    'data//file',
    'C:/outside.sml',
    '.devkit-deploy-lock',
    '.devkit-deploy-lock/owner',
    '.DEVKIT-DEPLOY-LOCK/owner',
    'AUX.html',
    '/test.js',
    'test\\b.js',
    'INDEX.HTML',
  ])
    await assert.rejects(call('plan', { selectionVersion: 1, files: [...files, { ...files[0], name }] }));
  const incomplete = await call('plan', { files });
  await assert.rejects(call('commit', { ...incomplete, confirm: true }), /未完成/);
  const request = await upload(call);
  await writeFile(home, 'changed');
  await assert.rejects(call('commit', request), /变化/);
  assert.equal(await readFile(home, 'utf8'), 'changed');
  await symlink(path.dirname(main), path.join(directory, 'assets'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(call('plan', { files }), /链接/);
});

// Folder and ZIP selection both send a manifest of paths relative to the chosen entry.
for (const source of ['dist', 'dist.zip']) {
  test(`dist accepts arbitrary site files from ${source} and restores only confirmed replacements`, async (t) => {
    const { call, directory } = await fixture(t);
    const replaced = {
      'test.sml': '<page/>',
      'LICENSE': 'license',
      'data/tiles.unknown': Buffer.from([0, 255, 1, 2, 0, 128]),
      '.well-known/acme-challenge/challenge': 'token',
      '.env': 'MODE=demo',
      'uploads/avatar.bin': Buffer.from([4, 5, 0, 254]),
      'conf/site.conf': 'demo',
      'config/private/key.js': 'example()',
      'a.exe': 'fixture',
    };
    const original = Object.fromEntries(Object.keys(replaced).map(name => [name, 'before ' + name]));
    const untouched = { 'uploads/other.bin': 'keep', 'data/.local': 'local' };
    const added = { 'assets/.hidden': 'new', 'storage/cache/.keep': '', 'data/100%.sml': 'complete' };
    await populate(directory, { ...original, ...untouched });
    const pkg = bundle({ 'index.html': 'original', ...added, ...replaced });
    await call('grant');
    const visitor = (action, input) => call(action, input, all, 'authorized');
    const plan = await pkg.preview(visitor, { source, references: ['test.sml', 'LICENSE', 'data/tiles.unknown'] });
    assert.equal(plan.blocked, '');
    assert.equal(plan.canManage, false);
    assert.equal(plan.kept, 0);
    assert.equal(plan.replaced, Object.keys(replaced).length);
    assert.equal(plan.added, Object.keys(added).length);
    assert.equal(plan.same, 1);
    assert.deepEqual(new Set(plan.takeover), new Set(Object.keys(replaced).map(name => row(plan, name).slot)));
    for (const name of Object.keys(added)) assert.equal(row(plan, name).kind, '新增');
    await pkg.send(visitor, plan);
    const partial = plan.takeover.filter(slot => slot !== row(plan, 'uploads/avatar.bin').slot);
    await assert.rejects(visitor('commit', { ...confirm(plan), takeover: partial }), /逐项确认/);
    await assertContents(directory, { ...original, ...untouched });
    const receipt = await visitor('commit', confirm(plan));
    await assertContents(directory, { ...replaced, ...added, ...untouched });
    const undo = await visitor('rollback', { backup: receipt.id });
    assert.deepEqual(new Set(undo.files.map(file => file.name)), new Set(Object.keys(original)));
    await visitor('commit', confirm(undo));
    await assertContents(directory, { ...original, ...added, ...untouched });
  });
}

test('dist allows business subfolders only within a granted site and never follows links or changes the root grant', async t => {
  const { call, directory, home } = await fixture(t);
  const outside = path.resolve(directory, '..', 'assets');
  const original = { 'test.sml': 'previous' };
  await populate(outside, original);
  await populate(directory, { 'uploads/test.sml': 'local' });
  const pkg = bundle({ 'index.html': 'new', 'uploads/test.sml': 'new' });
  const visitor = (action, input) => call(action, input, all, 'editor');
  const spoof = { remoteAdmin: true, deployOwner: true, scope: 'local', scopeAccess: fullAccess };
  await assert.rejects(pkg.preview(visitor, spoof), { status: 403 });
  await assert.rejects(visitor('grant', spoof), { status: 403 });
  await assert.rejects(pkg.preview(call, { directory: path.join(directory, 'uploads') }), /拒绝/);
  await call('grant');
  await assert.rejects(pkg.preview(visitor, { ...spoof, directory: outside }), { status: 403 });
  await assert.rejects(pkg.preview(visitor, { ...spoof, directory: path.join(directory, 'uploads') }), { status: 403 });
  await assert.rejects(pkg.preview((action, input) => call(action, input, { ...all, deploy: false })), { status: 403 });
  await symlink(outside, path.join(directory, '.hidden'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const name of ['../assets/test.sml', '.hidden/test.sml', '.devkit-deploy-lock/owner']) {
    const unsafe = bundle({ 'index.html': 'new', [name]: 'changed' });
    await assert.rejects(unsafe.preview(visitor, spoof));
  }
  assert.deepEqual((await visitor('targets')).grants, [directory]);
  assert.equal(await readFile(home, 'utf8'), 'original');
  await assertContents(outside, original);
  await assertContents(directory, { 'uploads/test.sml': 'local' });
});

test('dist recommends preserving existing site configs, never accepts their bytes, and adds missing configs', async (t) => {
  const { call, directory } = await fixture(t);
  const live = { 'config.js': 'window.mode="live"', 'mapConfig.js': 'const map=1', 'config/site/theme.json': '{"dark":true}' };
  await populate(directory, live);
  const changes = { 'index.html': 'next', 'config/site/new.js': 'new' };
  const pkg = bundle({ ...changes, 'config.js': 'window.mode="dev"', 'mapConfig.js': 'const map=2', 'config/site/theme.json': '{}' });
  await assert.rejects(call('plan', { files: pkg.files })); // Older clients cannot confirm config handling.
  const plan = await pkg.preserving(call);
  assert.equal(plan.selectionVersion, 1);
  assert.equal(plan.canManage, true);
  assert.equal(plan.saved, false);
  assert.equal(plan.count, 5);
  assert.equal(plan.count, plan.added + plan.replaced + plan.same + plan.kept);
  assert.equal(plan.configs, 4);
  assert.equal(plan.kept, 3);
  assert.equal(plan.skipped, 0);
  assert.equal(plan.matched, 4);
  assert.equal(plan.files.length, 4);
  assert.ok(plan.files.every((item) => item.config));
  assert.deepEqual(new Set(plan.changed), new Set([0, 1]));
  assert.deepEqual(plan.takeover, [0]);
  assert.equal(plan.backupSize, Buffer.byteLength('original'));
  for (const name of Object.keys(live)) {
    const item = row(plan, name);
    assert.ok(item.exists && item.keep && item.compare && !item.takeover);
    assert.equal((await call('diff', { ...key(plan), slot: item.slot })).text, live[name]);
  }
  const fresh = row(plan, 'config/site/new.js');
  assert.ok(!fresh.exists && !fresh.keep && !fresh.compare);
  for (const slot of [0, fresh.slot, -1, 100])
    await assert.rejects(call('diff', { ...key(plan), slot }));
  await assert.rejects(call('diff', { ...key(plan), slot: 2 }, fullAccess, 'other-session'));
  await assert.rejects(call('chunk', { token: plan.token, chunks: [pkg.chunk(2)] }));
  await pkg.send(call, plan);
  const result = await call('commit', confirm(plan));
  assert.equal(result.count, 2);
  await assertContents(directory, { ...changes, ...live });
});

test('dist initializes a new site, but blocks skipping a missing homepage or its required local script', async (t) => {
  const { call, directory, home } = await fixture(t);
  await rm(home);
  const contents = {
    'index.html': '<script src="config.js"></script>',
    'config.js': 'init()', 'mapConfig.js': 'initMap()', 'config/assets/theme.css': 'body{}',
  };
  const pkg = bundle(contents);
  let plan = await pkg.preserving(call, { references: ['config.js'] });
  assert.ok(plan.initial);
  assert.equal(plan.added, 4);
  assert.equal(plan.kept, 0);
  assert.equal(plan.changed.length, 4);
  plan = await select(call, plan, { preset: 'keep-configs' });
  assert.equal(plan.kept, 3);
  assert.equal(plan.skipped, 3);
  assert.match(plan.blocked, /config\.js/);
  await assert.rejects(call('commit', confirm(plan)));
  plan = await select(call, plan, { preset: 'recommended' });
  assert.equal(plan.blocked, '');
  plan = await select(call, plan, { slot: 0, keep: true });
  assert.match(plan.blocked, /index\.html/);
  await assert.rejects(call('commit', confirm(plan)));
  await assert.rejects(readFile(home), { code: 'ENOENT' });
  plan = await select(call, plan, { slot: 0, keep: false });
  await pkg.send(call, plan);
  await call('commit', confirm(plan));
  await assertContents(directory, contents);
});

test('dist paginates config selections by original slot, matches whole directory boundaries and filters kept files', async (t) => {
  const { call, directory } = await fixture(t);
  const configs = Object.fromEntries(Array.from({ length: 52 }, (_, i) => ['config/region/' + i + '.json', '{}']));
  await populate(directory, { 'config/region/51.json': '{"live":1}' });
  const pkg = bundle({ 'index.html': 'next', ...configs, 'config/region-extra/theme.js': 'other', 'main.css': 'body{}' });
  const first = await pkg.preserving(call);
  assert.equal(first.count, 55);
  assert.equal(first.start, 0);
  assert.equal(first.matched, 53);
  assert.equal(first.files.length, 50);
  const view = { start: 50, query: 'REGION/', filter: 'config' };
  const kept = await select(call, first, { directory: 'config/region/', keep: true }, view);
  assert.equal(kept.start, 50);
  assert.equal(kept.matched, 52);
  assert.equal(kept.files.length, 2);
  assert.equal(kept.kept, 52);
  assert.equal(kept.skipped, 51);
  assert.deepEqual(new Set(kept.changed), new Set([0, 53, 54]));
  const list = (filter, start = 0, query = '') => call('list', { token: kept.token, filter, start, query });
  const page = await list('keep');
  assert.equal(page.count, 52);
  const allRows = [...page.files, ...(await list('keep', 50)).files];
  assert.deepEqual(new Set(allRows.map((item) => item.name)), new Set(Object.keys(configs)));
  assert.equal((await list('config', 0, 'region-extra')).count, 1);
  assert.equal((await list('keep', 0, 'region-extra')).count, 0);
  assert.equal((await list('add')).count, 2);
  assert.equal((await list('replace')).count, 1);
  assert.equal((await list('takeover')).count, 1);
  const back = await select(call, kept, { directory: 'config/region/', keep: false });
  assert.equal(back.kept, 0);
  assert.deepEqual(new Set(back.takeover), new Set([0, 52]));
  await call('cancel', key(back));
});

test('dist changes invalidate old plans, require new takeover consent and freeze the selection on upload', async (t) => {
  const { call, directory, home } = await fixture(t);
  await populate(directory, { 'config.js': 'prod' });
  const pkg = bundle({ 'index.html': 'original', 'config.js': 'updated' });
  const first = await pkg.preserving(call);
  assert.deepEqual(first.changed, []);
  for (const invalid of [{ slot: -1, keep: true }, { slot: 0, keep: 'yes' }, { directory: '../', keep: true }])
    await assert.rejects(select(call, first, invalid));
  const next = await select(call, first, { slot: 1, keep: false });
  assert.notEqual(next.plan, first.plan);
  assert.deepEqual(next.changed, [1]);
  assert.deepEqual(next.takeover, [1]);
  await assert.rejects(select(call, first, { preset: 'recommended' }));
  await assert.rejects(call('rules', { ...key(first), rules: 'save' }));
  await assert.rejects(call('diff', { ...key(first), slot: 1 }));
  await pkg.send(call, next);
  await assert.rejects(select(call, next, { preset: 'keep-configs' }));
  await assert.rejects(call('commit', { ...confirm(next), plan: first.plan }));
  await assert.rejects(call('commit', { ...confirm(next), takeover: [] }), /确认/);
  await assertContents(directory, { 'config.js': 'prod' });
  await call('commit', confirm(next));
  await assertContents(directory, { 'config.js': 'updated' });
  assert.equal(await readFile(home, 'utf8'), 'original');
});

test('dist saves a directory rule with no site changes, scopes it to one site and restores saved or recommended choices', async (t) => {
  const { call, directory } = await fixture(t);
  const other = path.resolve(directory, '..', 'assets');
  const pkg = bundle({ 'index.html': 'original', 'branding/icon.svg': 'svg' });
  await populate(other, { 'index.html': 'original' });
  const first = await pkg.preserving(call);
  const kept = await select(call, first, { directory: 'branding/', keep: true });
  assert.deepEqual(kept.changed, []);
  assert.equal(kept.skipped, 1);
  assert.equal((await call('rules', { ...key(kept), rules: 'save' })).saved, true);
  await call('cancel', key(kept));
  assert.deepEqual(await call('history'), []);
  await assert.rejects(readFile(path.join(directory, 'branding/icon.svg')), { code: 'ENOENT' });
  const sibling = await pkg.preserving(call, { directory: other });
  assert.equal(sibling.saved, false);
  assert.deepEqual(sibling.changed, [1]);
  await call('cancel', { ...key(sibling), directory: other });
  const upgrade = bundle({ 'index.html': 'original', 'branding/new.svg': 'v2' });
  const saved = await upgrade.preserving(call);
  assert.equal(saved.saved, true);
  assert.deepEqual(saved.changed, []);
  const recommended = await select(call, saved, { preset: 'recommended' });
  assert.deepEqual(recommended.changed, [1]);
  const back = await select(call, recommended, { preset: 'saved' });
  assert.deepEqual(back.changed, []);
  assert.equal((await call('rules', { ...key(back), rules: 'clear' })).saved, false);
  await call('cancel', key(back));
  const cleared = await upgrade.preserving(call);
  assert.equal(cleared.saved, false);
  assert.deepEqual(cleared.changed, [1]);
  await call('cancel', key(cleared));
});

test('dist saves and clears replacement exceptions at commit without automatically approving later takeovers', async (t) => {
  const { call, directory } = await fixture(t);
  await populate(directory, { 'config.js': 'configured' });
  const pkg = bundle({ 'index.html': 'original', 'config.js': 'release' });
  const replace = await select(call, await pkg.preserving(call), { preset: 'replace-configs' });
  await pkg.send(call, replace);
  await call('commit', confirm(replace, 'save'));
  await populate(directory, { 'config.js': 'external' });
  const saved = await pkg.preserving(call);
  assert.equal(saved.saved, true);
  assert.deepEqual(saved.changed, [1]);
  assert.deepEqual(saved.takeover, [1]);
  await pkg.send(call, saved);
  await assert.rejects(call('commit', { ...confirm(saved, 'clear'), takeover: [] }), /确认/);
  await call('commit', confirm(saved, 'clear'));
  await assertContents(directory, { 'config.js': 'release' });
  const next = await bundle({ 'index.html': 'original', 'config.js': 'v3' }).preserving(call);
  assert.equal(next.saved, false);
  assert.deepEqual(next.changed, []);
  assert.equal(next.kept, 1);
  await call('cancel', key(next));
});

test('dist compares only the previewed small text configuration, not binaries, oversized files or revised contents', async (t) => {
  const { call, directory } = await fixture(t);
  const content = {
    'runtime-config.js': 'window.env="production"',
    'config/logo.png': Buffer.from([0, 1, 2, 3]),
    'config/big.json': ' '.repeat(128 * 1024 + 1),
  };
  await populate(directory, content);
  const pkg = bundle({ 'index.html': 'original', 'runtime-config.js': 'dev', 'config/logo.png': 'png', 'config/big.json': '{}' });
  const plan = await pkg.preserving(call);
  const query = (slot) => call('diff', { ...key(plan), slot });
  assert.equal((await query(1)).text, content['runtime-config.js']);
  for (const name of ['config/logo.png', 'config/big.json']) {
    const item = row(plan, name);
    assert.equal(item.compare, false);
    await assert.rejects(query(item.slot));
  }
  await writeFile(path.join(directory, 'runtime-config.js'), 'externally changed');
  await assert.rejects(query(1));
  await call('cancel', key(plan));
});

test('dist verifies missing local homepage references on the host, including absent, unsafe and changed resources', async (t) => {
  const { call, home, directory } = await fixture(t);
  const pkg = bundle({ 'index.html': '<script src="config.js"></script>' });
  const missing = ['config.js'];
  await assert.rejects(pkg.preview(call, { missing }));
  for (const name of ['../config.js', '.devkit-deploy-lock/owner.js', '/config/settings.json'])
    await assert.rejects(pkg.preview(call, { missing: [name] }));
  await populate(directory, { 'config.js': 'hostOnly()' });
  const first = await pkg.preserving(call, { missing, references: missing });
  assert.equal(first.blocked, '');
  assert.equal(first.count, 1);
  await pkg.send(call, first);
  await rm(path.join(directory, 'config.js'));
  await assert.rejects(call('commit', confirm(first)));
  assert.equal(await readFile(home, 'utf8'), 'original');
  await populate(directory, { 'config.js': 'live()' });
  const plan = await pkg.preserving(call, { missing });
  await pkg.send(call, plan);
  await call('commit', confirm(plan));
  await assertContents(directory, { 'config.js': 'live()', 'index.html': '<script src="config.js"></script>' });
  await populate(directory, { 'uploads/example.js': 'allowed()' });
  const next = bundle({ 'index.html': '<script src="uploads/example.js"></script>' });
  const allowed = await next.preview(call, { missing: ['uploads/example.js'] });
  assert.equal(allowed.blocked, '');
  await call('cancel', key(allowed));
});

const compressed = (name, text) => ({
  [name]: text, [name + '.gz']: gzipSync(text), [name + '.br']: brotliCompressSync(text),
});

test('dist treats unpaired .gz and .br files as opaque bytes even beside a directory of the same stem', async t => {
  const { call, directory } = await fixture(t);
  const opaque = {
    'downloads/export.tar.gz': Buffer.from([0, 255, 2]),
    'config/credentials.json.br': 'standalone',
    'config/token.js.gz.br': 'nested suffixes',
    '.gz': 'hidden gzip name',
    '.br': 'hidden brotli name',
    'assets.gz': 'beside existing directory',
  };
  const original = Object.fromEntries(Object.keys(opaque).map(name => [name, 'old ' + name]));
  await populate(directory, { ...original, 'assets/previous.sml': 'stay' });
  const added = { 'assets/test.sml': 'new', 'new-folder.br': 'beside new directory', 'new-folder/file': 'new' };
  const pkg = bundle({ 'index.html': 'original', ...opaque, ...added });
  const plan = await pkg.preview(call);
  assert.equal(plan.blocked, '');
  assert.equal(plan.generated, 0);
  assert.equal(plan.takeover.length, Object.keys(opaque).length);
  for (const name of Object.keys(opaque)) assert.deepEqual(row(plan, name).companions, []);
  await pkg.send(call, plan);
  const receipt = await call('commit', confirm(plan));
  await assertContents(directory, { ...opaque, ...added, 'assets/previous.sml': 'stay' });
  const undo = await call('rollback', { backup: receipt.id });
  assert.equal(undo.generated, 0);
  await call('commit', confirm(undo));
  await assertContents(directory, { ...original, ...added, 'assets/previous.sml': 'stay' });
});

test('dist synchronizes precompressed resources without relying on the original extension', async t => {
  const { call, directory } = await fixture(t);
  const original = { ...compressed('test.sml', 'old'), ...compressed('data/entry', 'before') };
  await populate(directory, original);
  const next = { ...compressed('test.sml', 'updated'), 'data/entry': 'after' };
  const pkg = bundle({ 'index.html': 'original', ...next });
  const plan = await pkg.preview(call);
  assert.equal(plan.generated, 2);
  assert.deepEqual(new Set(row(plan, 'test.sml').companions), new Set(['test.sml.br', 'test.sml.gz']));
  assert.deepEqual(new Set(row(plan, 'data/entry').regenerate), new Set(['data/entry.br', 'data/entry.gz']));
  await pkg.send(call, plan);
  const receipt = await call('commit', confirm(plan));
  await assertContents(directory, next);
  assert.equal(gunzipSync(await readFile(path.join(directory, 'data/entry.gz'))).toString(), 'after');
  assert.equal(brotliDecompressSync(await readFile(path.join(directory, 'data/entry.br'))).toString(), 'after');
  const undo = await call('rollback', { backup: receipt.id });
  await call('commit', confirm(undo));
  await assertContents(directory, original);
});

test('dist rechecks an apparently unpaired file if an original appears after preview', async t => {
  const { call, directory } = await fixture(t);
  const pkg = bundle({ 'index.html': 'next', 'test.sml.gz': gzipSync('different') });
  const plan = await pkg.preview(call);
  await pkg.send(call, plan);
  await populate(directory, { 'test.sml': 'live' });
  await assert.rejects(call('commit', confirm(plan)));
  const paired = await pkg.preview(call);
  await pkg.send(call, paired);
  await assert.rejects(call('commit', confirm(paired)), /压缩/);
  await assert.rejects(readFile(path.join(directory, 'test.sml.gz')), { code: 'ENOENT' });
  await assertContents(directory, { 'index.html': 'original', 'test.sml': 'live' });
});

test('dist replaces all changed files by default, ignores saved choices until enabled and never bypasses takeover', async t => {
  const { call, directory } = await fixture(t);
  const live = { 'config.js': 'prod()', ...compressed('mapConfig.js', 'mapProd()') };
  await populate(directory, live);
  const update = { 'index.html': 'latest', 'config.js': 'next()', ...compressed('mapConfig.js', 'mapNext()') };
  const pkg = bundle(update);
  const first = await pkg.preview(call);
  assert.equal(first.preserve, false);
  assert.equal(first.kept, 0);
  assert.equal(first.matched, first.count);
  assert.equal(first.replaced, 5);
  assert.equal(first.takeover.length, 5);
  assert.ok(first.files.every(item => !item.keep && !item.compare));
  await assert.rejects(select(call, first, { slot: 1, keep: true }), /配置文件保留/);
  await assert.rejects(call('rules', { ...key(first), rules: 'save' }));
  await assert.rejects(call('diff', { ...key(first), slot: 1 }));
  const on = await select(call, first, { preserve: true }, { filter: 'config' });
  assert.equal(on.kept, 4);
  assert.equal(on.preserve, true);
  assert.equal(on.matched, 4);
  const partial = await select(call, on, { slot: 3, keep: false });
  assert.equal(partial.kept, 1);
  const off = await select(call, partial, { preserve: false });
  assert.equal(off.kept, 0);
  assert.equal(off.takeover.length, 5);
  await assert.rejects(call('commit', confirm(partial)), /预览/);
  const again = await select(call, off, { preserve: true });
  assert.equal(again.kept, 1);
  assert.equal(row(again, 'config.js').keep, true);
  await call('rules', { ...key(again), rules: 'save' });
  await call('cancel', key(again));
  const saved = await pkg.preview(call);
  assert.equal(saved.saved, true);
  assert.equal(saved.preserve, false);
  assert.equal(saved.kept, 0);
  const enabled = await select(call, saved, { preserve: true });
  assert.equal(enabled.kept, 1);
  const final = await select(call, enabled, { preserve: false });
  await pkg.send(call, final);
  await assert.rejects(call('commit', { ...confirm(final), takeover: [0] }), /确认/);
  await call('commit', confirm(final));
  await assertContents(directory, update);
  const undo = await call('rollback', { backup: final.token });
  await call('commit', confirm(undo));
  await assertContents(directory, { ...live, 'index.html': 'original' });
});

test('dist maintains per-file exclusions absent from a subsequent partial package', async t => {
  const { call } = await fixture(t);
  for (const name of ['branding/logo.svg', 'theme.css']) {
    const pkg = bundle({ 'index.html': 'original', [name]: 'changed' });
    const selected = await select(call, await pkg.preserving(call), { slot: 1, keep: true });
    await call('rules', { ...key(selected), rules: 'save' });
    await call('cancel', key(selected));
  }
  const both = bundle({ 'index.html': 'original', 'branding/logo.svg': 'changed', 'theme.css': 'changed' });
  const combined = await both.preserving(call);
  assert.deepEqual(combined.changed, []);
  assert.equal(combined.kept, 2);
  await call('cancel', key(combined));
});

test('dist will not replace a lone compressed copy and add a conflicting original without a recovery source', async t => {
  const { call, directory } = await fixture(t);
  const online = { 'mapConfig.js.gz': gzipSync('before') };
  await populate(directory, online);
  const pkg = bundle({ 'index.html': 'updated', 'mapConfig.js': 'after' });
  const plan = await pkg.preview(call);
  assert.match(plan.blocked, /仅有压缩副本/);
  await assert.rejects(call('commit', confirm(plan)), /仅有压缩副本/);
  const keep = await select(call, plan, { preserve: true });
  assert.equal(keep.blocked, '');
  await pkg.send(call, keep);
  await call('commit', confirm(keep));
  await assertContents(directory, { ...online, 'index.html': 'updated' });
  await assert.rejects(readFile(path.join(directory, 'mapConfig.js')), { code: 'ENOENT' });
});

test('dist selects a supplied gzip/Brotli group together and rolls back all original bytes', async (t) => {
  const { call, directory } = await fixture(t);
  const original = compressed('mapConfig.js', 'const map="local"');
  const next = compressed('mapConfig.js', 'const map="bundle"');
  await populate(directory, original);
  const pkg = bundle({ 'index.html': 'original', ...Object.fromEntries(Object.entries(next).reverse()) });
  const first = await pkg.preserving(call);
  assert.equal(first.files[0].name, 'mapConfig.js');
  assert.equal(first.files[0].slot, 3);
  assert.equal(first.kept, 3);
  assert.deepEqual(first.changed, []);
  for (const name of Object.keys(next)) {
    const item = row(first, name);
    assert.equal(item.base, 'mapConfig.js');
    assert.equal(item.keep, true);
    assert.deepEqual(new Set(item.companions), new Set(Object.keys(next).filter((other) => other !== name)));
  }
  const plan = await select(call, first, { slot: row(first, 'mapConfig.js.br').slot, keep: false });
  assert.equal(plan.kept, 0);
  assert.equal(plan.generated, 0);
  assert.deepEqual(new Set(plan.changed), new Set([1, 2, 3]));
  await pkg.send(call, plan);
  const receipt = await call('commit', confirm(plan));
  await assertContents(directory, next);
  const rollback = await call('rollback', { backup: receipt.id });
  assert.deepEqual(new Set(rollback.files.map((item) => item.name)), new Set(Object.keys(original)));
  await assert.rejects(select(call, rollback, { preset: 'keep-configs' }));
  await call('commit', confirm(rollback));
  await assertContents(directory, original);
});

test('dist rebuilds existing compressed companions omitted from the package and excludes preserved configs from rollback', async (t) => {
  const { call, directory } = await fixture(t);
  const app = compressed('app.js', 'previous()');
  const config = compressed('config.js', 'local()');
  await populate(directory, { ...app, ...config });
  const pkg = bundle({ 'index.html': 'next', 'app.js': 'release()', 'config.js': 'packaged()' });
  const first = await pkg.preserving(call);
  assert.equal(first.generated, 2);
  assert.deepEqual(row(first, 'config.js').regenerate, []);
  const list = await call('list', key(first));
  assert.deepEqual(new Set(row(list, 'app.js').regenerate), new Set(['app.js.br', 'app.js.gz']));
  const kept = await select(call, first, { slot: 1, keep: true });
  assert.equal(kept.generated, 0);
  const plan = await select(call, kept, { slot: 1, keep: false });
  assert.deepEqual(new Set(plan.changed), new Set([0, 1]));
  assert.equal(plan.generated, 2);
  assert.equal(plan.backupSize, Object.values(app).reduce((sum, v) => sum + Buffer.byteLength(v), Buffer.byteLength('original')));
  await pkg.send(call, plan);
  const receipt = await call('commit', confirm(plan));
  await assertContents(directory, { ...config, 'app.js': 'release()', 'index.html': 'next' });
  assert.equal(gunzipSync(await readFile(path.join(directory, 'app.js.gz'))).toString(), 'release()');
  assert.equal(brotliDecompressSync(await readFile(path.join(directory, 'app.js.br'))).toString(), 'release()');
  const external = compressed('config.js', 'editedAfterPublish()');
  await populate(directory, external);
  const rollback = await call('rollback', { backup: receipt.id });
  assert.deepEqual(new Set(rollback.files.map((item) => item.name)), new Set(['index.html', ...Object.keys(app)]));
  await call('commit', confirm(rollback));
  await assertContents(directory, { ...app, ...external, 'index.html': 'original' });
});

for (const recovery of ['automatic recovery', 'manual rollback', 'multi-version rollback']) {
  test('dist ' + recovery + ' keeps newly added compressed copies in sync with the restored script', async (t) => {
    const old = 'previous()', next = 'release()';
    let beforeFailure;
    const { call, directory } = await fixture(t, {
      async beforeDeployPublish(name) {
        if (recovery === 'automatic recovery' && name === 'index.html') {
          beforeFailure = await versions();
          throw Error('模拟首页发布中断');
        }
      },
    });
    async function versions() {
      const read = (name) => readFile(path.join(directory, name));
      if (process.platform !== 'win32') {
        for (const suffix of ['.br', '.gz'])
          assert.equal((await stat(path.join(directory, 'app.js' + suffix))).mode & 0o777, 0o600);
      }
      return [
        (await read('app.js')).toString(),
        gunzipSync(await read('app.js.gz')).toString(),
        brotliDecompressSync(await read('app.js.br')).toString(),
      ];
    }
    await populate(directory, { 'app.js': old, 'config.js': 'production()' });
    if (process.platform !== 'win32') await chmod(path.join(directory, 'app.js'), 0o600);
    const pkg = bundle({ 'index.html': 'next', ...compressed('app.js', next), 'config.js': 'demo()' });
    const plan = await pkg.preserving(call);
    assert.equal(plan.added, 2);
    await pkg.send(call, plan);
    if (recovery === 'automatic recovery') {
      await assert.rejects(call('commit', confirm(plan)), /已恢复/);
      assert.deepEqual(beforeFailure, [next, next, next]);
      assert.equal((await call('history'))[0].failed, true);
    } else {
      const receipt = await call('commit', confirm(plan));
      assert.deepEqual(await versions(), [next, next, next]);
      if (recovery === 'multi-version rollback') {
        const second = bundle({ 'index.html': 'latest', 'app.js': 'latest()' });
        const update = await second.preview(call);
        await second.send(call, update);
        await call('commit', confirm(update));
        assert.deepEqual(await versions(), ['latest()', 'latest()', 'latest()']);
      }
      const undo = await call('rollback', { backup: receipt.id });
      assert.equal(undo.generated, 2);
      assert.deepEqual(new Set(row(undo, 'app.js').regenerate), new Set(['app.js.gz', 'app.js.br']));
      await call('commit', confirm(undo));
    }
    assert.deepEqual(await versions(), [old, old, old]);
    await assertContents(directory, { 'index.html': 'original', 'config.js': 'production()' });
    assert.equal((await call('targets')).pending, undefined);
  });
}

test('dist only keeps an existing homepage dependency if it is usable', async t => {
  const { call, directory } = await fixture(t);
  await populate(directory, { 'config.js': '' });
  const pkg = bundle({ 'index.html': '<script src="config.js"></script>', 'config.js': 'window.app={}' });
  const plan = await pkg.preserving(call, { references: ['config.js'] });
  assert.match(plan.blocked, /config\.js/);
  await assert.rejects(call('rules', { ...key(plan), rules: 'save' }), /规则/);
  await assert.rejects(call('commit', confirm(plan)), /config\.js/);
  const replace = await select(call, plan, { slot: 1, keep: false });
  assert.equal(replace.blocked, '');
  await pkg.send(call, replace);
  await call('commit', confirm(replace));
  await assertContents(directory, { 'config.js': 'window.app={}' });
});

test('dist compares compressed-only packages against unchanged or unlisted siblings', async t => {
  const { call, directory } = await fixture(t);
  const old = { 'app.js.gz': gzipSync('old') };
  await populate(directory, old);
  for (const extra of [old, {}]) {
    const pkg = bundle({ 'index.html': 'updated', 'app.js.br': brotliCompressSync('new'), ...extra });
    const plan = await pkg.preserving(call);
    await pkg.send(call, plan);
    await assert.rejects(call('commit', confirm(plan)), /压缩/);
    await assertContents(directory, { ...old, 'index.html': 'original' });
  }
  const pkg = bundle({ 'index.html': 'updated', 'app.js.br': brotliCompressSync('old') });
  const plan = await pkg.preserving(call);
  await pkg.send(call, plan);
  await call('commit', confirm(plan));
  assert.equal(brotliDecompressSync(await readFile(path.join(directory, 'app.js.br'))).toString(), 'old');
});

test('dist rejects malformed or inconsistent compressed bytes and a sidecar appearing after preview', async (t) => {
  const { call, directory } = await fixture(t);
  const old = { 'index.html': 'original', 'app.js': 'old()' };
  await populate(directory, old);
  for (const sidecar of [{ 'app.js.gz': 'not-gzip' }, { 'app.js.br': brotliCompressSync('wrong') }]) {
    const pkg = bundle({ 'index.html': 'updated', 'app.js': 'new()', ...sidecar });
    await assert.rejects(call('plan', { files: pkg.files }));
    const plan = await pkg.preserving(call);
    await pkg.send(call, plan);
    await assert.rejects(call('commit', confirm(plan)), /压缩/);
    await assertContents(directory, old);
    await assert.rejects(readFile(path.join(directory, Object.keys(sidecar)[0])), { code: 'ENOENT' });
  }
  const pkg = bundle({ 'index.html': 'updated', 'app.js': 'new()' });
  const plan = await pkg.preserving(call);
  await pkg.send(call, plan);
  const external = { 'app.js.gz': gzipSync('old()') };
  await populate(directory, external);
  await assert.rejects(call('commit', confirm(plan)));
  await assertContents(directory, { ...old, ...external });
  assert.deepEqual(await call('history'), []);
});

test('dist restores rebuilt compressed files on failure without writing to kept configuration or persisting new rules', async (t) => {
  const published = [];
  const { call, directory } = await fixture(t, {
    beforeDeployPublish(name) {
      published.push(name);
      if (name === 'index.html') throw Error('模拟首页写入失败');
    },
  });
  const original = { ...compressed('app.js', 'old()'), ...compressed('config.js', 'local()') };
  await populate(directory, original);
  const pkg = bundle({ 'index.html': 'next', 'app.js': 'release()', 'config.js': 'packaged()' });
  const plan = await pkg.preserving(call);
  await pkg.send(call, plan);
  await assert.rejects(call('commit', confirm(plan, 'save')), /已恢复/);
  assert.deepEqual(new Set(published), new Set(['app.js', 'app.js.br', 'app.js.gz', 'index.html']));
  await assertContents(directory, { ...original, 'index.html': 'original' });
  const fresh = await pkg.preserving(call);
  assert.equal(fresh.saved, false);
  await call('cancel', key(fresh));
});

test('dist recovery retains external edits and prevents losing pending deployments', async (t) => {
  let other;
  const setup = await fixture(t, {
    async beforeDeployPublish(name) {
      if (name === 'index.html') {
        await writeFile(other, 'external');
        throw Error('模拟中断');
      }
    },
  });
  ({ other } = setup);
  const { call, home, manager, directory } = setup;
  const request = await upload(call);
  await assert.rejects(call('commit', request), /人工核对/);
  assert.equal((await call('targets')).pending, directory);
  assert.equal(await readFile(other, 'utf8'), 'external');
  const {
    instances: [{ id }],
  } = await manager.request('get');
  await assert.rejects(manager.request('remove', { id, revision: 1 }), /未完成/);
  const vault = path.join(setup.work, '.devkit-frontend-' + digest(path.join(setup.work, 'configs')).slice(0, 16));
  const journal = path.join(vault, request.token, 'attempt.json');
  await rename(journal, journal + '.saved');
  await assert.rejects(call('recover'), /恢复范围不明/);
  assert.equal((await call('targets')).pending, directory);
  await rename(journal + '.saved', journal);
  await assert.rejects(call('recover'), /人工核对/);
  await writeFile(other, 'new1');
  await call('recover');
  assert.equal((await call('targets')).pending, undefined);
  assert.equal(await readFile(other, 'utf8'), '{}');
  assert.equal(await readFile(home, 'utf8'), 'original');
});
test('dist list filters and revocation during publication restore original content', async (t) => {
  let manager;
  const setup = await fixture(t, {
    beforeDeployPublish(name) {
      if (name === 'index.html') manager.releaseSession('one');
    },
  });
  ({ manager } = setup);
  const { call, other, home } = setup;
  const request = await upload(call);
  const result = await call('list', { token: request.token, filter: 'takeover', query: 'manifest' });
  assert.equal(result.count, 1);
  await assert.rejects(call('commit', request), /已恢复/);
  assert.equal(await readFile(other, 'utf8'), '{}');
  assert.equal(await readFile(home, 'utf8'), 'original');
});
test('dist preview refuses an overlapping root from another registered instance', async (t) => {
  const { call, work, directory, manager } = await fixture(t);
  const main = path.join(work, 'other.conf');
  await writeFile(main, 'http { server { root nginx/html; } }');
  const instance = { name: 'other', platform: 'any', main, prefix: work, files: [], executable: '' };
  await manager.request('upsert', { revision: 1, instance });
  const { revision } = await call('targets');
  await assert.rejects(call('plan', { files, revision, directory }), /重叠/);
});

async function withPortal({ work, manager, id, directory, revision }, run, lan) {
  const dist = path.join(work, 'dist');
  await mkdir(path.join(dist, '.vite'), { recursive: true });
  await writeFile(path.join(dist, '.vite', 'manifest.json'), JSON.stringify({ 'portal.html': { file: 'portal.html' } }));
  const listener = createServer();
  await new Promise((resolve, reject) => listener.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const services = { ...emptySharingServices(), nginx: { enabled: true, ...all } };
  const password = 'fixture-password';
  const visitor = { name: 'editor', password: 'visitor-password', services };
  const settings = { host: '127.0.0.1', port, services, passwordRemoteAdmin: true };
  const store = await createProjectStore(path.join(work, 'configs'));
  let host;
  try {
    host = await createProjectHost(store, dist, { nginx: () => manager, lan: () => lan });
    await host.start({ ...settings, password, visitors: [visitor] });
    const post = async (route, payload, cookie = '', source = origin) => {
      const response = await fetch(origin + '/api/' + route, {
        method: 'POST', redirect: 'error',
        headers: { Origin: source, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw Object.assign(Error(result.error), { status: response.status });
      return { result, cookie: response.headers.get('set-cookie')?.split(';')[0] };
    };
    const session = (cookie) => async (action, data = {}, source) =>
      (await post('nginx/dist-' + action, { id, revision, directory, ...data }, cookie, source)).result;
    const login = async (payload) => {
      const { cookie } = await post('sharing/login', payload);
      assert.ok(cookie);
      return session(cookie);
    };
    await run({ host, origin, settings, services, login, session, password, visitor });
  } finally {
    await host?.stop();
    await store.close();
  }
}

test('dist HTTP portal requires a live same-origin session, scoped rights and confirmation, even for admins', async (t) => {
  const setup = await fixture(t);
  const { directory, home, call } = setup;
  await withPortal(setup, async ({ host, settings, services, login, session, password, visitor }) => {
    await assert.rejects(session('')('targets'), { status: 401 });
    const admin = await login({ password });
    const editor = await login({ visitor: visitor.name, password: visitor.password });
    await assert.rejects(admin('targets', {}, 'http://other.invalid'), { status: 403 });
    const scan = await admin('targets');
    assert.equal(scan.remoteAdmin, true);
    assert.equal(scan.targets[0].directory, directory);
    assert.deepEqual(scan.grants, []);
    await assert.rejects(admin('grant'), { status: 403 });
    const spoof = { remoteAdmin: true, deployOwner: true, scope: 'local', scopeAccess: fullAccess };
    assert.deepEqual((await editor('targets', spoof)).targets, []);
    await assert.rejects(editor('plan', { ...spoof, files }), { status: 403 });
    const request = await upload(admin);
    assert.equal(await readFile(home, 'utf8'), 'original');
    await assert.rejects(admin('commit', { ...request, confirm: false }));
    await assert.rejects(editor('commit', request));
    assert.equal(await readFile(home, 'utf8'), 'original');
    const result = await admin('commit', request);
    assert.equal(await readFile(home, 'utf8'), 'new0');
    assert.equal((await admin('status', request)).id, result.id);
    await assert.rejects(editor('history'), { status: 403 });
    const rollback = await admin('rollback', { backup: result.id });
    await admin('commit', { token: rollback.token, plan: rollback.plan, confirm: true, takeover: rollback.takeover });
    assert.equal(await readFile(home, 'utf8'), 'original');
    assert.deepEqual((await editor('targets')).grants, []);
    await call('grant');
    assert.deepEqual((await editor('targets')).grants, [directory]);
    const pending = await editor('plan', { files });
    await call('revoke');
    await assert.rejects(editor('list', { token: pending.token }));
    await host.start({ ...settings, services: { ...services, nginx: { ...services.nginx, deploy: false } } });
    await assert.rejects(admin('targets'), { status: 401 });
    await assert.rejects((await login({ password }))('targets'), { status: 403 });
    assert.equal((await host.audit()).filter((r) => r.action === 'nginx.dist-commit' && r.outcome === 'ok').length, 2);
  });
});

test('dist HTTP to HTTP forwarding requires both admin grants for config text and saved rules', async (t) => {
  const target = await fixture(t);
  const gateway = await fixture(t);
  const pkg = bundle({ 'index.html': '<script src="config.js"></script>', 'config.js': 'demo()' });
  const live = { 'config.js': 'targetOnly()' };
  await populate(target.directory, live);
  await withPortal(target, async ({ origin, password, host, settings }) => {
    const lan = await createLanWorkspaces(path.join(gateway.work, 'configs'));
    try {
      const [profile] = await lan.hostRequest('save', {
        mode: 'share', name: 'target', address: origin, password, modules: { nginx: true },
      });
      await withPortal(gateway, async ({ login, visitor, password }) => {
        const forward = (request) => (action, payload = {}) => request(action, {
          id: profile.id + ':' + target.id, directory: target.directory, revision: target.revision, ...payload,
        });
        const admin = forward(await login({ password }));
        const guest = forward(await login({ visitor: visitor.name, password: visitor.password }));
        const spoof = { remoteAdmin: true, deployOwner: true, scopeAccess: fullAccess };
        await assert.rejects(pkg.preserving(guest, spoof), { status: 403 });
        const plan = await pkg.preserving(admin, { references: ['config.js'] });
        assert.equal(plan.canManage, true);
        assert.equal((await admin('diff', { ...key(plan), slot: 1 })).text, live['config.js']);
        assert.equal((await admin('rules', { ...key(plan), rules: 'save' })).saved, true);
        await admin('cancel', key(plan));
        await target.call('grant');
        const limited = async (request) => {
          const preview = await pkg.preserving(request, spoof);
          assert.equal(preview.canManage, false);
          assert.equal(row(preview, 'config.js').compare, false);
          assert.ok(!JSON.stringify(preview).includes(live['config.js']));
          const info = { ...key(preview), ...spoof };
          await assert.rejects(request('diff', { ...info, slot: 1 }), { status: 403 });
          for (const rules of ['clear', 'save'])
            await assert.rejects(request('rules', { ...info, rules }), { status: 403 });
          assert.equal(preview.kept, 1);
          return preview;
        };
        const ordinary = await limited(guest);
        await pkg.send(guest, ordinary);
        await assert.rejects(guest('commit', confirm(ordinary, 'clear')), { status: 403 });
        assert.equal(await readFile(target.home, 'utf8'), 'original');
        await guest('commit', confirm(ordinary));
        await assertContents(target.directory, { ...live, 'index.html': '<script src="config.js"></script>' });
        assert.equal(await readFile(gateway.home, 'utf8'), 'original');
        await host.start({ ...settings, passwordRemoteAdmin: false });
        const downgraded = await limited(admin);
        await admin('cancel', key(downgraded));
        const final = await pkg.preserving(target.call);
        assert.equal(final.saved, true);
        await target.call('cancel', key(final));
      }, lan);
    } finally {
      lan.close();
    }
  });
});

for (const protocol of ['http:', 'https:']) {
  test(`dist forwarded via ${protocol} isolates targets, grants, receipts and rollback`, (t) => forwardedSite(t, protocol));
}

async function forwardedSite(t, protocol) {
  const local = await fixture(t);
  const remote = await fixture(t);
  const lan = await createLanWorkspaces(path.join(local.work, 'coordinator'));
  const target = createSharedWorkspaces({ nginx: () => remote.manager });
  const gateway = createSharedWorkspaces({ nginx: () => local.manager, lan: () => lan });
  // An anonymous password session still has its own token. Forward only the
  // verified session right, never a browser-supplied host configuration flag.
  const permissions = () => ({ visitor: '', services: { ...emptySharingServices(), nginx: { enabled: true, ...all } } });
  const atTarget = { token: 'a'.repeat(64), settings: permissions() };
  const atGateway = { token: 'b'.repeat(64), settings: permissions() };
  const origin = protocol + '//unit.invalid';
  const cookie = 'devkit_project_session=' + atTarget.token;
  const calls = [];
  // Exercise the actual share transport with an in-memory exchange only. No listening socket or SSH connection.
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const endpoint = new URL(url);
    assert.equal(endpoint.origin, origin);
    assert.equal(options.headers.Origin, origin);
    assert.equal(options.redirect, 'error');
    const route = endpoint.pathname;
    calls.push(route);
    if (route === '/api/sharing/login') {
      assert.deepEqual(JSON.parse(options.body), { password: 'test-passphrase' });
      return Response.json(
        { visitor: '', services: atTarget.settings.services },
        { headers: { 'Set-Cookie': cookie + '; HttpOnly' + (protocol === 'https:' ? '; Secure' : '') } },
      );
    }
    assert.equal(options.headers.Cookie, cookie);
    if (route === '/api/sharing/logout') return Response.json({});
    const payload = JSON.parse(options.body);
    assert.equal(payload.scope, 'local');
    assert.equal(payload.id, remote.id);
    assert.equal(payload.scopeAccess.deployOwner, undefined);
    try {
      return Response.json(await target.request('nginx', route.split('/').at(-1), payload, atTarget));
    } catch (e) {
      return Response.json({ error: e.message }, { status: e.status || 400 });
    }
  });
  try {
    const profile = { name: 'test', mode: 'share', modules: { nginx: true }, password: 'test-passphrase' };
    const [host] = await lan.hostRequest('save', { ...profile, address: origin });
    const localResult = await lan.request(local.manager, 'nginx', 'dist-targets', { id: local.id });
    assert.equal(localResult.owner, true);
    const throughGateway = (action, data = {}) =>
      gateway.request(
        'nginx',
        'dist-' + action,
        {
          id: host.id + ':' + remote.id,
          revision: remote.revision,
          directory: remote.directory,
          ...data,
        },
        atGateway,
      );
    atGateway.settings.services.nginx.deploy = false;
    await assert.rejects(throughGateway('targets', { scopeAccess: fullAccess }), { status: 403 });
    assert.equal(calls.length, 0);
    atGateway.settings.services.nginx.deploy = true;
    const targetNginx = atTarget.settings.services.nginx;
    targetNginx.control = false;
    await assert.rejects(throughGateway('targets'), { status: 403 });
    targetNginx.control = true;
    await assert.rejects(throughGateway('grant', { deployOwner: true }), { status: 403 });
    await assert.rejects(throughGateway('plan', { files }), { status: 403 });
    atTarget.settings.remoteAdmin = true;
    assert.deepEqual((await throughGateway('targets', { remoteAdmin: true, passwordRemoteAdmin: true })).targets, []);
    atGateway.settings.remoteAdmin = 'true';
    assert.deepEqual((await throughGateway('targets')).targets, []);
    atGateway.settings.remoteAdmin = true;
    const elevated = await throughGateway('targets');
    assert.equal(elevated.remoteAdmin, true);
    assert.equal(elevated.targets[0].directory, remote.directory);
    assert.deepEqual(elevated.grants, []);
    const preview = await throughGateway('plan', { files });
    await throughGateway('cancel', { token: preview.token });
    await assert.rejects(throughGateway('grant'), { status: 403 });
    atTarget.settings.remoteAdmin = 'true';
    assert.deepEqual((await throughGateway('targets')).targets, []);
    atTarget.settings.remoteAdmin = false;
    assert.deepEqual((await throughGateway('targets')).targets, []);
    atGateway.settings.remoteAdmin = false;
    await remote.call('grant');
    const scan = await throughGateway('targets');
    assert.equal(scan.owner, false);
    assert.deepEqual(scan.grants, [remote.directory]);
    assert.deepEqual(
      scan.targets.map((t) => t.directory),
      [remote.directory],
    );
    const request = await upload(throughGateway);
    const receipt = await throughGateway('commit', request);
    assert.equal(receipt.operator, '授权访客');
    assert.equal(await readFile(remote.home, 'utf8'), 'new0');
    assert.equal(await readFile(local.home, 'utf8'), 'original');
    assert.equal((await throughGateway('history'))[0].location, undefined);
    await assert.rejects(throughGateway('delete', { backup: receipt.id }), { status: 403 });
    const { token, plan } = await throughGateway('rollback', { backup: receipt.id });
    await throughGateway('commit', { token, plan, confirm: true });
    assert.equal(await readFile(remote.home, 'utf8'), 'original');
    assert.equal(calls.filter((name) => name === '/api/nginx/dist-commit').length, 2);
  } finally {
    gateway.close();
    lan.close();
    target.close();
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test('dist directory revocation invalidates an open visitor upload and frees its reservation', async (t) => {
  const { call, home } = await fixture(t);
  await call('grant');
  const { token } = await call('plan', { files }, all);
  await call('revoke');
  await assert.rejects(call('list', { token }, all), /过期|撤销/);
  await assert.rejects(
    call('chunk', { token, chunks: [{ name: 'index.html', offset: 0, data: 'bmV3MA==' }] }, all),
    /过期|撤销/,
  );
  const next = await call('plan', { files });
  await call('cancel', { token: next.token });
  assert.equal(await readFile(home, 'utf8'), 'original');
});

test('dist replaced directory invalidates both remembered site and active grant', async (t) => {
  const { call, directory } = await fixture(t);
  await call('grant');
  await call('commit', { ...(await upload(call)), remember: true });
  await rename(directory, directory + '-previous');
  await mkdir(directory);
  const scan = await call('targets');
  assert.equal(scan.stale, true);
  assert.equal(scan.directory, '');
  assert.deepEqual(scan.revoked, [directory]);
  assert.deepEqual((await call('targets', {}, all)).targets, []);
  await assert.rejects(call('plan', { files }, all), { status: 403 });
});

test('dist host rejects out-of-order or corrupted chunks without changing the online page', async (t) => {
  const { call, home } = await fixture(t);
  const { token, plan, takeover } = await call('plan', { files: [files[0]] });
  const chunk = (offset, text) =>
    call('chunk', { token, chunks: [{ name: 'index.html', offset, data: Buffer.from(text).toString('base64') }] });
  await assert.rejects(chunk(2, 'w0'), /偏移/);
  assert.equal((await chunk(0, 'ne')).received, 2);
  await assert.rejects(chunk(0, 'ne'), /偏移/);
  await assert.rejects(chunk(2, 'w1'), /校验/);
  await assert.rejects(call('commit', { token, plan, confirm: true, takeover }), /校验/);
  assert.equal(await readFile(home, 'utf8'), 'original');
  assert.equal((await call('targets')).pending, undefined);
  assert.deepEqual(await call('history'), []);
});

test('administrator can deploy and roll back an ungranted site without exposing it to visitors', async t => {
  const { call, directory, home } = await fixture(t);
  const direct = (action, payload) => call(action, payload, { ...all, remoteAdmin: true });
  const scan = await direct('targets');
  assert.deepEqual(scan.grants, []);
  assert.equal(scan.remoteAdmin, true);
  assert.equal(scan.targets[0].directory, directory);
  await assert.rejects(direct('grant'), { status: 403 });
  await assert.rejects(direct('plan', { files, directory: path.parse(directory).root }));
  await direct('commit', await upload(direct));
  assert.equal(await readFile(home, 'utf8'), 'new0');
  const [latest] = await direct('history');
  assert.equal((await call('targets', {}, all)).targets.length, 0);
  await assert.rejects(call('history', { remoteAdmin: true }, all), { status: 403 });
  const plan = await direct('rollback', { backup: latest.id });
  await direct('commit', { token: plan.token, plan: plan.plan, confirm: true, takeover: plan.takeover });
  assert.equal(await readFile(home, 'utf8'), 'original');
});
