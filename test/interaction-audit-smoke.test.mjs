import { createRequire } from 'node:module';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { verifyResultCopy } = createRequire(import.meta.url)('../electron/interaction-audit-smoke.cjs');
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

// Exercise the same audit helper with no Electron window or system clipboard.
function fixture({ expected, result, markerDelay = 25, resultDelay = 100, receipt = true }) {
  let value = expected, marker, oldNotices = true;
  const clipboard = {
    writeText: vi.fn(text => {
      marker = text;
      setTimeout(() => { value = text; }, markerDelay);
    }),
    readText: vi.fn(() => value),
  };
  const click = vi.fn(() => {
    expect(oldNotices).toBe(false);
    expect(value).toBe(marker);
    expect(marker).toBeTruthy();
    expect(marker).not.toBe(expected);
    if (expected) value = ''; // First native read on the macOS runner.
    setTimeout(() => { value = result; }, resultDelay);
  });
  const js = code => {
    if (code.includes('关闭通知')) oldNotices = false;
    else if (code.includes('复制结果')) click();
    else throw Error('unexpected action');
  };
  const wait = expression => {
    if (expression.includes('已复制到剪贴板')) {
      expect(click).toHaveBeenCalledTimes(1);
      if (!receipt) throw Error('no new receipt');
    } else expect(oldNotices).toBe(false);
  };
  const task = verifyResultCopy({ clipboard, js, wait, pane: '.task-pane' }, 'test-tool', expected);
  return { task, clipboard, click };
}

it.each([
  ['line endings', 'const example = 1;\n', 'const example = 1;\r\n'],
  ['empty result', '', ''],
])('waits for native visibility after a single copy click with %s', async (_, expected, result) => {
  const { task, clipboard, click } = fixture({ expected, result });
  await vi.runAllTimersAsync();
  await task;
  expect(click).toHaveBeenCalledTimes(1);
  expect(clipboard.writeText).toHaveBeenCalledTimes(1);
});

it.each(['', 'private clipboard value', 'expected sample'])('fails boundedly on missing or inexact text without printing values', async result => {
  const { task, clipboard, click } = fixture({ expected: 'expected sample\n', result });
  const failure = expect(task).rejects.toThrow(/^test-tool: whole result clipboard did not match within 5000 ms$/);
  await vi.runAllTimersAsync();
  await failure;
  expect(click).toHaveBeenCalledTimes(1);
  expect(clipboard.writeText).toHaveBeenCalledTimes(1);
});

it('rejects the previous matching clipboard before clicking if the marker never becomes visible', async () => {
  const { task, click } = fixture({ expected: 'old', result: 'old', markerDelay: 6000 });
  const failure = expect(task).rejects.toThrow(/clipboard test marker did not match/);
  await vi.runAllTimersAsync();
  await failure;
  expect(click).not.toHaveBeenCalled();
});

it('requires a fresh receipt even when the native text eventually matches', async () => {
  const { task, click } = fixture({ expected: 'ok', result: 'ok', receipt: false });
  const failure = expect(task).rejects.toThrow('no new receipt');
  await vi.runAllTimersAsync();
  await failure;
  expect(click).toHaveBeenCalledTimes(1);
});
