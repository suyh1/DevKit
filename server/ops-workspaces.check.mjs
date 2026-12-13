import { fixtureSharing, fixture as serviceFixture, serviceTest, createOpsHub } from '../scripts/service-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
const { createDbWorkbench, isReadOnlySql } = await serviceFixture('db-workbench');
const { createContainersManager } = await serviceFixture('containers');
const { createCronManager, computeNextRuns } = await serviceFixture('cron-jobs');

import { decodeShellOutput } from './shell-output.mjs';
import { sharingServices } from '../shared/sharing.mjs';

serviceTest('db-workbench handles SQLite read-only guard and Redis RESP client', async () => {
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
    const details = await mgr.request('table-details', { id, table: 'items' });
    assert.deepEqual(details.columns.map(column => column[0]), ['id', 'name']);
    await assert.rejects(() => mgr.request('table-details', { id, table: 'items' }, { query: false }), /未授予/);
    const query = await mgr.request('query', { id, sql: 'SELECT * FROM items ORDER BY id' });
    assert.equal(query.rows.length, 2);
    // Regression: REPLACE() function and write keywords inside string literals stay read-only
    assert.equal(isReadOnlySql("SELECT REPLACE(name, 'a', 'A') FROM items WHERE name <> 'DELETE;DROP'"), true);
    assert.equal(isReadOnlySql("PRAGMA table_info('items')"), true);
    assert.equal(isReadOnlySql("PRAGMA writable_schema = ON"), false);
    const fnQuery = await mgr.request('query', { id, sql: "SELECT REPLACE(name, 'a', 'A') AS v FROM items ORDER BY id" });
    assert.equal(fnQuery.rows[0][0], 'AlphA');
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

serviceTest('containers-manager registers Compose projects and writes backups safely', async () => {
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
    const changed = await mgr.request('save-compose', { id, original: loaded.content, content: 'services: {}\n' });
    assert.ok(changed.backupPath);
    await assert.rejects(() => mgr.request('restore-compose', { id }, { edit: false }), /未授予/);
    await assert.rejects(() => mgr.request('save-compose', { id, original: loaded.content, content: 'outdated' }), /已在其他位置修改/);
    const restored = await mgr.request('restore-compose', { id, original: changed.content });
    assert.equal(restored.content, loaded.content);
    // Regression: path traversal & absolute file rejected; explicit new file does not overwrite existing compose.yml
    await assert.rejects(() => mgr.request('save-project', { name: 'BadAbs', directory: composeDir, file: path.join(dir, 'outside.yml') }), /绝对路径/);
    await assert.rejects(() => mgr.request('save-project', { name: 'BadRel', directory: composeDir, file: '../escape.yml' }), /超出项目目录/);
    const prod = await mgr.request('save-project', { name: 'Prod', directory: composeDir, file: 'compose.prod.yml' });
    const prodId = prod.projects[0].id;
    await mgr.request('save-compose', { id: prodId, content: 'services:\n  api:\n    image: node:24\n' });
    assert.match((await mgr.request('read-compose', { id })).content, /nginx:alpine/);
    assert.match((await mgr.request('read-compose', { id: prodId })).content, /node:24/);
    await mgr.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

serviceTest('cron-manager validates Cron schedule, previews next runs, and runs cross-platform command', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devkit-cron-'));
  try {
    const mgr = await createCronManager(dir);
    const prev = await mgr.request('preview', { schedule: '*/15 * * * *' });
    assert.equal(prev.nextRuns.length, 6);
    const saved = await mgr.request('upsert', { name: '输出检查', schedule: '0 * * * *', command: 'echo "devkit-cron-ok 中文任务"', enabled: false });
    const id = saved.jobs[0].id;
    const run = await mgr.request('run-now', { id });
    assert.equal(run.record.status, 'success');
    assert.match(run.record.output, /devkit-cron-ok 中文任务/);
    assert.equal(run.record.output.includes('\uFFFD'), false);
    const snippets = await mgr.request('snippet', { id });
    assert.match(snippets.linuxCron, /devkit-cron-ok/);
    assert.match(snippets.windowsSchtasks, /schtasks/);
    assert.match(snippets.macosLaunchd, /StartCalendarInterval/);
    const weekly = await mgr.request('upsert', { name: 'weekday', schedule: '30 9 * * 1-5', command: 'echo ok', enabled: false });
    const weeklySnippet = await mgr.request('snippet', { id: weekly.jobs[0].id });
    assert.match(weeklySnippet.windowsSchtasks, /WEEKLY \/D MON,TUE,WED,THU,FRI \/ST 09:30/);
    assert.equal((weeklySnippet.macosLaunchd.match(/<key>Weekday<\/key>/g) || []).length, 5);
    assert.match(weeklySnippet.systemdTimer, /\[Timer\]\nOnCalendar=Mon,Tue,Wed,Thu,Fri \*-\*-\* 09:30:00/);
    assert.match(weeklySnippet.systemdService, /ExecStart=\/bin\/sh/);
    const seconds = await mgr.request('upsert', { name: 'seconds', schedule: '0,30 * * * * *', timezone: 'UTC', command: 'echo ok', enabled: false });
    const secondsSnippet = await mgr.request('snippet', { id: seconds.jobs[0].id });
    assert.match(secondsSnippet.systemdTimer, /00,30 UTC/);
    assert.match(secondsSnippet.linuxCron, /秒级触发/);
    assert.doesNotMatch(secondsSnippet.windowsSchtasks, /\/Create/);
    // Regression: XML escaping in macOS plist + exact next run across day/month boundary
    const xmlJob = await mgr.request('upsert', { name: 'xml', schedule: '15 0 * * 1', command: 'echo a && echo b > out.log', enabled: false });
    const xmlSnip = await mgr.request('snippet', { id: xmlJob.jobs[0].id });
    assert.match(xmlSnip.macosLaunchd, /&amp;&amp;/);
    assert.match(xmlSnip.macosLaunchd, /&gt;/);
    // Sunday 2026-12-06T20:39:00Z -> next "15 0 * * 1" must be Monday 2026-12-07T00:15:00Z (not skipped!)
    const nextMon = computeNextRuns('15 0 * * 1', 'UTC', 1, Date.parse('2026-12-06T20:39:00Z'));
    assert.equal(nextMon[0], '2026-12-07T00:15:00.000Z');
    // Dec 7 20:39Z -> next "0 8 1 1 *" must be Jan 1 2027 08:00Z (not skipped!)
    const nextJan = computeNextRuns('0 8 1 1 *', 'UTC', 1, Date.parse('2026-12-07T20:39:00Z'));
    assert.equal(nextJan[0], '2027-01-01T08:00:00.000Z');
    // Disabling an enabled job via upsert requires control permission
    await mgr.request('toggle', { id });
    await assert.rejects(() => mgr.request('upsert', { id, name: '输出检查', schedule: '0 * * * *', command: 'echo devkit-cron-ok', enabled: false }, { edit: true, control: false }), /运行控制权限/);
    await mgr.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

serviceTest('ops-hub covers env-vault masking/reveal, runbooks execution, audit-release, and net-diag', async () => {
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
    // Regression: env-vault revisions view & restore
    const revs = await hub.request('env-vault', 'revisions', { id: setId });
    assert.equal(revs.revisions.length, 1);
    assert.equal(revs.revisions[0].entries[1].value, '••••••••');
    const restored = await hub.request('env-vault', 'restore-revision', { id: setId, version: revs.version, revisionId: revs.revisions[0].id });
    assert.equal(restored.sets[0].entries.length, 2);

    // Runbooks
    const rb = await hub.request('runbooks', 'upsert', {
      name: '回显测试', category: '排障', risk: 'low', template: 'echo "检查服务 {{who}} 端口 {{port}}"',
      params: [
        { name: 'who', label: '对象', defaultValue: 'devkit' },
        { name: 'port', label: '端口', defaultValue: '80' },
      ],
    });
    await assert.rejects(() => hub.request('runbooks', 'run', { id: rb.items[0].id, values: {} }), /缺少必填参数/);
    const rbRun = await hub.request('runbooks', 'run', { id: rb.items[0].id, values: { who: '1', port: '80' } });
    assert.equal(rbRun.exitCode, 0);
    assert.match(rbRun.output, /检查服务 1 端口 80/);
    assert.equal(rbRun.output.includes('\uFFFD'), false);
    const argument = "中国 路径 & #1; $name '";
    const literalRun = await hub.request('runbooks', 'run', { id: rb.items[0].id, values: { who: argument, port: '80' } }, { access: { run: true } });
    assert.equal(literalRun.exitCode, 0);
    assert.equal(literalRun.output, '检查服务 ' + argument + ' 端口 80');
    const waiting = await hub.request('runbooks', 'upsert', {
      name: '停止测试', template: process.platform === 'win32' ? 'Start-Sleep -Seconds 8' : 'sleep 8',
    });
    const runId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const running = hub.request('runbooks', 'run', { id: waiting.items[0].id, runId }, { session: 'first' });
    await assert.rejects(() => hub.request('runbooks', 'cancel-run', { runId }, { session: 'other' }), /找不到当前会话/);
    await hub.request('runbooks', 'cancel-run', { runId }, { session: 'first' });
    assert.equal((await running).cancelled, true);

    // Shell output decoder: split UTF-8 chunks + mixed UTF-8/GB18030 lines on Windows
    const utf8Bytes = Buffer.from('检查服务 1 端口 80', 'utf8');
    assert.equal(decodeShellOutput([utf8Bytes.subarray(0, 4), utf8Bytes.subarray(4)], 'win32'), '检查服务 1 端口 80');
    // GBK bytes for "中文" = d6 d0 ce c4
    const mixed = Buffer.concat([Buffer.from('UTF8行：正常\n', 'utf8'), Buffer.from([0xd6, 0xd0, 0xce, 0xc4])]);
    assert.equal(decodeShellOutput(mixed, 'win32'), 'UTF8行：正常\n中文');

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
    const allServices = sharingServices({},fixtureSharing);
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
