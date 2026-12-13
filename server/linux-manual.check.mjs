import { fixture as serviceFixture, serviceTest } from '../scripts/service-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const { createKnowledgeBase } = await serviceFixture('documents');

serviceTest('manual is read-only, reloads by revision and never replaces personal or edited chapters', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-manual-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'manual.json');
  let revision = '';
  const plugins = {
    current: id => id === 'linux-manual' && revision && { sha256: revision },
    withPlugin: (_id, fn) => fn(),
    file: () => file,
  };
  const pages = ['one', 'two', 'three'].map(name => ({
    id: 'linux-' + name, title: name, body: 'example-' + name,
  }));
  const updated = '2026-11-25T04:08:33.000Z';
  await writeFile(file, JSON.stringify({ updated, pages }));
  const docs = await createKnowledgeBase(root, 'dev-docs', plugins);
  const user = await docs.request('create', { title: '工作手册', body: '草稿', folder: 'Linux 命令大全' });
  assert.deepEqual(await docs.request('list'), [user]);
  assert.equal((await docs.request('library')).manual, undefined);
  revision = 'a';
  const library = await docs.request('library');
  assert.deepEqual(library.manual.ids, pages.map(p => p.id));
  assert.deepEqual(library.folders, ['Linux 命令大全']);
  await assert.rejects(docs.request('save', library.pages[1]), { status: 404 });
  await docs.request('create-folder', { folder: '开发' });
  const config = path.join(root, 'planning', 'dev-docs.json');
  assert.ok(!(await readFile(config, 'utf8')).includes('example-one'));
  revision = 'b';
  await writeFile(file, 'broken');
  assert.deepEqual((await docs.request('library')).pages, [user]);
  await writeFile(file, JSON.stringify({ updated, pages }));
  assert.equal((await docs.request('list')).length, 4);
  await docs.close();

  const old = library.pages.slice(1).map(page => ({ ...page, history: [] }));
  const edited = { ...old[1], revision: 2, body: '自己的用法', history: [old[1]] };
  await writeFile(config, JSON.stringify({ version: 2, pages: [old[0], edited, { ...user, history: [] }] }));
  const upgraded = await createKnowledgeBase(root, 'dev-docs', plugins);
  assert.deepEqual((await upgraded.request('library')).manual.ids, ['linux-one']);
  revision = '';
  assert.deepEqual((await upgraded.request('list')).map(p => p.body), ['自己的用法', '草稿']);
  assert.equal((await upgraded.request('history', edited))[0].body, 'example-two');
  await upgraded.request('create-folder', { folder: '归档' });
  await upgraded.close();
  revision = 'c';
  const reopened = await createKnowledgeBase(root, 'dev-docs', plugins);
  assert.deepEqual((await reopened.request('library')).manual.ids, ['linux-one']);
  await reopened.close();
});
