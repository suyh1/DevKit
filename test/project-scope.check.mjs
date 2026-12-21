import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import path from 'node:path'
import { initialState, validateState, exportState } from '../shared/projects.mjs'
import { projectView } from '../server/project-access.mjs'
import { restoreVisitor, storeVisitor, updateVisitors } from '../server/sharing-visitors.mjs'
import { emptySharingServices, sameSharingGrants, sessionServices } from '../shared/sharing.mjs'
import { createProjectStore } from '../server/project-store.mjs'
import { createProjectHost } from '../server/project-host.mjs'
import { createMonitorManager } from '../server/monitor-manager.mjs'

const selected = (...allow) => ({ version: 1, mode: 'selected', allow })
const forbidden = /beta|archive-only|private|do-not-disclose|service-name|denied-watch|hidden-description|hidden-path/
function fixture() {
  const state = initialState()
  const a = state.profiles[0]
  a.description = 'hidden-description'
  a.variables.push({ key: 'private', value: 'do-not-disclose.example' })
  const entry = (id, host) => ({
    id, name: id, code: id, group: '', description: '', url: 'https://{{' + host + '}}',
    query: [{ id: 'unused', key: 'private', value: 'hidden-path', enabled: false }],
    enabled: true, resources: { jar: 'service-name', monitor: 'denied-watch' },
  })
  a.projects = [entry('alpha', 'host'), entry('beta', 'private')]
  state.profiles.push({ ...structuredClone(a), id: 'archive', name: 'archive-only' })
  const services = emptySharingServices()
  services.projects = { enabled: true, edit: true, probe: true, configBackup: true }
  services.monitor = { enabled: true, edit: true, control: true }
  return { state: validateState(state), services }
}

test('selected projection hides profile metadata, inactive query, version and disabled links before search, counts and export', () => {
  const { state, services } = fixture()
  const view = scope => projectView(state, services, scope)
  const visible = view(selected('default:alpha'))
  assert.deepEqual(visible.profiles.flatMap(p => p.projects.map(item => item.name)), ['alpha'])
  assert.equal(visible.profiles[0].projects[0].url, 'https://127.0.0.1/')
  assert.doesNotMatch(exportState(visible), forbidden)
  const b = view(selected('archive:beta'))
  assert.equal(b.profiles.length, 1)
  assert.equal(b.profiles[0].id, 'archive')
  assert.doesNotMatch(JSON.stringify(b), /alpha|default/)
  for (const scope of [null, { version: 2, mode: 'inherit' }, { mode: 'unknown' }, selected(), selected('alpha'), { version: 1, mode: 'closed' }])
    assert.deepEqual(view(scope).profiles, [])
  assert.deepEqual(projectView(state, emptySharingServices(), selected('default:alpha')).profiles, [])
  assert.deepEqual(view(undefined), view({ version: 1, mode: 'inherit' }))
  state.revision += 1
  state.profiles[0].projects[1].name = 'renamed'
  assert.deepEqual(view(selected('default:alpha')), visible)
})

test('visitor policy rejects malformed writes and fails closed on unknown stored versions or an older host', async () => {
  const { services } = fixture()
  const [visitor] = await updateVisitors([{ name: 'test', password: 'fixture-only', services, projectScope: selected('default:alpha') }])
  assert.deepEqual(visitor.services.projects, { enabled: true, edit: false, probe: false, configBackup: false })
  assert.deepEqual(await updateVisitors([{ name: 'test', services }], [visitor]), [visitor])
  for (const projectScope of [null, selected('alpha'), { version: 2, mode: 'inherit' }, { mode: 'inherit' }]) {
    await assert.rejects(() => updateVisitors([{ name: 'test', services, projectScope }], [visitor]), /项目范围/)
    assert.equal(restoreVisitor({ ...visitor, projectScope }).services.projects.enabled, false)
  }
  const masked = storeVisitor(visitor)
  assert.equal(masked.services.projects.enabled, false)
  assert.deepEqual(restoreVisitor(masked), visitor)
})

