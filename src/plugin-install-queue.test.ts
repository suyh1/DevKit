import { expect, test } from 'vitest';
import type { OfficialPlugin } from './official-plugins';
import { directory, orderedPlugins } from './plugin-directory';
import { createInstallQueue, orderByDependencies } from './plugin-install-queue';

function entry(id: string, category: string, extra: Partial<OfficialPlugin> = {}): OfficialPlugin {
  return { id, category, name: id, description: id, status: 'available', version: '1.0.0',
    filename: id + '.devkit-plugin', size: 1, sha256: id, ...extra };
}
const needs = (id: string) => ({ id, min: 1, max: 2, optional: false });
const paint = entry('paint', 'design', { provides: [{ id: 'swatch', version: 2 }] });
const ink = entry('ink', 'design', { provides: [{ id: 'line', version: 1 }], requires: [needs('swatch')] });
const canvas = entry('canvas', 'drawing', { requires: [needs('line')] });

test('online catalog keeps providers first after grouping, without changing an explicit display sort', () => {
  const online = [entry('brush', 'drawing'), paint, ink, canvas].map(plugin => ({ ...plugin, online: true }));
  const { groups } = directory(online, { term: '', filter: 'all', category: '', additional: '', domain: '' }, '', {});
  const grouped = groups.flatMap(group => group.items);
  expect(grouped.map(p => p.id)).toEqual(['brush', 'canvas', 'paint', 'ink']);
  const matches = orderByDependencies(grouped);
  expect(orderedPlugins(matches, 'catalog', 'en')).toEqual(online);
  expect(orderedPlugins(matches, 'name', 'en').map(p => p.id)).toEqual(['brush', 'canvas', 'ink', 'paint']);
});

test.each(['offline', 'lan'] as const)('%s orders selected providers before consumers, including failed items on retry', async source => {
  const queue = createInstallQueue();
  const rows = [canvas, ink, paint];
  const first = await queue.start(source, 'location', rows, async plugin => {
    if (plugin.id !== paint.id) throw Error('连接中断');
  });
  expect(first.map(r => r.plugin.id)).toEqual(['paint', 'ink', 'canvas']);
  const failed = rows.filter(p => first.some(r => r.error && r.plugin.sha256 === p.sha256));
  const retried = await queue.start(source, 'location', failed, async () => {});
  expect(retried.map(r => r.plugin.id)).toEqual(['ink', 'canvas']);
  const single = await queue.start(source, 'location', [canvas], async () => {});
  expect(single.map(r => r.plugin.id)).toEqual(['canvas']);
  expect(rows.map(p => p.id)).toEqual(['canvas', 'ink', 'paint']);
});

test('optional or incompatible offers do not change the order and cycles cannot stall a batch', () => {
  const optional = entry('glaze', 'design', { requires: [{ ...needs('swatch'), optional: true }] });
  const incompatible = entry('tint', 'design', { requires: [{ ...needs('swatch'), max: 1 }] });
  const rows = [optional, incompatible, paint];
  expect(orderByDependencies(rows)).toEqual(rows);
  const cycle = [{ ...paint, requires: [needs('line')] }, ink];
  expect(orderByDependencies(cycle).map(p => p.id).sort()).toEqual(['ink', 'paint']);
});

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
