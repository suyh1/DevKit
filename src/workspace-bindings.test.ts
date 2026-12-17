import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
import { workspaceBindings } from './workspace-bindings';
import { setRemoteAccess } from './workspace-remote';

const panel = (id: string) => ({ format: 2, id, publisher: 'examples', logicalId: id, contributes: { workspaces: ['notes'] } });
const key = (id: string) => 'examples/' + id + '/workspaces/notes';
afterEach(() => { vi.unstubAllGlobals(); setRemoteAccess(null); });

describe('versioned workspace SDK', () => {
  it('lets a sample panel request one selected PNG and preserves cancellation', async () => {
    const captureRegion = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(new Uint8Array([1,2,3]));
    const registry = createPluginRegistry([panel('sample')]);
    const bindings = await workspaceBindings(['devkit:v1/files'], 'sample', () => registry);
    const capture = bindings['devkit:v1/files'].captureRegion;
    vi.stubGlobal('window', {});
    await expect(capture()).rejects.toThrow('系统截图');
    vi.stubGlobal('window', { devkitDesktop: { captureRegion } });
    expect(await capture()).toBeNull();
    const png = await capture();
    expect(png?.type).toBe('image/png');
    expect(png?.size).toBe(3);
    expect(captureRegion.mock.calls).toEqual([[], []]);
  });

  it('resolves a provider-local alias against the live authorized view and fails closed on withdrawal', async () => {
    let registry = createPluginRegistry([panel('one')]);
    const request = vi.fn(async (page: string) => ({ data: page }));
    vi.stubGlobal('window', { devkitOps: { request }, devkitCollab: { request } });
    const bindings = await workspaceBindings(['devkit:v1/operations', 'devkit:v1/collaboration', 'devkit:v1/remote'], 'one', () => registry);
    const ops = bindings['devkit:v1/operations'];
    expect(Object.keys(ops).sort()).toEqual(['isOpsDesktop', 'opsRequest']);
    expect(Object.isFrozen(ops)).toBe(true);
    await expect(ops.opsRequest('notes', 'get')).resolves.toBe('notes');
    registry = createPluginRegistry([panel('one'), panel('two')]);
    await expect(ops.opsRequest('notes', 'get')).resolves.toBe(key('one'));
    await expect(bindings['devkit:v1/collaboration'].collab('notes', 'list')).resolves.toBe(key('one'));
    setRemoteAccess({ visitor: 'visitor', role: 'viewer', services: {
      [key('one')]: { enabled: true, edit: false }, [key('two')]: { enabled: true, edit: true },
    } as unknown as import('../shared/sharing.mjs').SharingServices });
    const access = bindings['devkit:v1/remote'].remoteAccess();
    expect(access.services).toEqual({ notes: { enabled: true, edit: false } });
    registry = createPluginRegistry([panel('two')]);
    expect(() => ops.opsRequest('notes', 'get')).toThrow(/授权/);
    expect(bindings['devkit:v1/remote'].remoteAccess().services).toEqual({});
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('supports lazy components and their loading boundary through the public renderer', async () => {
    const {react}=await workspaceBindings(['react'],'one',()=>createPluginRegistry([panel('one')]));
    const actual=await import('react');
    expect(react.lazy).toBe(actual.lazy);
    expect(react.Suspense).toBe(actual.Suspense);
  });

  it('rejects absent or repeated bindings and never returns raw storage, host credentials or other grants', async () => {
    const live = () => createPluginRegistry([panel('one')]);
    for (const names of [['devkit:project-api'], ['devkit:v1/operations', 'devkit:v1/operations'], ['constructor']])
      await expect(workspaceBindings(names, 'one', live)).rejects.toThrow(/工作区/);
    const id = 'sample';
    const endpoint = { id, name: 'Sample', path: '/sample', method: 'GET', parameters: [{ name: 'q', location: 'query', value: 'private' }], responses: [], auth: 'private' };
    const project = { id, name: 'API', endpoints: [endpoint], token: 'private' };
    const connection = { id, name: 'Connection', address: 'localhost', mode: 'socket', user: 'private', fingerprint: 'private' };
    const read = vi.fn();
    vi.stubGlobal('window', {
      devkitDesktop: { lanHosts: async () => ({ data: [connection] }) },
      devkitProjects: { request: read },
      devkitHttp: { request: async () => ({ data: { state: { projects: [project] } } }) },
    });
    const bindings = await workspaceBindings(['devkit:v1/grants', 'devkit:v1/connections', 'devkit:v1/endpoints'], 'one', live);
    expect(await bindings['devkit:v1/connections'].connectionSummaries()).toEqual([{ id, name: 'Connection', address: 'localhost', mode: 'socket' }]);
    const endpoints = await bindings['devkit:v1/endpoints'].readEndpoints();
    expect(endpoints[0].endpoints[0].parameters).toEqual([{ name: 'q', location: 'query' }]);
    expect(JSON.stringify(endpoints)).not.toContain('private');
    await expect(bindings['devkit:v1/grants'].visitorGrants('other')).rejects.toThrow(/权限/);
    expect(read).not.toHaveBeenCalled();
  });
});

it('uses only a provider’s own routes, including after protocol collisions and guest permission changes', async () => {
  const display = (id: string) => ({ ...panel(id), contributes: { workspaces: ['notes'], protocols: ['sample'] } });
  let current = createPluginRegistry([display('one'), display('two')]);
  const protocol = 'examples/one/protocols/sample';
  const call = vi.fn(async (method: string, input: { slot: string }) => ({ data: [method, input.slot] }));
  vi.stubGlobal('window', { devkitDesktop: { lanHosts: call } });
  const api = await workspaceBindings(['devkit:v1/remote', 'devkit:v1/connections'], 'one', () => current);
  const { workspaceUrl, remoteResponse } = api['devkit:v1/remote'];
  const { lanRequest } = api['devkit:v1/connections'];
  expect(workspaceUrl('notes', 'download')).toBe('/api/' + encodeURIComponent(key('one')) + '/download');
  expect(() => workspaceUrl(key('two'), 'download')).toThrow(/授权/);
  expect(() => workspaceUrl('notes', '../other')).toThrow(/无效/);
  expect(() => remoteResponse('/api/notes/../other', {})).toThrow(/无效/);
  expect(() => workspaceUrl('lan-hosts', 'send-sample')).toThrow(/授权/);
  current.allowedOperations = [{ provider: 'one', slot: protocol, section: 'lan-hosts', action: 'send-sample' }];
  expect(workspaceUrl('lan-hosts', 'send-sample')).toBe('/api/lan-hosts/send-sample');
  expect(() => workspaceUrl('lan-hosts', 'foreign')).toThrow(/授权/);
  current.allowedOperations = [];
  expect(() => workspaceUrl('lan-hosts', 'send-sample')).toThrow(/授权/);
  await expect(lanRequest('protocol-call', { slot: 'sample', action: 'probe' })).resolves.toEqual(['protocol-call', protocol]);
  await expect(lanRequest('protocol-call', { slot: 'examples/two/protocols/sample', action: 'probe' })).rejects.toThrow(/授权/);
  current = createPluginRegistry([display('two')]);
  await expect(lanRequest('protocol-call', { slot: 'sample', action: 'probe' })).rejects.toThrow(/授权/);
  expect(call).toHaveBeenCalledTimes(1);
});
