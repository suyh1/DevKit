import { expect, it } from 'vitest';
import { alignHosts, draftHosts, hostLines } from './hosts-comparison';

const base = '127.0.0.1 localhost\r\n::1 localhost\r\n127.0.0.1 preview.test\r\n';
const item = { id: '1', name: '开发', enabled: true, updatedAt: '', content: '192.0.2.1 orders.test\n192.0.2.2 stock.test' };
it('3 条系统记录增加 2 条，撤回最末一行后保持行号和空白侧', () => {
  const merged = draftHosts(base, [item], null);
  const result = alignHosts(base, merged);
  expect(result).toMatchObject({ added: 2, removed: 0, aligned: true });
  expect(result.rows).toHaveLength(5);
  expect(result.rows[3].before).toBeUndefined();
  expect(result.rows[4].after).toEqual({ line: 5, text: '192.0.2.2 stock.test' });
  expect(alignHosts(base, draftHosts(base, [item], { ...item, content: item.content.split('\n')[0] })).rows).toHaveLength(4);
  expect(hostLines(merged, true)).toHaveLength(9);
  expect(alignHosts(base, merged, true).added).toBe(6);
});
it('预览未保存的启用状态不改变已保存列表，替换行共享位置', () => {
  const current = draftHosts(base, [item], null);
  expect(draftHosts(current, [item], { ...item, enabled: false })).toBe(base.trimEnd() + '\n');
  const next = draftHosts(current, [item], { ...item, content: item.content.replace('stock', 'cart') });
  expect(alignHosts(current, next).rows[4]).toMatchObject({ before: { line: 5 }, after: { line: 5 }, added: true, removed: true });
  expect(item.enabled).toBe(true);
});
it('对照保留系统注释、不成对的边界以及末尾不同的文件', () => {
  const before = '# Profile: system\n\n# >>> DevKit Hosts Start >>>\n';
  expect(hostLines(before)).toEqual(['# Profile: system', '', '# >>> DevKit Hosts Start >>>']);
  expect(alignHosts('', '').rows).toHaveLength(0);
  expect(alignHosts('', draftHosts('', [], null)).rows).toHaveLength(0);
  expect(alignHosts('', draftHosts('', [item], null)).rows).toHaveLength(2);
  expect(alignHosts('', draftHosts('', [], null), true).rows).toHaveLength(1);
  expect(alignHosts('a\nb\nc', 'a\nc').rows[2]).toMatchObject({ before: { line: 3 }, after: { line: 2 } });
});