async function serve(t, pluginServices) {
  const root = await mkdtemp(path.join(tmpdir(), 'devkit-project-scope-'))
  let store, host, monitor
  t.after(async () => {
    await host?.stop()
    await monitor?.close()
    await store?.close()
    await rm(root, { recursive: true, force: true })
  })
  await mkdir(path.join(root, '.vite'))
  await writeFile(path.join(root, 'portal.html'), 'test')
  await writeFile(path.join(root, '.vite/manifest.json'), JSON.stringify({ 'portal.html': { file: 'portal.html' } }))
  store = await createProjectStore(path.join(root, 'configs'))
  const { services, state } = fixture()
  await store.save(state, 0)
  monitor = await createMonitorManager(root, { projects: () => store, auto: false })
  const server = createServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  await new Promise(resolve => server.close(resolve))
  const options = { host: '127.0.0.1', port, allowDefault: false, services }
  const origin = 'http://127.0.0.1:' + port
  const name = 'visitor', password = 'fixture-only'
  let pause
  async function start() {
    await host?.stop()
    host = await createProjectHost({ ...store, async get() {
      const data = await store.get()
      if (pause) await pause()
      return data
    } }, root, { monitor: () => monitor, pluginServices })
  }
  await start()
  function call(cookie, route, body, method = body === undefined ? 'GET' : 'POST', headers = {}) {
    return fetch(origin + '/api/' + route, {
      method, headers: { origin, cookie, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    })
  }
  return {
    store, services, monitor,
    publish: input => host.start({ ...options, ...input }),
    audit: () => host.audit(),
    apply: projectScope => host.start({ ...options, visitors: [{ name, password: host.status().visitors.length ? '' : password, services, projectScope }] }),
    status: () => host.status(),
    restart: async desktop => { await start(); await host.start(desktop ? await store.settings() : options) },
    anonymous: (...args) => call('', ...args),
    async login(headers, visitor = name) {
      const response = await call('', 'sharing/login', { visitor, password }, 'POST', headers)
      assert.equal(response.status, 200)
      const cookie = response.headers.get('set-cookie').split(';')[0]
      return { session: await response.json(), call: (...args) => call(cookie, ...args) }
    },
    pauseGet(fn) { pause = fn },
  }
}

test('saving one visitor after registry changes keeps unrelated sessions and their portal grants intact', async t => {
  const declarations = {
    sample: { id: 'sample', owner: 'fixture/sample', permissions: [{ key: 'retitle' }, { key: 'sort' }] },
  }
  const f = await serve(t, { declarations: () => declarations })
  f.services.sample = { enabled: true, retitle: true, sort: true }
  await f.publish({ visitors: ['visitor', 'other'].map(name => ({ name, password: 'fixture-only', services: f.services })) })
  const first = await f.login(), other = await f.login(undefined, 'other')

  declarations.sample.permissions.reverse()
  declarations.sample.permissions.push({ key: 'comment' })
  declarations.extra = { id: 'extra', owner: 'fixture/extra', permissions: [] }
  const draft = f.status()
  assert.equal(draft.services.extra.enabled, false)
  assert.equal(draft.visitors[0].services.sample.comment, false)
  draft.visitors[1].services.sample.retitle = false
  await f.publish(draft)
  const current = await (await first.call('sharing/session')).json()
  assert.equal(current.authenticated, true)
  assert.equal(sameSharingGrants(sessionServices(first.session), sessionServices(current)), true)
  assert.equal((await other.call('official-plugins')).status, 401)
  const revoked = async () => (await f.audit()).filter(row => row.action === 'visitor.update').map(row => row.visitor)
  assert.deepEqual(await revoked(), ['other'])

  // A password change still invalidates the affected session without changing any grants.
  const replacement = await f.login(undefined, 'other')
  assert.equal(sameSharingGrants(sessionServices(first.session), sessionServices(replacement.session)), false)
  const passwordEdit = f.status()
  passwordEdit.visitors[1].password = 'fixture-replacement'
  await f.publish(passwordEdit)
  assert.equal((await replacement.call('official-plugins')).status, 401)
  assert.equal((await first.call('official-plugins')).status, 200)

  // Publishing the same grants under a different owner invalidates existing sessions.
  const reassigned = f.status()
  declarations.sample.owner = 'fixture/replacement'
  await f.publish(reassigned)
  assert.equal((await first.call('official-plugins')).status, 401)
  assert.ok((await revoked()).includes('visitor'))
})

test('active protocol grants remain tied to their provider while new disabled permissions have no effect', () => {
  const before = emptySharingServices()
  Object.assign(before['lan-hosts'], { enabled: true, inspect: true })
  const after = structuredClone(before)
  after['lan-hosts'].preview = false
  const providers = { 'lan-hosts.inspect': 'fixture/inspect' }
  const expanded = { ...providers, 'lan-hosts.preview': 'fixture/preview' }
  assert.equal(sameSharingGrants(before, after, providers, expanded), true)
  assert.equal(sameSharingGrants(after, before, expanded, providers), true)
  assert.equal(sameSharingGrants(before, after, providers, { ...expanded, 'lan-hosts.inspect': 'fixture/other' }), false)
  after['lan-hosts'].preview = true
  assert.equal(sameSharingGrants(before, after), false)
  assert.equal(sameSharingGrants(after, before), false)
})

test('bootstrap and conditional polls check the authenticated identity, scope and current publication', async t => {
  const f = await serve(t)
  const bootstrap = { 'X-DevKit-Plugin-Snapshot':'1' }
  await f.apply(selected('default:alpha'))
  const guest = await (await f.anonymous('sharing/session', undefined, 'GET', bootstrap)).json()
  assert.equal(guest.pluginSnapshot, undefined)
  const {session,call} = await f.login(bootstrap)
  const snapshot = session.pluginSnapshot
  assert.equal(snapshot.access.visitor, session.visitor)
  assert.equal(snapshot.access.projectScopeId, session.projectScopeId)
  assert.deepEqual(snapshot.access.services, session.services)
  assert.deepEqual((await (await call('sharing/session',undefined,'GET',bootstrap)).json()).pluginSnapshot, snapshot)
  assert.deepEqual(await (await call('official-plugins')).json(), snapshot)
  const conditional = { 'X-DevKit-Plugin-Version':snapshot.version }
  const unchanged = await call('official-plugins', undefined, 'GET', conditional)
  assert.equal(unchanged.status, 204)
  assert.equal(unchanged.headers.get('cache-control'),'no-store')
  assert.equal(await unchanged.text(),'')
  const summary = await (await call('projects/state?summary=1')).json()
  assert.deepEqual(summary,{profiles:[{id:'default',name:fixture().state.profiles[0].name,projects:[{id:'alpha',name:'alpha'}]}]})
  await f.apply(selected('default:beta'))
  assert.equal((await call('official-plugins', undefined, 'GET', conditional)).status,401)
  const other = await f.login(bootstrap)
  assert.notEqual(other.session.pluginSnapshot.version, snapshot.version)
  assert.equal((await other.call('official-plugins', undefined, 'GET', conditional)).status,200)
})

test('real HTTP grant survives both startup paths, masks old clients and closes edit/probe/snapshots/config backup', async t => {
  const f = await serve(t)
  await f.apply()
  assert.equal(f.status().visitors[0].projectScope, undefined)
  const legacy = await f.login()
  assert.match(await (await legacy.call('projects/state')).text(), /beta/)
  await f.apply(selected('default:alpha'))
  const disk = await f.store.settings()
  assert.equal(disk.visitors[0].services.projects.enabled, false)
  assert.equal(disk.beforeProjectScopes.visitors[0].projects.edit, true)
  assert.doesNotMatch(JSON.stringify(disk.beforeProjectScopes), /fixture-only|hash|salt/)
  assert.equal((await legacy.call('projects/state')).status, 401)
  for (const desktop of [true, false]) {
    await f.restart(desktop)
    assert.deepEqual(f.status().visitors[0].projectScope, selected('default:alpha'))
    const { session, call } = await f.login()
    assert.equal(session.role, 'viewer')
    assert.equal(session.services.projects.configBackup, false)
    assert.equal((await (await call('sharing/session')).json()).projectScopeId, session.projectScopeId)
    assert.equal((await (await call('official-plugins')).json()).access.projectScopeId, session.projectScopeId)
    assert.doesNotMatch(JSON.stringify(session), /default:alpha|beta/)
    const data = await (await call('projects/state?profile=archive&project=beta')).json()
    assert.equal(data.profiles[0].projects[0].name, 'alpha')
    assert.doesNotMatch(JSON.stringify(data), forbidden)
    for (const request of [['projects/state', {}, 'PUT'], ['projects/probe', {}], ['projects/snapshots'], ['projects/snapshot', {}],
      ['projects/backup', {}], ['projects/restore', {}], ['sharing/configs.zip']]) {
      assert.equal((await call(...request)).status, 403, request[0])
    }
  }
})

test('revocation blocks a response already being read, including an A to B change with identical service rights', async t => {
  const f = await serve(t)
  await f.apply(selected('default:alpha'))
  const a = await f.login()
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  f.pauseGet(() => { started.resolve(); return release.promise })
  const pending = a.call('projects/state')
  await started.promise
  await f.apply(selected('archive:beta'))
  release.resolve()
  const expired = await pending
  assert.equal(expired.status, 401)
  assert.doesNotMatch(await expired.text(), /alpha|beta/)
  assert.equal((await a.call('official-plugins')).status, 401)
  const b = await f.login()
  assert.notEqual(b.session.projectScopeId, a.session.projectScopeId)
  assert.doesNotMatch(await (await b.call('projects/state')).text(), /alpha|default/)
  await f.apply(selected())
  const empty = await f.login()
  assert.deepEqual((await (await empty.call('projects/state')).json()).profiles, [])
  await f.apply({ version: 1, mode: 'closed' })
  const closed = await f.login()
  assert.equal((await closed.call('projects/state')).status, 404)
})

test('monitor source lookup, runtime, reverse links, actions and stale references honor the same profile-scoped selection', async t => {
  const f = await serve(t)
  const first = { id: 'allowed-watch', name: 'allowed-watch', enabled: false, type: 'http',
    source: { type: 'project', profileId: 'default', projectId: 'alpha' } }
  const second = { ...first, id: 'denied-watch', name: 'denied-watch',
    source: { type: 'project', profileId: 'archive', projectId: 'alpha' } }
  await f.monitor.request('upsert', { revision: 0, monitor: first })
  await f.monitor.request('upsert', { revision: 1, monitor: second })
  await f.apply(selected('default:alpha'))
  const { call } = await f.login()
  const read = async action => (await call('monitor/' + action, {})).json()
  const sources = await read('sources')
  assert.equal(sources.length, 1)
  assert.equal(sources[0].source.profileId, 'default')
  assert.doesNotMatch(JSON.stringify(sources), forbidden)
  const view = await read('get')
  assert.deepEqual(view.monitors.map(m => m.id), ['allowed-watch'])
  assert.doesNotMatch(JSON.stringify(view), forbidden)
  assert.doesNotMatch(await (await call('projects/state')).text(), forbidden)
  for (const action of ['upsert', 'remove', 'toggle', 'check']) {
    const response = await call('monitor/' + action, { revision: 2, id: second.id, monitor: { ...first, id: second.id }, enabled: true })
    assert.equal(response.status, 403, action)
  }
  for (const scope of [selected(), { version: 1, mode: 'closed' }]) {
    await f.apply(scope)
    assert.equal((await call('monitor/sources', {})).status, 401)
    const viewer = await f.login()
    assert.deepEqual(await (await viewer.call('monitor/sources', {})).json(), [])
    assert.equal((await (await viewer.call('monitor/get', {})).json()).monitors.length, 0)
    assert.equal((await viewer.call('monitor/check', { id: first.id })).status, 403)
    assert.equal((await viewer.call('monitor/upsert', { revision: 2, monitor: { ...first, id: 'copy' } })).status, 403)
  }
  await f.apply(selected('default:alpha'))
  const active = await f.login()
  const data = await f.store.get()
  data.profiles[0].projects = []
  await f.store.save(data, data.revision)
  assert.equal((await (await active.call('monitor/get', {})).json()).monitors.length, 0)
  assert.deepEqual(await (await active.call('monitor/sources', {})).json(), [])
})
