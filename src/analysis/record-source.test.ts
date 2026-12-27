import { describe, expect, it } from 'vitest';
import { parseRecords, projectedValues, readMapping } from './record-source';
import { aliasGroups } from './alias-groups';

describe('字段映射与替名核对', () => {
  it('保留数字原始拼写，投影行按数组位置而非值排列', () => {
    const [row] = parseRecords('{"a":[{"b":[9007199254740993,0.20]},{"b":[0.20]}]}');
    expect(projectedValues(row, 'a[].b[]')).toEqual([
      { indices: [0, 0], path: 'a[0].b[0]', value: '9007199254740993' },
      { indices: [0, 1], path: 'a[0].b[1]', value: '0.20' },
      { indices: [1, 0], path: 'a[1].b[0]', value: '0.20' },
    ]);
  });
  it('只显示实际存在的字段和索引', () => {
    const [row] = parseRecords('{"o":null,"a":[]}');
    expect(projectedValues(row, 'a[]')).toEqual([]);
    expect(projectedValues(row, 'a.length')[0].value).toBe('0');
    expect(projectedValues(row, 'o')[0].value).toBe('null');
    expect(() => projectedValues(row, 'toString')).toThrow('找不到');
    expect(() => projectedValues(row, 'o[]')).toThrow('应为数组');
  });
  it('拒绝非字符串映射，纯量投影不带任何索引', () => {
    for (const value of ['[]', 'null', '{"id":true}']) expect(() => readMapping(value)).toThrow('JSON');
    expect(readMapping('{"id":"order.no"}')).toEqual([['id', 'order.no']]);
    expect(projectedValues(parseRecords('{"no":1,"no":2}')[0], 'no')).toEqual([
      { indices: [], path: 'no', value: '2' },
    ]);
  });
  it('同一行多个相同替名只计算一次，保留原始逻辑行号', () => {
    const { groups } = aliasGroups(
      '编号,姓名,联系人,城市\n001,匿名-01,匿名-01,"北\n京"\n002,匿名-02,匿名-01,广州',
      '姓名,联系人',
    );
    expect(groups.map((g) => g.items.map((r) => r.number))).toEqual([[2, 3], [3]]);
    expect([...groups[0].fields]).toEqual(['姓名', '联系人']);
    expect(groups[0].items[0].context).toEqual(['001', '北\n京']);
  });
  it('嵌套替名仅参照输出副本，列表上下文不展开对象', () => {
    const { records, groups, fields } = aliasGroups(
      '[{"person":{"name":"匿名-01"},"id":9007199254740993}]',
      'person.name',
    );
    expect(fields).toEqual(['person.name', 'id']);
    expect(records[0].context).toEqual(['9007199254740993']);
    expect(groups[0].name).toBe('匿名-01');
    expect(aliasGroups('[', 'id').issue).toContain('副本');
  });
});
