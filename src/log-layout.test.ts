import { describe, expect, it } from 'vitest';
import { addedLogLines, equalSplit, logSplit, logStem } from './log-layout';

describe('日志分窗', () => {
  it('保持平分位置，拖动时同时限制两侧尺寸', () => {
    expect(logSplit(equalSplit, 1100, 720)).toEqual(equalSplit);
    expect(logSplit({ x: 5, y: 90 }, 1000, 500)).toEqual({ x: 34, y: 57 });
    expect(logSplit({ x: 102, y: -10 }, 1000, 500)).toEqual({ x: 66, y: 43 });
    expect(logSplit({ x: 66, y: 43 }, 300, 300)).toEqual(equalSplit);
  });
  it('按接收内容计数，分段和半行不会使新增数重复', () => {
    const text = 'first\n中文🌙\n\nlast';
    for (let split = 0; split <= text.length; ++split) {
      const first = text.slice(0, split);
      expect(addedLogLines('', first) + addedLogLines(first, text.slice(split))).toBe(4);
    }
    expect(addedLogLines('半行', '结束\n')).toBe(0);
    expect(addedLogLines('完整\n', '一\n二\n')).toBe(2);
  });
  it('压缩名称的冗余尾缀，保留实际标识', () => {
    expect(logStem('订单 · 文件日志')).toBe('订单');
    expect(logStem('服务A · 控制台输出')).toBe('服务A');
    expect(logStem('控制台输出')).toBe('控制台输出');
  });
});
