import { expect, it } from 'vitest';
import { updatePortalEntries } from './portal-order';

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
