import { describe, expect, it, vi } from 'vitest';
import { initialState, resolveProject, type Project } from '../shared/projects.mjs';
import { profilePresentation, filterProjects, indexProjects, probeBatches, projectDraftError, projectsPerPage, selectionScope } from './project-directory';

function sample() {
  const state = initialState();
  const profile = state.profiles[0];
  profile.projects = Array.from({ length: 300 }, (_, i): Project => ({
    id: String(i), code: String(i), name: 'P' + i, group: i % 2 === 0 ? 'a' : 'b',
    enabled: i !== 4, description: '', query: [],
    url: i === 299 ? 'https://{{absent}}/' : 'http://{{host}}/item-' + i,
  }));
  return { state, profile };
}

describe('indexed project directory', () => {
  it('keeps selected projects outside the filter separate across three pages and counts only real changes', () => {
    const { profile } = sample();
    profile.projects = profile.projects.slice(0, 63).map((item, index) => ({ ...item, group: index < 61 ? '订单' : '其他' }));
    const hits = filterProjects(indexProjects(profile), '', '订单', 'all', 'manual');
    const checked = [4, 30, 60, 61, 62].map(i => profile.projects[i]);
    const scope = selectionScope(checked, new Set(hits.map(item => item.id)), false);
    expect(hits.slice(2 * projectsPerPage)).toHaveLength(1);
    expect(scope.matched.map(item => item.id)).toEqual(['4', '30', '60']);
    expect(scope.outside.map(item => item.id)).toEqual(['61', '62']);
    expect(scope.changed.map(item => item.id)).toEqual(['30', '60']);
    expect(scope.allChanged).toHaveLength(4);
    expect(selectionScope(checked, new Set(), false).changed).toHaveLength(0);
  });
  it('shares addresses between search, cards and counters while filtering the entire profile', () => {
    const { profile } = sample();
    const index = indexProjects(profile);
    expect(index.byId.size).toBe(300);
    for (const project of profile.projects) expect(index.byId.get(project.id)).toEqual(resolveProject(project, profile));
    expect(index).toMatchObject({ available: 298, disabled: 1, invalid: 1, missingVariables: ['absent'] });
    expect(filterProjects(index, ' P11 ', '', 'all', 'manual')).toHaveLength(11);
    expect(filterProjects(index, '127.0.0.1/item-298', 'a', 'enabled', 'name')[0].id).toBe('298');
    expect(filterProjects(index, '', '', 'disabled', 'name')[0].id).toBe('4');
    expect(filterProjects(index, '', 'b', 'invalid', 'group')[0].id).toBe('299');
    const all = filterProjects(index, '', '', 'all', 'manual');
    expect(all.slice(9 * projectsPerPage).at(-1)?.id).toBe('299');
    const changed = indexProjects({ ...profile, variables: [{ key: 'host', value: 'example.org' }] });
    expect(changed.byId.get('11')?.url).toBe('http://example.org/item-11');
  });
  it('checks changed fields, trimmed duplicates and size limits before saving', () => {
    const { state, profile } = sample();
    const first = profile.projects[0];
    expect(projectDraftError(state, profile, first, null)).toBe('');
    expect(projectDraftError(state, profile, { ...first, code: ' 1 ' }, null)).toContain('不能重复');
    expect(projectDraftError(state, profile, { ...first, url: 'invalid' }, null)).toContain('入口地址');
    expect(projectDraftError(state, profile, { ...first, id: 'new' }, null)).toContain('300');
    expect(projectDraftError(state, profile, null, { ...profile, id: 'new' })).toContain('不能重复');
  });
});

describe('manual project probes', () => {
  const ids = Array.from({ length: 300 }, (_, i) => 'project-' + i);
  const online = (id: string) => ({ id, state: 'online', checkedAt: '', elapsed: 0 });
  it('publishes results by id once per batch and keeps partial failures', async () => {
    const send = vi.fn(async (batch: string[]) => batch.filter(id => id !== ids[1]).reverse().map(online));
    const publish = vi.fn();
    await probeBatches(ids, new AbortController().signal, send, publish);
    expect(send).toHaveBeenCalledTimes(15);
    expect(publish).toHaveBeenCalledTimes(15);
    expect(publish.mock.calls[0][0][1]).toMatchObject({ id: ids[1], state: 'error' });
    expect(publish.mock.calls.flatMap(([batch]) => batch.map((item: { id: string }) => item.id))).toEqual(ids);
  });
  it('stops after transport or permission failure without discarding previous progress', async () => {
    const publish = vi.fn();
    const send = vi.fn(async (batch: string[]) => {
      if (batch[0] === ids[20]) throw Error('revoked');
      return batch.map(online);
    });
    await expect(probeBatches(ids, new AbortController().signal, send, publish)).rejects.toThrow('revoked');
    expect(send).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledTimes(1);
  });
  it('does not enqueue later batches or publish stale results after cancellation', async () => {
    const controller = new AbortController(), publish = vi.fn();
    const send = vi.fn(async (batch: string[]) => { controller.abort(); return batch.map(online); });
    await probeBatches(ids, controller.signal, send, publish);
    expect(send).toHaveBeenCalledTimes(1);
    expect(publish).not.toHaveBeenCalled();
  });
});

it('cancels the correct desktop probe request without sending AbortSignal over IPC', async () => {
  const { projectRequest } = await import('./project-api');
  const controller = new AbortController();
  const request = vi.fn(async (action: string, _payload: { requestId: string }) => {
    if (action === 'probe') controller.abort();
    return { data: [] };
  });
  vi.stubGlobal('window', { devkitProjects: { request } });
  try {
    await expect(projectRequest('probe', { profileId: 'first', projectIds: ['one'] }, controller.signal))
      .rejects.toMatchObject({ name: 'AbortError' });
    const requestId = request.mock.calls[0][1].requestId;
    expect(requestId).toMatch(/^[0-9a-f]{32}$/);
    expect(request.mock.calls[1]).toEqual(['cancel-probe', { requestId }]);
  } finally {
    vi.unstubAllGlobals();
  }
});


describe('项目档案入口', () => {
  it('单档直显，可容纳的 2–5 份横排，6 份起默认展开', () => {
    expect(profilePresentation(1,false,true,'auto')).toBe('name');
    for (const count of [2,3,4,5]) expect(profilePresentation(count,false,true,'auto')).toBe('inline');
    for (const count of [6,30]) expect(profilePresentation(count,false,true,'auto')).toBe('sidebar');
  });
  it('按实测宽度、手动折叠和窄窗模式切换，允许少量档案主动展开', () => {
    expect(profilePresentation(2,false,false,'auto')).toBe('sidebar');
    expect(profilePresentation(3,false,true,'expand')).toBe('sidebar');
    expect(profilePresentation(3,false,true,'collapse')).toBe('inline');
    expect(profilePresentation(3,false,false,'collapse')).toBe('picker');
    expect(profilePresentation(30,false,true,'collapse')).toBe('picker');
    for (const count of [1,3,5,6,30]) expect(profilePresentation(count,true,true,'expand')).toBe('picker');
  });
});
