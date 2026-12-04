import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createDbWorkbench } from './db-workbench.mjs';
import { createContainersManager } from './containers-manager.mjs';
import { createCronManager } from './cron-manager.mjs';
import { createOpsHub } from './ops-hub.mjs';
import { sharingServices } from '../shared/sharing.mjs';

test('db-workbench handles SQLite read-only guard and Redis RESP client', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devkit-db-'));
  let redisServer;
  try {
    const dbFile = path.join(dir, 'test.sqlite');
    const sqlite = new DatabaseSync(dbFile);
    sqlite.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO items (name) VALUES (\'alpha\'), (\'beta\');');
    sqlite.close();

    const mgr = await createDbWorkbench(dir);
    const { connections } = await mgr.request('save-connection', { name: '本地库', engine: 'sqlite', filePath: dbFile, readOnly: true });
    const id = connections[0].id;
    const probe = await mgr.request('test', { id });
    assert.equal(probe.ok, true);
    const schema = await mgr.request('schema', { id });
    assert.equal(schema.tables[0].name, 'items');
    const query = await mgr.request('query', { id, sql: 'SELECT * FROM items ORDER BY id' });
    assert.equal(query.rows.length, 2);
    await assert.rejects(() => mgr.request('query', { id, sql: "DELETE FROM items" }, { edit: true, query: true, write: false }), /只读 SQL/);

    // Mock minimal Redis RESP server
    redisServer = net.createServer((sock) => {
      sock.on('data', (buf) => {
        const text = buf.toString('utf8');
        if (text.includes('PING')) sock.write('+PONG\r\n');
        if (text.includes('DBSIZE')) sock.write(':3\r\n');
      });
    });
    await new Promise((r) => redisServer.listen(0, '127.0.0.1', r));
    const port = redisServer.address().port;
    const saved = await mgr.request('save-connection', { name: 'Redis测试', engine: 'redis', host: '127.0.0.1', port });
    const redisId = saved.connections.find((c) => c.engine === 'redis').id;
    const rProbe = await mgr.request('test', { id: redisId });
    assert.equal(rProbe.ok, true);
    assert.match(rProbe.detail, /PONG/);
    await mgr.close();
  } finally {
    redisServer?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('containers-manager registers Compose projects and writes backups safely', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devkit-containers-'));
  try {
    const composeDir = path.join(dir, 'demo-stack');
    const mgr = await createContainersManager(dir);
    const state = await mgr.request('get');
    assert.equal(typeof state.runtime.available, 'boolean');
    const saved = await mgr.request('save-project', { name: 'Demo', directory: composeDir, file: 'compose.yml' });
    const id = saved.projects[0].id;
    await mgr.request('save-compose', { id, content: 'services:\n  web:\n    image: nginx:alpine\n' });
    const loaded = await mgr.request('read-compose', { id });
    assert.match(loaded.content, /nginx:alpine/);
    await mgr.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cron-manager validates Cron schedule, previews next runs, and runs cross-platform command', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devkit-cron-'));
  try {
    const mgr = await createCronManager(dir);
    const prev = await mgr.request('preview', { schedule: '*/15 * * * *' });
    assert.equal(prev.nextRuns.length, 6);
    const saved = await mgr.request('upsert', { name: '输出检查', schedule: '0 * * * *', command: 'echo devkit-cron-ok', enabled: false });
    const id = saved.jobs[0].id;
    const run = await mgr.request('run-now', { id });
    assert.equal(run.record.status, 'success');
    assert.match(run.record.output, /devkit-cron-ok/);
    const snippets = await mgr.request('snippet', { id });
    assert.match(snippets.linuxCron, /devkit-cron-ok/);
    assert.match(snippets.windowsSchtasks, /schtasks/);
    assert.match(snippets.macosLaunchd, /plist/);
    await mgr.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('ops-hub covers env-vault masking/reveal, runbooks execution, audit-release, and net-diag', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devkit-ops-'));
  try {
    const hostsPath = path.join(dir, 'fixture-hosts');
    await writeFile(hostsPath, '127.0.0.1 localhost\n');
    const hub = await createOpsHub(dir, { hostsPath });
    // Env Vault
    const createdEnv = await hub.request('env-vault', 'upsert', {
      name: '核心接口', project: 'Demo', env: 'prod',
      entries: [
        { key: 'PORT', value: '8080', secret: false },
        { key: 'DB_PASS', value: 'TopSecret123', secret: true },
      ],
    });
    const setId = createdEnv.sets[0].id;
    assert.equal(createdEnv.sets[0].entries[1].value, '••••••••');
    const hidden = createdEnv.sets[0].entries[1];
    await assert.rejects(() => hub.request('env-vault', 'upsert', {
      ...createdEnv.sets[0], entries: [{ ...hidden, key: 'RENAMED' }],
    }), /更名/);
    await assert.rejects(() => hub.request('env-vault', 'upsert', {
      ...createdEnv.sets[0], entries: [{ ...hidden, secret: false }],
    }, { access: { edit: true, reveal: false } }), /查看敏感值权限/);
    const revealed = await hub.request('env-vault', 'get', { reveal: true, setId }, { access: { edit: true, reveal: true } });
    assert.equal(revealed.sets[0].entries[1].value, 'TopSecret123');
    await assert.rejects(() => hub.request('env-vault', 'export', { id: setId, includeSecrets: true }, { access: { edit: false, reveal: false } }), /查看敏感值权限/);

    await hub.request('env-vault', 'upsert', {
      ...createdEnv.sets[0],
      entries: [...createdEnv.sets[0].entries, { key: 'SECOND_SECRET', value: 'another-value', secret: true }],
    });
    const scoped = await hub.request('env-vault', 'get', { reveal: true, setId, key: 'DB_PASS' });
    assert.equal(scoped.sets[0].entries[1].value, 'TopSecret123');
    assert.equal(scoped.sets[0].entries[2].masked, true);
    assert.equal('entries' in scoped.sets[0].revisions[0], false);
    const masked = await hub.request('env-vault', 'get', { reveal: true, setId, key: 'DB_PASS' }, { access: { reveal: false } });
    assert.equal(JSON.stringify(masked).includes('TopSecret123'), false);

    // Runbooks
    const rb = await hub.request('runbooks', 'upsert', {
      name: '回显测试', category: '排障', risk: 'low', template: 'echo hello-{{who}}',
      params: [{ name: 'who', label: '对象', defaultValue: 'devkit' }],
    });
    const rbRun = await hub.request('runbooks', 'run', { id: rb.items[0].id, values: { who: 'world' } });
    assert.equal(rbRun.exitCode, 0);
    assert.match(rbRun.output, /hello-world/);

    // Audit & Release
    const rel = await hub.request('audit-release', 'upsert', {
      title: 'v3.1.0 发版单', version: '3.1.0', status: 'ready',
      checklist: [{ label: '确认 Nginx 配置', module: 'nginx', done: true }],
    });
    assert.equal(rel.releases.length, 1);
    assert.ok(rel.audit.length >= 2);

    // Net-Diag
    const netState = await hub.request('net-diag', 'get');
    assert.ok(netState.hostsPath.length > 0);
    assert.ok(Array.isArray(netState.ports));
    const savedProfile = await hub.request('net-diag', 'save-profile', { name: '内网测试', enabled: true, content: '127.0.0.1 test.local' });
    assert.equal(savedProfile.profiles.length, 1);
    const preview = await hub.request('net-diag', 'preview-hosts', {});
    assert.equal(preview.current, await readFile(hostsPath, 'utf8'));
    assert.match(preview.merged, /test\.local/);
    assert.deepEqual(preview.names, ['内网测试']);
    await writeFile(hostsPath, preview.current + '# changed\n');
    await assert.rejects(() => hub.request('net-diag', 'apply-hosts', { expected: preview.merged, before: preview.current }), /重新预览/);
    const refreshed = await hub.request('net-diag', 'preview-hosts', {});
    await hub.request('net-diag', 'apply-hosts', { expected: refreshed.merged, before: refreshed.current });
    assert.equal(await readFile(hostsPath, 'utf8'), refreshed.merged);
    // Sharing services include all 7 new modules
    const allServices = sharingServices({});
    for (const id of ['db-workbench', 'containers', 'cron-jobs', 'env-vault', 'runbooks', 'audit-release', 'net-diag']) {
      assert.equal(allServices[id].enabled, false);
    }
    await hub.close();
    const rawAudit = await readFile(path.join(dir, 'ops-hub', 'ops-audit.jsonl'), 'utf8');
    assert.match(rawAudit, /env-vault\.upsert/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
