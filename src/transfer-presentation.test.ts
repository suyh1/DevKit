import { expect, it } from 'vitest';
import { splitTransferName, transferMethodText, transferPorts, transferSource, type TransferEntry } from './transfer-presentation';

it('长文件名保留扩展名，隐藏文件和无扩展名原样显示', () => {
  const stem = '归档副本.'.repeat(36) + 'V1';
  expect(splitTransferName(stem + '.tar.gz')).toEqual([stem, '.tar.gz']);
  expect(splitTransferName('报告.终稿.PDF')).toEqual(['报告.终稿', '.PDF']);
  for (const name of ['.env', '无扩展名', 'README.']) expect(splitTransferName(name)).toEqual([name, '']);
});

it('快速链接可按行输入或粘贴多端口，空列表关闭所有端口', () => {
  expect(transferPorts(['8780，8781', '8888', ''])).toEqual([8780, 8781, 8888]);
  expect(transferPorts([''])).toEqual([]);
  for (const ports of [['0'], ['65536'], ['88', '088'], ['123.2'], ['+8081'], ['abc']]) {
    expect(() => transferPorts(ports)).toThrow();
  }
});

it('发送者、类型、凭证筛选互不混用，不能从锁定状态推断发布人', () => {
  const one: TransferEntry = { id: 'one', kind: 'file', name: 'a', sender: 'A', locked: true, size: 3, expires: 99 };
  const records = [one, { ...one, sender: 'B', id: 'two' }, { ...one, kind: 'link' as const, locked: false, id: 'three' }];
  const owns = (id: string) => id === 'two';
  expect(transferSource(records, 'A', 'file', owns)).toEqual([one]);
  expect(transferSource(records, 'A', 'mine', owns)).toEqual([]);
  expect(transferSource(records, '', 'mine', owns)).toEqual([records[1]]);
  expect(transferSource(records, '', 'all', owns)).toEqual(records);
});

it('直传和暂存说明跟随有效期选择', () => {
  expect(transferMethodText(true, 1)).toContain('双方需在线');
  expect(transferMethodText(true, 168)).toContain('7 天');
  expect(transferMethodText(false, 24)).toContain('主机暂存 24 小时');
});

it('独立页按名称、可见文本和收件来源查找，锁定的正文不能被匹配', () => {
  const record: TransferEntry = { id: 'one', kind: 'file', name: '归档-5.ZIP', sender: '开发机', locked: true, size: 3, expires: 99 };
  const hidden = { ...record, id: 'two', kind: 'text' as const, name: undefined, text: '私有测试内容' };
  const plain = { ...hidden, id: 'three', text: '可见测试内容', locked: false };
  const find = (query: string) => transferSource([record, hidden, plain], '', 'all', () => false, query);
  expect(find(' zip ')).toEqual([record]);
  expect(find('测试内容')).toEqual([plain]);
  expect(find('私有')).toEqual([]);
  expect(find('开发机')).toEqual([record, hidden, plain]);
});
