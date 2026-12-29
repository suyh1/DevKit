import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { jsonTree } from './result-model';
import { parseCsv } from './practical';

const encoder = new TextEncoder();
export const runLimit = 500;
export const caseLimit = 200;
export const fileLimit = 1024 * 1024;
export const fingerprint = (text: string) => bytesToHex(sha256(encoder.encode(text))).slice(0, 32);
export type CaseRow = { index: number; key: string; fields: [string, string][] };
export const singleCase: CaseRow = { index: 0, key: 'single', fields: [] };
export function parseCases(raw: string, format: 'csv' | 'json'): CaseRow[] {
  if (encoder.encode(raw).length > fileLimit) throw Error('数据文件超过 1 MiB。');
  const text = raw.replace(/^\uFEFF/, '');
  let names: string[], rows: unknown[][];
  if (format === 'csv') {
    [names, ...rows] = parseCsv(text, ',', false, caseLimit + 1);
    names = names.map(n => n.trim());
  } else {
    let data: unknown;
    try { data = JSON.parse(text); } catch { throw Error('请提供 JSON 对象数组。'); }
    if (!Array.isArray(data) || data.some(row => !row || typeof row !== 'object' || Array.isArray(row)))
      throw Error('JSON 的每个用例都应为对象。');
    const fields = jsonTree(text, { nodes: 14000, length: fileLimit });
    if (fields.children.some(({node}) => new Set(node.children.map(field => field.key)).size !== node.children.length))
      throw Error('同一用例中不能使用重复字段。');
    names = Object.keys(data[0] || {});
    rows = data.map((row, i) => {
      if (Object.keys(row).length !== names.length || names.some(k => !Object.hasOwn(row, k))) throw Error('第 ' + (i + 1) + ' 个用例的字段不一致。');
      return names.map(name => row[name]);
    });
  }
  if (!rows.length || rows.length > caseLimit) throw Error('请选择 1 至 200 个用例。');
  if (!names.length || names.length > 64 || new Set(names).size !== names.length ||
    names.some(name => !/^[A-Za-z_]\w{0,63}$/.test(name) || ['baseUrl', '__proto__', 'constructor', 'prototype'].includes(name)))
    throw Error('最多 64 列。字段名请使用不重复的变量名，不能覆盖 baseUrl。');
  const keys = new Set<string>();
  return rows.map((row, i) => {
    const index = i + 1;
    if (row.length !== names.length) throw Error('第 ' + index + ' 个用例的列数不一致。');
    const fields: CaseRow['fields'] = [];
    let key = 'row-' + index;
    row.forEach((v, col) => {
      if (v == null || !['string', 'boolean', 'number'].includes(typeof v) ||
          typeof v === 'number' && (!Number.isFinite(v) || Number.isInteger(v) && !Number.isSafeInteger(v)) || String(v).length > 8192)
        throw Error('第 ' + index + ' 个用例包含不支持的值。仅支持短文本、布尔值和有限数字。');
      if (names[col] === '_caseId') {
        if (!String(v).trim()) throw Error('用例编号不能为空。');
        key = fingerprint(String(v));
      } else fields.push([names[col], String(v)]);
    });
    if (keys.has(key)) throw Error('用例编号不能重复。');
    keys.add(key);
    return { index, key, fields };
  });
}

export const outcome = { pass: '通过', fail: '失败', skip: '跳过', pending: '未运行', cancelled: '已取消' };
export type ResultRow = { caseKey: string; step: string; rule: string; status: keyof typeof outcome; http?: number; ms: number };
export type Summary = { schema: 'devkit-regression-v1'; project: string; collection: string; environment: string; at: string; rows: ResultRow[] };
export function regressionTotals(rows: ResultRow[]) {
  const counts = { pass: 0, fail: 0, skip: 0, cancelled: 0, pending: 0 };
  for (const row of rows) counts[row.status]++;
  return counts;
}
export function regressionReceipt(rows: ResultRow[], sent: number, stopped: boolean) {
  const count = regressionTotals(rows);
  return (stopped ? '已停止。' : '运行完成。') +
    `${rows.length} 步中已请求 ${sent} 步 · 通过 ${count.pass} · 失败 ${count.fail} · 跳过 ${count.skip} · 已停止 ${count.cancelled} · 未运行步骤 ${count.pending} 个`;
}
export function summary(project: string, environment: string, rows: ResultRow[]): Summary {
  return { schema: 'devkit-regression-v1', project: fingerprint(project), collection: fingerprint('regression/' + project),
    environment: fingerprint(environment), at: new Date().toISOString(), rows };
}
const rowId = (row: ResultRow) => row.caseKey + ':' + row.step;
const validKey = (key: unknown) => typeof key === 'string' && /^[0-9a-f]{32}$/.test(key);
function readJSON(source: string) {
  if (encoder.encode(source).length > fileLimit) throw Error('报告超过 1 MiB。');
  try { return JSON.parse(source.replace(/^\uFEFF/, '')); } catch { throw Error('无法读取 JSON 摘要。'); }
}
export function parseSummary(source: string): Summary {
  return readV1(readJSON(source), false);
}

