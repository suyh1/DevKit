import { describe, expect, it, vi } from 'vitest';
import { createRecipeExecutor } from './recipe-worker';
import { runFileBatch } from './recipe-exchange';

const step = { tool: 'text', options: {} };

class TestWorker {
  onmessage: Worker['onmessage'] = null;
  onerror: Worker['onerror'] = null;
  onmessageerror: Worker['onmessageerror'] = null;
  terminate = vi.fn();
  postMessage = vi.fn(({ input }: { input: string }) => {
    if (input === 'wait') return;
    if (input === 'send-error') throw Error('clone failed');
    queueMicrotask(() => {
      if (input === 'read-error') this.onmessageerror?.call(this as unknown as Worker, new MessageEvent('messageerror'));
      else this.reply(input === 'error' ? { error: '失败' } : { output: input + '!' });
    });
  });
  reply(data: unknown) {
    this.onmessage?.call(this as unknown as Worker, new MessageEvent('message', { data }));
  }
}
function fixture() {
  const workers: TestWorker[] = [];
  const run = createRecipeExecutor(() => {
    const worker = new TestWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  });
  return { ...run, workers };
}

describe('serial recipe workers', () => {
  it('reuses one worker for 50 files of 12 stages and releases it at the end', async () => {
    const { execute, close, workers } = fixture();
    const files = Array.from({ length: 50 }, (_, i) => ({ name: String(i), size: 2 }) as File);
    const results = await runFileBatch(files, Array(12).fill(step), async file => file.name, execute, () => false, () => {});
    expect(workers).toHaveLength(1);
    expect(workers[0].postMessage).toHaveBeenCalledTimes(600);
    expect(results.map(item => item.output)).toEqual(files.map(file => file.name + '!'.repeat(12)));
    close();
    expect(workers[0].terminate).toHaveBeenCalledOnce();
  });

  it('replaces failed workers, handles bad messages, and refuses over-budget data', async () => {
    const { execute, close, workers } = fixture();
    await expect(execute(step, 'x'.repeat(2_000_001))).rejects.toThrow('步骤输入');
    expect(workers).toHaveLength(0);
    for (const input of ['error', 'read-error', 'send-error', 'x'.repeat(2_000_000)]) {
      await expect(execute(step, input)).rejects.toThrow();
      expect(workers.at(-1)?.terminate).toHaveBeenCalledOnce();
    }
    await expect(execute(step, 'next')).resolves.toBe('next!');
    expect(workers).toHaveLength(5);
    close();
  });

  it('resets the timeout per step and ignores late replies after timeout or cancellation', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { execute, close, workers } = fixture();
    try {
      const first = execute(step, 'wait');
      vi.advanceTimersByTime(9000);
      workers[0].reply({ output: 'one' });
      expect(await first).toBe('one');
      const second = execute(step, 'wait');
      const stale = workers[0].onmessage;
      vi.advanceTimersByTime(9999);
      expect(workers[0].terminate).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      await expect(second).rejects.toThrow('超时');
      const third = execute(step, 'wait');
      stale?.call(workers[0] as unknown as Worker, new MessageEvent('message', { data: { output: 'late' } }));
      close();
      await expect(third).rejects.toThrow('取消');
      await expect(execute(step, 'four')).rejects.toThrow('取消');
      expect(workers).toHaveLength(2);
      for (const worker of workers) expect(worker.terminate).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});
