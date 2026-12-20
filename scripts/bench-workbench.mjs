// Node 24, after npm run build: node --expose-gc scripts/bench-workbench.mjs
// Pure data paths, not Electron frame timings. The old HTTP helper comes from
// the pre-change commit. Other controls use the same fixtures and dependencies.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { EditorState, Transaction } from '@codemirror/state';
import { undoDepth } from '@codemirror/commands';
import { basicSetup } from 'codemirror';
import { createRequestReader, withHttpBody } from '../src/http-builder.ts';
import { replaceEditorText } from '../src/editor-sync.ts';
import { createRecipeExecutor } from '../src/recipe-worker.ts';
import { indexResultTable, filterResultRows, sortResultRows } from '../src/analysis/result-table.ts';
import { reportPreview } from '../src/analysis/report-preview.ts';
import { parseCsv } from '../src/practical.ts';
import { createMonitorManager } from '../server/monitor-manager.mjs';

const base = '178e99233d5d6121946c05edabf54a58223493dd';
function oldModule(file) {
  const code = execFileSync('git', ['show', base + ':src/' + file + '.ts'], { cwd: import.meta.dirname, encoding: 'utf8' });
  return stripTypeScriptTypes(code);
}
const moduleURL = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const fieldsURL = moduleURL(oldModule('result-model'));
const { jsonObjectFields } = await import(fieldsURL);
const previous = await import(moduleURL(oldModule('http-builder').replace('./result-model', fieldsURL)));
const round = value => +value.toFixed(3);
const median = times => round(times.sort((a, b) => a - b)[Math.floor(times.length / 2)]);

function bodyEdit(count, reuse) {
  const rows = Array.from({ length: count }, (_, id) => ({ id, name: 'something', desc: 'example', count: 20 }));
  const read = createRequestReader(true);
  let config = JSON.stringify({ url: 'http://localhost', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: rows });
  const times = [];
  for (let i = 0; i < 14; i++) {
    rows[0].count++;
    const body = JSON.stringify(rows);
    const start = performance.now();
    if (reuse) {
      config = withHttpBody(read(config), body, 'json');
      const synced = read(config);
      assert.equal(read(config), synced);
    } else {
      config = previous.withHttpBody(config, body, 'json');
      // Header synchronization followed by a single render of the old form.
      jsonObjectFields(jsonObjectFields(config).get('headers').raw);
      const fields = jsonObjectFields(config);
      for (const header of jsonObjectFields(fields.get('headers').raw).values()) JSON.parse(header.raw);
      JSON.parse(config);
    }
    if (i >= 3) times.push(performance.now() - start);
    assert.deepEqual(JSON.parse(config).body, rows);
  }
  return median(times);
}

function logHistory(outputOnly) {
  const log = i => Array.from({ length: 2000 }, (_, j) => ('2026 access ' + i + ' ' + j).padEnd(255, 'a')).join('\n');
  let state = EditorState.create({ doc: log(0), extensions: [basicSetup, EditorState.readOnly.of(true)] });
  global.gc();
  const initial = process.memoryUsage().heapUsed;
  for (let i = 1; i <= 100; i++) {
    state = state.update(replaceEditorText(state.doc.length, log(i), outputOnly), { annotations: Transaction.time.of(i * 2000) }).state;
  }
  global.gc();
  return { undo: undoDepth(state), heapDeltaMiB: round((process.memoryUsage().heapUsed - initial) / 1048576) };
}

async function recipes() {
  const assets = new URL('../dist/assets/', import.meta.url);
  const files = (await readdir(assets)).filter(name => /^tool\.worker-.*\.js$/.test(name));
  assert.equal(files.length, 1, 'Run npm run build to generate the current tool worker');
  const workerURL = new URL(files[0], assets).href;
  const bootstrap = `
    const {parentPort} = require('node:worker_threads');
    globalThis.self = { postMessage: data => parentPort.postMessage(data) };
    import(${JSON.stringify(workerURL)}).then(() => parentPort.on('message', data => self.onmessage({ data })));
  `;
  let created = 0;
  function create() {
    created++;
    const worker = new Worker(bootstrap, { eval: true });
    worker.on('message', data => worker.onmessage?.({ data }));
    worker.on('error', error => worker.onerror?.(error));
    return worker;
  }
  const step = { tool: 'json', options: { mode: 'format', indent: '2' } };
  const results = [];
  for (const reuse of [false, true]) {
    const times = [];
    for (let trial = 0; trial < 3; trial++) {
      created = 0;
      const start = performance.now();
      const run = createRecipeExecutor(create);
      try {
        for (let i = 0; i < 30; i++) {
          const current = reuse ? run : createRecipeExecutor(create);
          const output = await current.execute(step, '{"id":1}');
          assert.equal(JSON.parse(output).id, 1);
          if (!reuse) current.close();
        }
      } finally { run.close(); }
      times.push(performance.now() - start);
    }
    results.push({ workers: created, medianMs: median(times) });
  }
  return results;
}