// Strict import rejects duplicates. Read-only comparison can quarantine
// duplicate keys on both sides without treating them as removals or recoveries.
function readV1(data: Summary, compare: boolean): Summary {
  if (data?.schema !== 'devkit-regression-v1' || !validKey(data.project) || !validKey(data.collection) ||
    !validKey(data.environment) || typeof data.at !== 'string' || !Number.isFinite(Date.parse(data.at)) ||
    !Array.isArray(data.rows) || data.rows.length > runLimit || !data.rows.length) throw Error('摘要版本或字段不正确。');
  const seen = new Set<string>();
  const rows = data.rows.map((row: ResultRow) => {
    if (!row || !(validKey(row.caseKey) || (typeof row.caseKey === 'string' && /^(single|row-[1-9]\d{0,2})$/.test(row.caseKey))) ||
      !validKey(row.step) || !validKey(row.rule) || typeof row.status !== 'string' || !Object.hasOwn(outcome, row.status) ||
      !Number.isSafeInteger(row.ms) || row.ms < 0 || (row.http !== undefined && (!Number.isInteger(row.http) || row.http < 100 || row.http > 599)) ||
      (!compare && seen.has(rowId(row)))) throw Error('摘要存在无效或重复的步骤。');
    seen.add(rowId(row));
    const { caseKey, step, rule, status, ms, http } = row;
    return { caseKey, step, rule, status, ms, http };
  });
  return { schema: data.schema, at: data.at, project: data.project, collection: data.collection, environment: data.environment, rows };
}

export type ReportPreview = { version: number; at?: string; total: number; run?: Summary };

export function inspectReport(source: string): ReportPreview {
  const data = readJSON(source);
  const match = typeof data?.schema === 'string' && /^devkit-regression-v(0|[1-9]\d{0,5})$/.exec(data.schema);
  if (!match || !Array.isArray(data.rows)) throw Error('请选择 DevKit 回归 JSON 摘要。');
  const version = Number(match[1]);
  if (version === 1) {
    const run = readV1(data, true);
    return { version, at: run.at, total: run.rows.length, run };
  }
  // Unknown schemas may include secrets. Only show verified aggregate metadata,
  // never raw fields, row statuses or inferred pass/fail values.
  const at = typeof data.at === 'string' && Number.isFinite(Date.parse(data.at))
    ? new Date(data.at).toISOString() : undefined;
  return { version, at, total: data.rows.length };
}

export function compareRuns(before: Summary, after: Summary) {
  if (before.project !== after.project || before.collection !== after.collection) throw Error('请选同一项目和集合的两份报告。');
  const keyed = (row: ResultRow) => !row.caseKey.startsWith('row-');
  const ambiguous = new Set<string>();
  const index = (rows: ResultRow[]) => {
    const unique = new Map<string, ResultRow>();
    for (const row of rows.filter(keyed)) {
      const id = rowId(row);
      if (unique.has(id)) ambiguous.add(id);
      unique.set(id, row);
    }
    return unique;
  };
  const left = index(before.rows), right = index(after.rows);
  const unmatched = [before.rows.filter(row => !keyed(row)).length, after.rows.filter(row => !keyed(row)).length];
  for (const id of ambiguous) { left.delete(id); right.delete(id); }
  const changes: string[] = [];
  for (const id of new Set([...left.keys(), ...right.keys()])) {
    const a = left.get(id), b = right.get(id);
    const delta = !a ? '新增步骤' : !b ? '已移除' : a.rule !== b.rule ? '规则已变更' :
      a.status === b.status ? (b.status === 'skip' || b.status === 'pending' || b.status === 'cancelled' ? outcome[b.status] : '') :
      a.status === 'fail' && b.status === 'pass' ? '恢复' :
      b.status === 'fail' ? '新增失败' : outcome[b.status];
    if (delta) {
      const row = b ?? a!;
      changes.push([delta, row.caseKey.slice(0, 10), row.step.slice(0, 8),
        (a ? outcome[a.status] : '—') + ' → ' + (b ? outcome[b.status] : '—')].join(' · '));
    }
  }
  const duplicates = [...ambiguous].map(id => {
    const [caseKey, step] = id.split(':');
    return '标识重复 · ' + caseKey.slice(0, 10) + ' · ' + step.slice(0, 8) + ' · 未配对';
  });
  return { crossEnvironment: before.environment !== after.environment, changes, unmatched, duplicates, comparable: [...left.keys()].filter(key => right.has(key)).length };
}

// Only allow-listed diagnostic codes and generated identifiers cross the export boundary.
const xml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export function junit(run: Summary) {
  const failures = run.rows.filter(r => r.status === 'fail').length;
  const skipped = run.rows.filter(r => !['pass', 'fail'].includes(r.status)).length;
  return ['<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuite name="' + xml(run.collection) + '" tests="' + run.rows.length + '" failures="' + failures + '" skipped="' + skipped + '">',
    ...run.rows.map(r => '  <testcase classname="' + xml(r.caseKey) + '" name="' + xml(r.step) + '" time="' + (r.ms / 1000).toFixed(3) + '">' +
      (r.status === 'pass' ? '' : r.status === 'fail' ? '<failure message="检查失败"/>' : '<skipped message="' + outcome[r.status] + '"/>') + '</testcase>'),
    '</testsuite>'].join('\n');
}
