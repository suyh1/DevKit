import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
import { emptySharingServices } from '../shared/sharing.mjs';
import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import { loadClient } from './plugin-client';
vi.mock('./plugin-client', () => ({ loadClient:vi.fn() }));
vi.mock('./tool-bindings', () => ({ toolBindings:{} }));
vi.mock('./search-bindings', () => ({ searchBindings:{} }));
import { changePluginSession, ensureSearch, lockPluginSession, officialPluginStore, refreshOfficialPlugins } from './official-plugins';
import { remoteRequest, setRemoteAccess } from './workspace-remote';
import { canReplace, DraftSession, registerDraftGuard } from './plugin-drafts';
import { oneTimeSeed, type InputSeed } from './useInputSeed';

const fetchMock = vi.fn<typeof fetch>();
const current = officialPluginStore.getSnapshot;
const visitor = (name: string) => ({ visitor: name, role: 'editor' as const, services: emptySharingServices() });
function response(revision = 'v1') {
  const registry = createPluginRegistry(revision ? [{ id: 'sample-panel', publisher:'fixture',logicalId:'sample-panel',format:2, contributes: { workspaces: ['sample-panel'] } }] : []);
  return Response.json({ registry, revisions: revision ? { 'sample-panel': revision } : {}, styles: [] });
}
let unsubscribe: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden:false }));
  vi.mocked(loadClient).mockReset();
  vi.stubGlobal('fetch', fetchMock.mockReset());
  unsubscribe = officialPluginStore.subscribe(() => {});
});
afterEach(() => {
  unsubscribe();
  setRemoteAccess(null);
  changePluginSession(false);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function connect() {
  setRemoteAccess(visitor('甲'));
  changePluginSession(false);
  return refreshOfficialPlugins();
}

async function bootstrap() {
  const data = await response().json();
  data.registry.features[adapterTypes.search] = 'sample-search';
  return {...data, version:'version-1', access:visitor('甲'), clients:['sample-search'],
    revisions:{...data.revisions,'sample-search':'v1'}};
}

it('publishes authorized routes before search, continues version checks during a stalled import and ignores a late result', async () => {
  const register = vi.fn();
  let resolve!: () => void;
  const stalled = new Promise<void>(done => { resolve = done; });
  vi.mocked(loadClient).mockReturnValueOnce(stalled.then(() => ({register})));
  setRemoteAccess(visitor('甲'));
  const initial = await bootstrap();
  expect(changePluginSession(false, initial)).toBe(true);
  expect(current().ready).toBe(true);
  expect(current().registry.workspaces['sample-panel']).toBe('sample-panel');
  expect(current().searchId).toBe('');
  expect(fetchMock).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1500);
  expect(loadClient).not.toHaveBeenCalled();
  ensureSearch();
  fetchMock.mockImplementation(async () => new Response(null, {status:204}));
  await vi.advanceTimersByTimeAsync(15000);
  expect(fetchMock).toHaveBeenCalledTimes(5);
  expect(fetchMock.mock.calls[0][1]?.headers).toEqual({'X-DevKit-Plugin-Version':'version-1'});
  expect(loadClient).toHaveBeenCalledTimes(1);
  setRemoteAccess(visitor('乙'));
  expect(changePluginSession(false, initial)).toBe(false);
  resolve();
  await vi.advanceTimersByTimeAsync(6000);
  expect(register).not.toHaveBeenCalled();
  expect(loadClient).toHaveBeenCalledTimes(1);
  expect(current().ready).toBe(false);
});

it('retries optional search independently and rechecks the visible tab immediately', async () => {
  const register = vi.fn(() => ({setDesktopActions:vi.fn()}));
  vi.mocked(loadClient).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({register});
  setRemoteAccess(visitor('甲'));
  changePluginSession(false, await bootstrap());
  ensureSearch();
  Object.assign(document,{hidden:true});
  await vi.advanceTimersByTimeAsync(3100);
  expect(current().searchId).toBe('sample-search');
  expect(register).toHaveBeenCalledOnce();
  expect(current().error).toBe('');
  expect(fetchMock).not.toHaveBeenCalled();
  fetchMock.mockResolvedValueOnce(response(''));
  Object.assign(document,{hidden:false});
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(current().searchId).toBe('');
  expect(current().registry.workspaces['sample-panel']).toBeUndefined();
});

it('reads a full inventory when the manager opens before the startup request finishes', async () => {
  const request = vi.fn(async (_action: string, mode?: string) => ({
    registry: createPluginRegistry([]), revisions: {}, styles: [],
    plugins: [{ id: 'sample-panel', status: 'disabled', verificationPending: mode === 'startup' }],
  }));
  Object.assign(window, {devkitPlugins: {request}});
  const startup = refreshOfficialPlugins();
  expect(refreshOfficialPlugins()).toBe(startup);
  await startup;
  expect(request.mock.calls).toEqual([['snapshot', 'startup'], ['snapshot', undefined]]);
  expect(current().plugins[0].verificationPending).toBe(false);
});

it('reuses unchanged desktop registrations and coalesces bursts into one trailing read', async () => {
  const registry = createPluginRegistry([]);
  const revisions = {first:'1',second:'1'};
  const request = vi.fn(async () => ({registry, plugins:[], styles:[], clients:Object.keys(revisions), revisions:{...revisions}}));
  Object.assign(window,{devkitPlugins:{ request }});
  const register = vi.fn(() => ({tools:{}}));
  vi.mocked(loadClient).mockResolvedValue({register});
  await refreshOfficialPlugins();
  expect(current().error).toBe('');
  expect(register).toHaveBeenCalledTimes(2);
  revisions.first = '2';
  await Promise.all(Array.from({length:8}, () => refreshOfficialPlugins()));
  expect(request).toHaveBeenCalledTimes(3);
  expect(register).toHaveBeenCalledTimes(3);
  expect(loadClient).toHaveBeenLastCalledWith('first','2');
});

it('keeps a mounted route after offline and 503 responses, blocks writes and only removes it after a valid revocation', async () => {
  fetchMock.mockResolvedValueOnce(response()).mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(response())
    .mockResolvedValueOnce(Response.json({ ok: true })).mockResolvedValueOnce(response(''));
  await connect();
  const registry = current().registry;
  expect(registry.workspaces['sample-panel']).toBe('sample-panel');
  for (let attempt = 0; attempt < 2; attempt++) {
    await refreshOfficialPlugins();
    expect(current().registry).toBe(registry);
    expect(current().error).toMatch(/自动重试/);
    await expect(remoteRequest('sample-panel', 'upsert')).rejects.toThrow(/连接恢复/);
  }
  await refreshOfficialPlugins();
  expect(current().error).toBe('');
  expect(current().revisions['sample-panel']).toBe('v1');
  expect(await remoteRequest('sample-panel', 'upsert')).toEqual({ ok: true });
  await refreshOfficialPlugins();
  expect(current().registry.workspaces['sample-panel']).toBeUndefined();
});

it('locks on 401 or a cookie scope mismatch, retaining only the same visitor’s drafts', async () => {
  const expired = vi.fn(lockPluginSession);
  window.addEventListener('devkit:session-required', expired);
  fetchMock.mockResolvedValueOnce(response()).mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(response('v2')).mockResolvedValueOnce(Response.json({ access: visitor('乙') }));
  await connect();
  await refreshOfficialPlugins();
  expect(expired).toHaveBeenCalledTimes(1);
  await expect(remoteRequest('jar', 'get')).rejects.toThrow(/重新登录/);
  await vi.advanceTimersByTimeAsync(12000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(current().revisions['sample-panel']).toBe('v1');
  setRemoteAccess(visitor('甲'));
  changePluginSession(true);
  expect(current().revisions['sample-panel']).toBe('v1');
  await refreshOfficialPlugins();
  expect(current().revisions['sample-panel']).toBe('v2');
  await refreshOfficialPlugins();
  expect(expired).toHaveBeenCalledTimes(2);
  setRemoteAccess(null);
  changePluginSession(false);
  expect(current().ready).toBe(false);
  expect(current().revisions).toEqual({});
});

it.each([3500, 10000])('displays the first successful response after %i ms and polls only after completion', async duration => {
  fetchMock.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(response()), duration)));
  const first = connect();
  expect(refreshOfficialPlugins()).toBe(first);
  await vi.advanceTimersByTimeAsync(duration - 1);
  expect(current().ready).toBe(false);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  await first;
  expect(current().ready).toBe(true);
  await vi.advanceTimersByTimeAsync(2999);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('allows retry after the initial timeout instead of reporting empty access', async () => {
  fetchMock.mockImplementationOnce((_, options) => new Promise((_, reject) => {
    options?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  })).mockResolvedValueOnce(response());
  const first = connect();
  await vi.advanceTimersByTimeAsync(15000);
  await first;
  expect(current().ready).toBe(false);
  expect(current().error).toMatch(/超时/);
  await refreshOfficialPlugins();
  expect(current().ready).toBe(true);
});

it.each(['projectScopeId', 'draftIdentity'] as const)('locks a stale tab when %s changes with identical service grants', async key => {
  const expired = vi.fn(lockPluginSession);
  window.addEventListener('devkit:session-required', expired);
  const user = visitor('甲');
  user.services.projects.enabled = true;
  setRemoteAccess({ ...user, [key]: 'first' });
  changePluginSession(false);
  fetchMock.mockResolvedValueOnce(response())
    .mockResolvedValueOnce(Response.json({ access: { ...user, [key]: 'second' } }));
  await refreshOfficialPlugins();
  await refreshOfficialPlugins();
  expect(expired).toHaveBeenCalledTimes(1);
  await expect(remoteRequest('monitor', 'sources')).rejects.toThrow(/失效/);
});

it('ignores late success and late 401 after changing visitors', async () => {
  const expired = vi.fn();
  window.addEventListener('devkit:session-required', expired);
  for (const result of [response('stale'), new Response(null, { status: 401 })]) {
    let resolveOld!: (result: Response) => void;
    const old = new Promise<Response>(resolve => { resolveOld = resolve; });
    fetchMock.mockReturnValueOnce(old).mockResolvedValueOnce(response('new'));
    const first = connect();
    setRemoteAccess(visitor('乙'));
    changePluginSession(false);
    await refreshOfficialPlugins();
    resolveOld(result);
    await first;
    expect(current().revisions['sample-panel']).toBe('new');
    expect(expired).not.toHaveBeenCalled();
  }
});

it('protects each workspace of one plugin and never approves a failed save', async () => {
  const a = new DraftSession(), b = new DraftSession();
  const save = vi.fn(async () => false);
  a.publish('v1', { resource: 'first', data: 'alpha', save });
  b.publish('v1', { resource: 'second', data: 'beta' });
  const approve = vi.fn<Parameters<typeof registerDraftGuard>[2]>(async options => {
    options.alternative?.choose();
    return true;
  });
  const stopA = registerDraftGuard('documents', a, approve), stopB = registerDraftGuard('documents', b, approve);
  expect(await canReplace('other')).toBe(true);
  expect(await canReplace('documents')).toBe(false);
  expect(save).toHaveBeenCalledTimes(1);
  expect(a.read('v1')).toBe('alpha');
  save.mockResolvedValueOnce(true);
  expect(await canReplace('documents')).toBe(true);
  expect(approve).toHaveBeenCalledTimes(3);
  expect(a.read('v1')).toBeUndefined();
  expect(b.read('v1')).toBe('beta');
  stopA(); stopB();
});

it('preserves a cancelled draft and releases editor callbacks on an external update', async () => {
  const session = new DraftSession();
  const release = session.publish('review-v1', { resource: 'r1', data: 'local', save: vi.fn() });
  expect(await session.approve(async () => false)).toBe(false);
  release();
  expect(session.read('review-v1')).toBe('local');
  expect(session.read('review-v2')).toBeUndefined();
  expect(new DraftSession().read('review-v1')).toBeUndefined();
  expect(await session.approve(async options => {
    expect(options.alternative?.label).toMatch(/保留草稿/);
    return true;
  })).toBe(true);
  expect(session.read('review-v1')).toBeUndefined();
  session.publish('review-v1', { resource: 'r1', data: 'new edit' });
  expect(session.read('review-v1')).toBe('new edit');
});

it.each(['0 9 * * *', 'KEY=example', 'ws://example.test'])('consumes a selection only once and accepts an identical later selection of %s', text => {
  let selected: InputSeed | undefined;
  const select = () => oneTimeSeed<InputSeed>({ text }, update => {
    selected = typeof update === 'function' ? update(selected) : update;
  });
  const first = selected = select();
  first.consume();
  expect(selected).toBeUndefined();
  const second = selected = select();
  first.consume();
  expect(selected).toBe(second);
  second.consume();
  expect(selected).toBeUndefined();
});

it('does not discard an earlier section when another editor in the same plugin cancels', async () => {
  const first = new DraftSession(), second = new DraftSession();
  first.publish('v1', { resource: 'first', data: 'still here' });
  second.guards.add(Symbol('legacy modal'));
  const stopFirst = registerDraftGuard('shared', first, async () => true);
  const stopSecond = registerDraftGuard('shared', second, async () => false);
  expect(await canReplace('shared')).toBe(false);
  first.detach();
  expect(first.read('v1')).toBe('still here');
  stopSecond();
  expect(await canReplace('shared')).toBe(true);
  first.detach();
  expect(first.dirty).toBe(false);
  stopFirst();
});

it('identifies the affected workspace without including private draft keys or editor contents in the prompt', async () => {
  const session = new DraftSession();
  const data = { text: 'Private input' };
  session.publish('v1', { resource: '/private/source', data });
  expect(await session.approve(async options => {
    expect(options.context).toBe('Sample workspace');
    expect(JSON.stringify(options)).not.toMatch(/Private input|private\/source/);
    expect(options.alternative?.label).toBe('保留草稿并继续');
    return false;
  }, 'Sample workspace')).toBe(false);
  expect(session.read('v1')).toEqual(data);
  expect(session.dirty).toBe(true);
});

it('keeps earlier drafts when a linked plugin cancels, prompting each plugin only once', async () => {
  const first = new DraftSession(), second = new DraftSession();
  first.publish('v1', { resource: 'demo', data: 'not saved' });
  second.guards.add(Symbol('editor'));
  const accept = vi.fn(async () => true);
  const stopA = registerDraftGuard('palette', first, accept);
  const stopB = registerDraftGuard('drawing', second, async () => false);
  expect(await canReplace(['palette', 'palette', 'drawing'])).toBe(false);
  expect(accept).toHaveBeenCalledTimes(1);
  first.detach();
  expect(first.read('v1')).toBe('not saved');
  stopA(); stopB();
});

it('isolates shared password plugin snapshots across management changes', async () => {
  const ordinary = visitor('');
  const admin = { ...ordinary, remoteAdmin: true };
  const initial = await bootstrap();
  for (const [current, previous] of [[ordinary, admin], [admin, ordinary]]) {
    setRemoteAccess(current);
    expect(changePluginSession(false, { ...initial, access: previous })).toBe(false);
    expect(changePluginSession(false, { ...initial, access: current })).toBe(true);
  }
});
