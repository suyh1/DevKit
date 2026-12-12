import { expect, test } from 'vitest';
import type { OfficialPlugin } from './official-plugins';
import { createInstallQueue } from './plugin-install-queue';

test('batch continues without subscribers, keeps exact selections and reports every result after a disconnect', async () => {
  const queue = createInstallQueue();
  const rows = ['one', 'two', 'three'].map(id => ({ id, version: '1.1.0' } as OfficialPlugin));
  let resume!: () => void;
  const pause = new Promise<void>(resolve => { resume = resolve; });
  const unsubscribe = queue.subscribe(() => {});
  const visited: string[] = [];
  const task = queue.start('lan', 'address', rows, async plugin => {
    visited.push(plugin.id);
    if (plugin.id === 'one') await pause;
    if (plugin.id === 'two') throw new Error('连接中断');
  });
  unsubscribe();
  queue.dismiss();
  rows[1].id = 'changed';
  rows.length = 0;
  expect(queue.snapshot()?.current?.id).toBe('one');
  await expect(queue.start('offline', 'folder', [], async () => {})).rejects.toThrow(/等待/);
  resume();
  await task;
  expect(visited).toEqual(['one', 'two', 'three']);
  const batch = queue.snapshot()!;
  expect(batch.total).toBe(3);
  expect(batch.current).toBeUndefined();
  expect(batch.results.map(row => row.error)).toEqual([undefined, '连接中断', undefined]);
  queue.dismiss();
  expect(queue.snapshot()).toBeUndefined();
});
