import { expect, it } from 'vitest';
import type { FileShare } from './planning-share-api';
import { copyAddress, emptySearch, extendRoots, filterShares, shareStatus, visitorAvailability } from './share-presentation';
import { emptySharingServices } from '../shared/sharing.mjs';

const local = 'http://127.0.0.1:8800/s/example/';
const lan = 'http://192.0.2.1:8800/s/example/';
const share: FileShare = {
  id: 'one', name: '资料', port: 8800, enabled: true, running: true, lan: true, published: false,
  links: [local, lan], roots: [{ label: '样本', path: '/docs/样本', directory: true }],
};

it('运行、访客发布和直连分别过滤，名称、根路径和端口均可匹配', () => {
  const stopped = { ...share, id: 'two', port: 8801, published: true, running: false, enabled: false, lan: false };
  const failed = { ...stopped, id: 'three', enabled: true, published: false };
  const rows = [share, stopped, failed];
  expect(filterShares(rows, {...emptySearch, status: 'published'})).toEqual([stopped]);
  expect(filterShares(rows, {...emptySearch, status: 'done', scope: 'private'})).toEqual([share]);
  expect(filterShares(rows, {...emptySearch, status: 'late', query: '8801'})).toEqual([failed]);
  expect(filterShares(rows, {...emptySearch, scope: 'lan', query: '/DOCS'})).toEqual([share]);
  expect(filterShares(rows, {...emptySearch, scope: 'local', query: ' 资料 '})).toEqual([stopped, failed]);
  expect(rows.map(shareStatus)).toEqual(['运行中', '已停止', '启动失败']);
});

it('只有运行中的共享、开放的栏目与有效访客授权同时存在时才显示可下载', () => {
  const host = { running: true, hasPassword: true, allowDefault: false, services: emptySharingServices() };
  const published = { ...share, published: true };
  expect(visitorAvailability(share, host)).toBe('未发布');
  expect(visitorAvailability({ ...published, running: false }, host)).toContain('待启动');
  expect(visitorAvailability(published, null)).toContain('待核实');
  expect(visitorAvailability(published, { ...host, running: false })).toContain('未开启');
  expect(visitorAvailability(published, host)).toContain('未开放');
  host.services['file-shares'].enabled = true;
  expect(visitorAvailability(published, host)).toContain('尚未授权');
  expect(visitorAvailability(published, { ...host, allowDefault: true })).toBe('获准访客可下载');
  const visitor = { name: 'tester', services: emptySharingServices() };
  expect(visitorAvailability(published, { ...host, visitors: [visitor] })).toContain('尚未授权');
  visitor.services['file-shares'].enabled = true;
  expect(visitorAvailability(published, { ...host, visitors: [visitor] })).toBe('获准访客可下载');
});

it('快捷复制使用启用范围内的地址，保留浏览器入口，暂停后不复制', () => {
  expect(copyAddress(share)).toBe(lan);
  expect(share.links[0]).toBe(local);
  expect(copyAddress({ ...share, lan: false })).toBe(local);
  expect(copyAddress({ ...share, running: false })).toBeUndefined();
  expect(copyAddress({ ...share, links: [local] })).toBe(local);
});

it('多选合并按完整路径去重，后选目录不改变已选文件类型，超过 32 项显式提示', () => {
  const { roots } = extendRoots([], ['C:\\A\\a.md', 'C:\\B\\a.md', 'C:\\A\\a.md'], false);
  expect(roots.map(r=>r.label)).toEqual(['a.md', 'a.md']);
  expect(extendRoots(roots, [], true)).toEqual({ roots, omitted: 0 });
  const next = extendRoots(roots, Array.from({length: 31}, (_, i) => '/docs/' + i), true);
  expect(next.omitted).toBe(1);
  expect(next.roots).toHaveLength(32);
  expect(next.roots[0].directory).toBe(false);
  expect(next.roots[2].directory).toBe(true);
});
