import { describe, expect, it } from 'vitest';
import { groupLanHosts, type LanHost } from './lan-api';
import { afterSessionClose, directoryWidth, inverseHostMove, sessionName, sessionToResume,
  summaryState, validSessionAlias, type SessionEntry } from './host-tree';

function profile(id: string, rank?: number, pinned = false): LanHost {
  return { id, name: '同名主机', mode: 'ssh', address: 'example.test', port: 22, user: 'ops',
    platform: 'linux', auth: 'key', modules: { jar: false, nginx: false }, hasPassword: false, pinned, displayRank: rank };
}
const a = profile('a', 1);
const b = profile('b', 0);
const c = profile('c', undefined, true);
const first: SessionEntry = { id: 1, host: a, provider: 'ssh', state: 'connected' };
const second: SessionEntry = { ...first, id: 2, state: 'connecting' };
const third: SessionEntry = { ...first, id: 3, host: c, state: 'failed' };

describe('主机目录与会话树', () => {
  it('排序不改变档案枚举，保留同名主机和旧档案的稳定顺序', () => {
    const rows = [a, b, profile('d'), profile('e'), c];
    expect(groupLanHosts(rows, '', h => h.address).flatMap(([, list]) => list.map(h => h.id))).toEqual(['c', 'b', 'a', 'd', 'e']);
    expect(rows.map(h => h.id)).toEqual(['a', 'b', 'd', 'e', 'c']);
    expect(groupLanHosts(rows, '巡检', h => h === a ? '巡检' : '')[0][1]).toEqual([a]);
  });
  it('撤销恢复原相邻位置，只有一个条目的置顶分区无需锚点，版本使用成功返回值', () => {
    const layoutRevision = 'old', order = [c, b, a];
    expect(inverseHostMove(order, { id: 'b', pinned: true, layoutRevision }, 'next'))
      .toEqual({ id: 'b', pinned: false, anchor: 'a', after: false, layoutRevision: 'next' });
    expect(inverseHostMove(order, { id: 'c', pinned: false, layoutRevision }, 'next'))
      .toEqual({ id: 'c', pinned: true, layoutRevision: 'next' });
    expect(inverseHostMove(order, { id: 'a', anchor: 'b', after: false, layoutRevision }, 'next'))
      .toEqual({ id: 'a', anchor: 'b', after: true, layoutRevision: 'next' });
  });
  it('优先恢复最近会话，失败时可回到同主机的现有连接', () => {
    expect(sessionToResume([first, second], 2)).toBe(second);
    expect(sessionToResume([first, { ...second, state: 'failed' }], 2)).toBe(first);
    expect(sessionToResume([], 3)).toBeUndefined();
    expect(summaryState([first, second, third])).toBe('connected');
    expect(summaryState([third, second])).toBe('connecting');
    expect(summaryState([third])).toBe('failed');
    expect(summaryState([])).toBe('disconnected');
  });
  it('关闭当前会话优先回到同主机，其次回到其他主机', () => {
    expect(afterSessionClose([first, third], 'a')).toBe(first);
    expect(afterSessionClose([third], 'a')).toBe(third);
    expect(afterSessionClose([], 'a')).toBeUndefined();
  });
  it('名称按 Unicode 码点限长并排除控制字符，宽度偏好损坏后恢复默认', () => {
    expect(sessionName(first, 'SSH')).toBe('SSH #1');
    expect(validSessionAlias('🧩'.repeat(40))).toBe(true);
    for (const name of ['   ', 'a\u0000b', '\n操作', '名'.repeat(41)]) expect(validSessionAlias(name)).toBe(false);
    expect([110, 355, 901, NaN].map(directoryWidth)).toEqual([266, 355, 420, 318]);
  });
});
