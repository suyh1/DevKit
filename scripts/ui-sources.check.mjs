import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, cp, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareUI } from './ui-sources.mjs';

test('rebuilds local adaptations from verified files offline and rejects upstream drift', async t => {
  const folder = await mkdtemp(resolve(tmpdir(), 'devkit-verified-ui-'));
  t.after(() => rm(folder, {recursive: true, force:true}));
  const cache = resolve(folder, 'cache');
  await cp(resolve('build/ui-sources/cache'), cache, {recursive:true});
  const offline = () => { throw Error('unexpected network request'); };
  await prepareUI(folder, offline);
  const file = resolve(folder, 'animated-background.tsx');
  const verified = await readFile(file, 'utf8');
  assert.match(verified, /motion\.span/);
  await writeFile(file, 'modified');
  await prepareUI(folder, offline);
  assert.equal(await readFile(file, 'utf8'), verified);
  for (const key of await readdir(cache)) {
    if (/^[a-f0-9]{64}$/.test(key)) await writeFile(resolve(cache, key), 'corrupt');
  }
  await assert.rejects(prepareUI(folder, async () => ({
    ok:true,
    json:async () => ({files:[{path:'animated-background.tsx', content:'unknown'}]}),
  })), /UI source changed/);
  assert.equal(await readFile(file, 'utf8'), verified);
});
