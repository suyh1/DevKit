import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { fileDigest } from '../file-digest';
import { analyzeFile } from './file-analysis';
import { logAnalyze } from './dev-tools-extra';
import { jsonLogFile, jsonLogText } from '../wasm/reports';

it('reads composite WITHOUT ROWID keys in table column order, with exact integers and quoted names', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'devkit-sqlite-rust-'));
  try {
    const file = path.join(folder, 'db.sqlite');
    const db = new DatabaseSync(file);
    try {
      db.exec(`CREATE TABLE "items""log"(value TEXT, b TEXT, a INTEGER, PRIMARY KEY(a,b)) WITHOUT ROWID;
        INSERT INTO "items""log" VALUES ('first','中',9007199254740993),('second','文',9007199254740994);`);
    } finally { db.close(); }
    const report = await analyzeFile('sqlite-inspect', new File([new Uint8Array(readFileSync(file))], 'db.sqlite'), { query: 'second' });
    expect(report.choices).toEqual(['items"log']);
    expect(report.summary).toContain('共 2 行（筛选命中 1 行）');
    expect(report.data).toBe('value,b,a\r\nsecond,文,9007199254740994');
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

it('reads the last page of a checkpointed WAL database beyond the former row cap', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'devkit-wal-'));
  try {
    const file = path.join(folder, 'wal.db');
    const db = new DatabaseSync(file);
    try {
      db.exec(`PRAGMA journal_mode=WAL;
        CREATE TABLE nums(n INTEGER PRIMARY KEY);
        WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<50002)
        INSERT INTO nums SELECT n FROM seq;`);
    } finally { db.close(); }
    const report = await analyzeFile('sqlite-inspect', new File([new Uint8Array(readFileSync(file))], 'wal.db'), { offset: '50000' });
    expect(report.summary).toContain('WAL 模式');
    expect(report.summary).toContain('共 50002 行');
    expect(report.data).toBe('n\r\n50001\r\n50002');
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

it('preserves digest progress, cancellation and independent concurrent hashes', async () => {
  const bytes = new Uint8Array(1024 * 1024 + 7).fill(97);
  const file = new Blob([bytes]);
  const seen: number[] = [];
  const [large, empty] = await Promise.all([fileDigest(file, n => seen.push(n)), fileDigest(new Blob())]);
  expect(seen).toEqual([1024 * 1024, bytes.length]);
  expect(large).toBe(createHash('sha256').update(bytes).digest('hex'));
  expect(empty).toBe(createHash('sha256').digest('hex'));
  let stop = false;
  await expect(fileDigest(file, () => { stop = true; }, () => stop)).rejects.toThrow('已暂停');
});

it('matches path groups, escaped CSV and mixed-format fallback across chunk boundaries', async () => {
  const first = JSON.stringify({ method: 'GET', path: '/条目/1', status: 201, latencyMs: 1.125, level:'INFO', msg:'文'.repeat(27000) });
  const text = [first, '{"method":"GET","path":"/条目/2","statusCode":500,"durationMs":"0.5"}',
    '{"method":"POST","path":"/f7c0944c-8d1e-4df7-a3dc-0c1e13ea1c05","status":200}',
    '{"msg":"a,b","severity":"error"}'].join('\r\n');
  const options = { format:'auto', view:'paths' };
  const expected = logAnalyze(text, options);
  expect(jsonLogText(text)).toBe(expected);
  expect(await jsonLogFile(new Blob([text]))).toBe(expected);
  const mixed = text+'\n2026-01-01 12:00:00 WARN slow operation';
  const report = await analyzeFile('log-analyze', new File([mixed], 'mixed.log'), options);
  expect(report.data).toBe(logAnalyze(mixed, options));
});

it('matches JS logAnalyze on non-finite status strings and half-below-epsilon latency rounding', async () => {
  const options = { format: 'auto', view: 'paths' };
  for (const line of [
    JSON.stringify({ method: 'GET', path: '/health', status: 'inf', latencyMs: 5 }),
    JSON.stringify({ msg: 'ok', status: 'INF' }),
    JSON.stringify({ method: 'GET', path: '/a', status: 'infinity' }),
  ]) {
    expect(jsonLogText(line)).toBeUndefined();
    const report = await analyzeFile('log-analyze', new File([line], 'edge.jsonl'), options);
    expect(report.data).toBe(logAnalyze(line, options));
  }
  const epsLine = JSON.stringify({ method: 'GET', path: '/a', level: 'INFO', status: 200, latencyMs: 0.004999999999999999 });
  expect(jsonLogText(epsLine)).toBe(logAnalyze(epsLine, options));
  expect(await jsonLogFile(new Blob([epsLine]))).toBe(logAnalyze(epsLine, options));
});
