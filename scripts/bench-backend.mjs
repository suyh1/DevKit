// node --expose-gc scripts/bench-backend.mjs [path to another DevKit checkout]
// Uses disposable data, loop-free local requests and only its own process IDs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const source = path.resolve(process.argv[2] || path.join(import.meta.dirname, '..'));
const load = file => import(pathToFileURL(path.join(source, 'server', file + '.mjs')));
const { browseFileShare } = await load('file-share-browser');
const { createProjectStore } = await load('project-store');
const { createJarManager, jarPaths } = await load('jar-manager');
const { createNginxManager } = await load('nginx-manager');
const temp = await fs.realpath(tmpdir());
const root = await fs.mkdtemp(path.join(temp, 'devkit-backend-bench-'));
const elapsed = start => +(performance.now() - start).toFixed(2);

async function directoryPages(count) {
  const folder = path.join(root, 'files-' + count);
  await fs.mkdir(folder);
  const records = Array.from({length: count}, (_, i) => ({
    name: 'report-' + (i * 11317 % 100003) + '-release-assets.txt',
    isFile: () => true, isDirectory: () => false,
  }));
  const share = {name: 'reports', roots: [{path: folder, directory: true, label: 'root'}], signal: new AbortController().signal};
  const read = fs.readdir;
  let scans = 0;
  const ms = [];
  try {
    fs.readdir = async (dir, options) => {
      if (dir !== folder) return read(dir, options);
      scans++;
      return records;
    };
    syncBuiltinESMExports();
    for (const page of [1, 2, 3]) {
      const start = performance.now();
      let html;
      await browseFileShare(share, {
        request: {method: 'GET'}, response: {once() {}, setHeader() {}, end(value) { html = value; }},
        url: new URL('http://localhost/files/0/?page=' + page), base: '/files/', protectedRoot: path.join(root, 'private'),
      });
      ms.push(elapsed(start));
      assert.equal(html.match(/class="item-name"/g).length, 100);
    }
  } finally { fs.readdir = read; syncBuiltinESMExports(); }
  console.log({entries: count, scans, pageMs: ms});
}

async function projects() {
  const profiles = Array.from({length: 20}, (_, i) => ({
    id: 'env-' + i, name: 'test-' + i, description: '', variables: [{key: 'host', value: 'localhost'}],
    projects: Array.from({length: 200}, (_, j) => ({
      id: 'app-' + j, name: 'App ' + j, code: 'app-' + j, group: 'core', description: 'Demo project ' + j,
      url: 'http://{{host}}/api/v2/' + j + '/health', enabled: true, query: [],
    })),
  }));
  const store = await createProjectStore(root);
  try {
    const state = await store.get();
    for (let index = 0; index < 31; index++) {
      profiles[0].description = String(index);
      await store.save({ ...state, profiles }, state.revision + index);
    }
  } finally { await store.close(); }
}

async function openProjects() {
  global.gc?.();
  const before = process.memoryUsage().heapUsed;
  const start = performance.now();
  const store = await createProjectStore(root);
  try {
    const openMs = elapsed(start);
    const meta = await store.snapshots();
    global.gc?.();
    const heapMiB = global.gc && +((process.memoryUsage().heapUsed - before) / 1048576).toFixed(2);
    assert.equal(meta.length, 30);
    assert.equal(meta[29].projects, 4000);
    const read = performance.now();
    assert.equal((await store.snapshot(meta[29].id)).profiles[0].description, '0');
    console.log({openMs, heapMiB, oldestSnapshotMs: elapsed(read)});
  } finally { await store.close(); }
}

async function windowsStatuses() {
  if (process.platform !== 'win32') return;
  const children = [];
  const jar = await createJarManager(root, {supervised: false});
  const nginx = await createNginxManager(root, {detect: async () => ({found: true, executable: process.execPath})});
  try {
    for (let i = 0; i < 8; i++) {
      const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {windowsHide: true, stdio: 'ignore'});
      children.push(child);
      await once(child, 'spawn');
      const name = 'fixture-' + i, file = path.join(root, name + '.jar'), main = path.join(root, name + '.conf');
      await fs.writeFile(file, 'fixture');
      const result = await jar.request('upsert', {revision: i, instance: {name, jar: file, logMode: 'silent'}});
      await fs.writeFile(jarPaths(result.instances[i]).pidPath, String(child.pid));
      await fs.writeFile(main, 'pid ' + name + '.pid; events {}');
      await nginx.request('upsert', {revision: i, instance: {name, main, prefix: root, files: [], platform: 'win32'}});
    }
    for (const [service, manager] of Object.entries({jar, nginx})) {
      const statusMs = [];
      for (let i = 0; i < 3; i++) {
        const start = performance.now();
        const results = await manager.request('statuses');
        statusMs.push(elapsed(start));
        // Live test children have no matching service identity.
        assert.equal(results.length, children.length);
        assert.ok(results.every((row, i) => row.pid === children[i].pid && row.state === 'unknown'));
      }
      console.log({service, pids: children.length, statusMs});
    }
  } finally {
    for (const child of children) if (child.pid && child.exitCode === null) child.kill();
    await Promise.all([jar.close(), nginx.close()]);
  }
}

try {
  console.log({version: process.version, platform: process.platform, arch: process.arch, source});
  for (const count of [25_000, 25_001, 100_000]) await directoryPages(count);
  await projects();
  for (let i = 0; i < 3; i++) await openProjects();
  await windowsStatuses();
} finally {
  assert.equal(path.dirname(root), temp);
  assert.ok(path.basename(root).startsWith('devkit-backend-bench-'));
  await fs.rm(root, {recursive: true, force: true, maxRetries: 4});
}
