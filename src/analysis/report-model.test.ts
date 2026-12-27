import { describe, it, expect } from 'vitest';
import { csv, health, pivot, reconcile, table } from './tabular';
import {
  comparisons,
  difference,
  groupIssues,
  pivotSummary,
  replaceRecord,
  reportTable,
  tablePreview,
} from './report-model';

describe('Report views retain the original values and record numbers', () => {
  it('keeps composite identifiers in order when columns move and never subtracts a missing record', () => {
    const left = '订单,商品,金额\n001,A,18\n002,B,0',
      right = '商品,金额,订单\nA,19,001\nC,8,003';
    const output = reconcile(left, { keys: '商品,订单', target: right });
    const { rows, keys } = comparisons(reportTable(output), table(left), table(right));
    expect(keys).toEqual(['商品', '订单']);
    expect(rows.map((r) => [...r.id, ...r.values, r.delta])).toEqual([
      ['A', '001', '18', '19', '+1'],
      ['B', '002', '0', '无此记录', ''],
      ['C', '003', '无此记录', '8', ''],
    ]);
    expect(rows[2].matches.map((items) => items.map((r) => r.number))).toEqual([[], [3]]);
    const flipped = comparisons(
      reportTable(reconcile(right, { keys: '商品,订单', target: left })),
      table(right),
      table(left),
    );
    expect(flipped.rows[0].delta).toBe('-1');
  });
  it('makes small monetary differences exact and rejects identifiers with non-numeric characters', () => {
    expect(difference('9007199254740994.76', '9007199254740994.77')).toBe('+0.01');
    expect(difference('-2', '-2.4')).toBe('-0.4');
    for (const v of ['', '无此记录', '0x10', '2026/12/25', '（无此列）']) expect(difference(v, '5')).toBe('');
  });
  it('does not lose duplicate business keys across the two independent pagers', () => {
    const source = (n: number) => csv([['id', 'status'], ...Array.from({ length: n }, (_, i) => ['001', i])]);
    const left = source(80),
      right = source(27);
    const { rows } = comparisons(
      reportTable(reconcile(left, { keys: 'id', target: right })),
      table(left),
      table(right),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].matches.map((rows) => rows.at(-1))).toEqual([
      { number: 81, cells: ['001', '79'] },
      { number: 28, cells: ['001', '26'] },
    ]);
    expect(rows[0].delta).toBe('');
  });
  it('merges issues without discarding individual diagnostics and rechecks a single corrected record', () => {
    const input = '编号,商品,金额\n001,梨,9\n002,,10\n001,梨,9\n003,苹果';
    const { groups, counts } = groupIssues(reportTable(health(input)));
    expect(groups.map((g) => g.number)).toEqual([3, 4, 5]);
    expect([...counts.keys()]).toEqual(['空值', '重复', '列数异常', '缺少单元格']);
    expect(groups.at(-1)?.issues).toHaveLength(2);
    const updated = replaceRecord(input, 5, ['003', '苹果', '11']);
    expect(groupIssues(reportTable(health(updated))).groups.map((g) => g.number)).toEqual([3, 4]);
  });
  it('edits one logical row without rewriting BOM, quotes, delimiter or other line endings', () => {
    const first = '\uFEFF"id"\t"notes"\r\n1\t"a\r\nb"\n',
      last = '\r\n03\t"测""试"\r\n';
    const updated = replaceRecord(first + '02\t' + last, 3, ['02', 'x\ty"\nz']);
    expect(updated).toBe(first + '02\t"x\ty""\nz"' + last);
    expect(table(updated).rows[1]).toEqual(['02', 'x\ty"\nz']);
    expect(() => replaceRecord(updated, 5, ['x'])).toThrow('未找到');
    expect(replaceRecord('id\n1', 2, [''])).toBe('id\n""');
  });
});

describe('Pivot totals and source selection', () => {
  const input = '城市,商品,金额\n杭州,梨,12\n北京,梨,9\n杭州,苹果,16';
  const options = { keys: '城市', value: '金额', aggregate: 'sum', precision: 'money' };
  function summary(overrides: Record<string, string> = {}) {
    const opt = { ...options, ...overrides };
    return pivotSummary(table(input), reportTable(pivot(input, opt)), opt);
  }
  it('keeps the total separate from sorting and follows the two source records in 杭州', () => {
    const { rows, finalValue } = summary();
    expect(rows.map((g) => [g.value, g.share, g.matches.map((r) => r.number)])).toEqual([
      ['28.00', '75.68%', [2, 4]],
      ['9.00', '24.32%', [3]],
    ]);
    expect(finalValue).toBe('37.00');
  });
  it('uses weighted input instead of adding group averages and switches the denominator to row count', () => {
    const { rows, finalValue, shareLabel } = summary({ aggregate: 'avg' });
    expect([rows[0].value, rows[0].share, finalValue, shareLabel]).toEqual(['14.00', '66.67%', '12.33', '记录占比']);
    expect(summary({ aggregate: 'avg', precision: '' }).finalValue).toBe('12.33');
    expect(summary({ aggregate: 'max' }).finalValue).toBe('16.00');
    expect(summary({ aggregate: 'min' }).finalValue).toBe('9.00');
  });
  it('counts without a numeric column and supports multiple dimensions', () => {
    const { rows, finalValue } = summary({ aggregate: 'count', keys: '城市,商品', value: '' });
    expect(rows.map((g) => g.value)).toEqual(['1', '1', '1']);
    expect(finalValue).toBe('3');
  });
  it('includes the first record when the input has no header and points to the actual faulty row', () => {
    const raw = input.slice(input.indexOf('\n') + 1);
    const opt = { ...options, keys: '第1列', value: '第3列', headers: 'none' };
    const output = reportTable(pivot(raw, opt));
    const result = pivotSummary(tablePreview(raw, false), output, opt);
    expect(result.rows[0].matches.map((r) => r.number)).toEqual([1, 3]);
    expect(result.finalValue).toBe('37.00');
    expect(() => pivot(raw.replace('12', 'x'), opt)).toThrow('记录 1');
    expect(() => pivot(raw + '\n北京', opt)).toThrow('第 4 条');
  });
});