async function monitorResponse(compact) {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-workbench-'));
  const now = 1_800_000_000_000;
  const monitors = Array.from({ length: 99 }, (_, i) => ({ id: 'm-' + i, name: 'Monitor ' + i, type: 'tcp', host: 'localhost', port: 80, enabled: true }));
  const samples = Array.from({ length: 1440 }, (_, i) => ({ at: new Date(now - (1440 - i) * 60000).toISOString(), ok: true, elapsed: 1 }));
  const runtime = Object.fromEntries(monitors.map(({ id }) => [id, { state: 'up', streak: 0, samples, incidents: [] }]));
  const host = { id: 'fixture', name: 'Local', address: '127.0.0.1', port: 80 };
  let manager;
  try {
    await mkdir(path.join(root, 'monitor'));
    await writeFile(path.join(root, 'monitor/monitors.json'), JSON.stringify({ schemaVersion: 1, revision: 0, monitors, runtime, notifications: [] }));
    manager = await createMonitorManager(root, { auto: false, now: () => now, lan: () => ({ monitorTargets: () => [host] }) });
    const result = await manager.request('upsert', {
      compact, revision: 0, monitor: { id: 'lan-fixture', name: host.name, type: 'tcp', enabled: true, source: { type: 'lan', id: host.id } },
    });
    assert.equal(result.monitors.length, 100);
    assert.equal(result.monitors[0].sampleCount, 1440);
    return { bytes: Buffer.byteLength(JSON.stringify(result)), samples: result.monitors.reduce((n, item) => n + item.samples.length, 0) };
  } finally {
    await manager?.close();
    await rm(root, { recursive: true, force: true });
  }
}

// The preview starts after the file reader has produced the complete CSV.
// Keep one final parse reachable until after the second collection.
function parseReport(text, bounded) {
  const run = () => parseCsv(bounded ? reportPreview(text).text : text, ',', true, Number.MAX_SAFE_INTEGER);
  const count = bounded ? 501 : 100000;
  const times = [];
  for (let i = 0; i < 6; i++) {
    const start = performance.now();
    const rows = run();
    if (i) times.push(performance.now() - start);
    assert.equal(rows.length, count);
  }
  global.gc();
  const start = process.memoryUsage().heapUsed;
  const retained = run();
  global.gc();
  const heapMiB = round((process.memoryUsage().heapUsed - start) / 1048576);
  assert.equal(retained.at(-1)[0], String(count - 1));
  return { medianMs: median(times), rows: count, heapMiB };
}
function previewComparison() {
  const csv = Array.from({length: 100000}, (_, i) => i ?
    [i, 'east', 'order-' + i, 10, i * 15, '2026-12-20', 'fulfilled', 'retail', 'CN', 'shop-' + i % 10].join(',') :
    'id,region,order,count,amount,day,status,team,country,store').join('\r\n');
  console.log('File result preview', { chars: csv.length, before: parseReport(csv, false), after: parseReport(csv, true) });
}

function pageAfterSort(reuse) {
  const records = [['id'], ...Array.from({ length: 40000 }, (_, i) => [String(i * 13331 % 40009)])];
  const order = () => sortResultRows(filterResultRows(indexResultTable(records, 30), '', ''), { column: 0, descending: false });
  const sorted = order();
  const times = [];
  for (let i = 0; i < 14; i++) {
    const start = i * 50;
    const time = performance.now();
    const page = (reuse ? sorted : order()).slice(start, start + 50);
    if (i >= 3) times.push((performance.now() - time) * 1000);
    assert.deepEqual(page, sorted.slice(start, start + 50));
  }
  return median(times);
}

assert(global.gc, 'Run node --expose-gc scripts/bench-workbench.mjs');
console.log({ base, node: process.version, platform: process.platform, arch: process.arch });
for (const rows of [1000, 5000, 15000]) console.log('HTTP body median ms', { rows, before: bodyEdit(rows, false), after: bodyEdit(rows, true) });
console.log('Log history', { before: logHistory(false), after: logHistory(true) });
const [before, after] = await recipes();
console.log('Recipe steps on Node workers', { before, after });
console.log('LAN monitor upsert', { before: await monitorResponse(false), after: await monitorResponse(true) });
console.log('Result table next page median µs', { before: pageAfterSort(false), after: pageAfterSort(true) });
previewComparison();
