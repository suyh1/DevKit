import { expect, it } from 'vitest';
import { updatePortalEntries, visiblePins } from './portal-order';

it('排序只改当前可见栏目，保留未挂载插件和未开放栏目的位置', () => {
  const saved = ['team/private/workspaces/example', 'projects', 'logs', 'http'];
  expect(updatePortalEntries(saved, ['projects', 'http'], ['http', 'projects'])).toEqual([
    'team/private/workspaces/example', 'http', 'logs', 'projects',
  ]);
  expect(updatePortalEntries(saved, [], [])).toEqual(saved);
});

it('十个偏好中被隐藏的置顶项不挤占当前访客的名额，取消新增项可恢复原顺序', () => {
  const saved = ['logs', 'projects', 'monitor', 'http', 'jar', 'net-diag', 'file-shares', 'lan-hosts', 'transfer', 'extra'];
  const shown = ['projects', 'http'];
  const updated = [...shown, 'nginx'];
  const added = updatePortalEntries(saved, shown, updated);
  expect(added).toEqual([...saved, 'nginx']);
  expect(updatePortalEntries(added, updated, shown)).toEqual(saved);
});

it('移除置顶或补入新注册栏目时不重复写入已存在的项', () => {
  expect(updatePortalEntries(['projects', 'logs', 'http', 'logs'], ['projects', 'http'], ['http'])).toEqual(['http', 'logs']);
  expect(updatePortalEntries(['logs'], [], ['projects', 'http'])).toEqual(['logs', 'projects', 'http']);
});

it.each([3, 10, 24, 120])('收起 %i 个固定项只临时提升当前项，不污染授权或持久顺序', count => {
  const entries = Array.from({ length: count }, (_, i) => 'entry' + i);
  for (const capacity of [1, 2, 4, 6]) {
    const selected = entries.at(-1);
    const shown = visiblePins(entries, selected, capacity, false);
    expect(shown).toHaveLength(Math.min(count, capacity));
    expect(shown.at(-1)).toBe(selected);
    expect(visiblePins(entries, 'hidden', capacity, false)).toEqual(entries.slice(0, capacity));
    expect(visiblePins(entries, selected, capacity, true)).toEqual(entries);
    expect(entries[0]).toBe('entry0');
    expect(updatePortalEntries(['hidden', ...entries], entries, [...entries].reverse())).toEqual(['hidden', ...entries.slice().reverse()]);
  }
});
