import { describe, expect, it, vi } from 'vitest';
import { initialState, resolveProject, type Project } from '../shared/projects.mjs';
import { filterProjects, indexProjects, probeBatches, projectDraftError, projectsPerPage } from './project-directory';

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
