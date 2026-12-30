import { describe, expect, it } from 'vitest';
import { emptySharingServices, sharingServices, visitorServices } from '../shared/sharing.mjs';
import { createPluginRegistry, type PluginRegistry } from '../shared/workspace-plugins.mjs';
import { registeredSharingServices, sharingChanges } from './Sharing';
import { projectScopeRows, scopedVisitor } from './VisitorProjectScope';
import { initialState } from '../shared/projects.mjs';
import {
  activeVisitors, batchVisitorGrants, changeVisitorGrant, copyVisitorAccess, effectiveVisitorAccess, sameVisitor, scopedServiceUpdate,
  serviceAudience, toggleVisitorAction, visitorGrantState, visitorProblem, type SharingService,
} from './sharing-grants';
import type { ProjectScope, SharingVisitor } from './project-api';

describe('visitor form validation', () => {
  const existing = { name: 'Café', hasPassword: true, services: emptySharingServices() };

  it('recognizes restored rows and keeps new credentials and project scopes dirty', () => {
    const saved = { ...existing, projectScope: { version: 1, mode: 'selected', allow: ['env:project'] } as ProjectScope };
    expect(sameVisitor(saved, structuredClone(saved))).toBe(true);
    expect(sameVisitor(saved, undefined)).toBe(false);
    const admin = { ...saved, remoteAdmin: true };
    expect(sameVisitor(saved, admin)).toBe(false);
    expect(copyVisitorAccess(admin, admin.services, []).remoteAdmin).toBeUndefined();
    expect(sameVisitor(saved, { ...saved, password: 'new-password' })).toBe(false);
    expect(sameVisitor(saved, { ...saved, hasPassword: false })).toBe(false);
    expect(sameVisitor(saved, { ...saved, projectScope: { version: 1, mode: 'selected', allow: [] } })).toBe(false);
    expect(sameVisitor(saved, changeVisitorGrant(saved, 'http', 'enabled', true))).toBe(false);
  });

  it('locates the second name after trimming and Unicode normalization', () => {
    for (const name of ['Café', ' Café ', 'Cafe\u0301']) {
      expect(visitorProblem([existing, { ...existing, name }])).toMatchObject({
        index: 1, field: 'name', message: expect.stringContaining('重复'),
      });
    }
    for (const name of ['  ', 'bad/name', '示'.repeat(49)]) {
      expect(visitorProblem([{ ...existing, name }])).toMatchObject({ index: 0, field: 'name' });
    }
    expect(visitorProblem([existing, { ...existing, name: '访客_2.测试-组' }])).toBeUndefined();
  });

  it('preserves a saved password only for an existing row, even when a new row reuses its name', () => {
    expect(visitorProblem([existing])).toBeUndefined();
    expect(visitorProblem([{ ...existing, password: '' }])).toBeUndefined();
    const replacement = { name: existing.name, services: emptySharingServices() };
    for (const password of [undefined, '', 'short']) {
      expect(visitorProblem([{ ...replacement, password }])).toMatchObject({ index: 0, field: 'password' });
    }
    expect(visitorProblem([{ ...existing, password: '1234567' }])).toMatchObject({ index: 0, field: 'password' });
    expect(visitorProblem([{ ...existing, password: 'p'.repeat(129) }])).toMatchObject({ index: 0, field: 'password' });
    expect(visitorProblem([{ ...replacement, password: '12345678' }])).toBeUndefined();
  });
});

describe('visitor permission changes', () => {
  const section: SharingService = {
    id: 'sample', name: '示例栏目', description: '',
    permissions: [
      { key: 'rename', label: '改名', detail: '', extension: true, risk: 'write' },
      { key: 'remove', label: '移除', detail: '', extension: true, risk: 'destructive' },
      // This extension uses a familiar name without declaring its risk.
      { key: 'edit', label: '编辑', detail: '', extension: true },
    ],
  };
  const { serviceCatalog } = registeredSharingServices({
    workspaces: { projects: 'core', transfer: 'core' }, tools: {}, features: {}, protocols: {},
  });
  const project = serviceCatalog.find(item => item.id === 'projects')!;
  function fixture() {
    const global = emptySharingServices([section]);
    global.sample = { enabled: true, rename: true, remove: false, edit: true };
    global.transfer = { enabled: true, edit: false };
    global.projects = { enabled: true, edit: true, probe: true, configBackup: true };
    const visitor: SharingVisitor = { name: 'reviewer', services: emptySharingServices([section]) };
    visitor.services.sample = { enabled: true, rename: true, remove: true, edit: true };
    visitor.services.transfer = { enabled: true, edit: true };
    return { visitor, global };
  }

  it('previews the live intersection without granting missing prerequisites or unverified plugin flags', () => {
    const { visitor, global } = fixture();
    const before = structuredClone(visitor);
    const [plugin, projects] = effectiveVisitorAccess(visitor, global, [section, project]);
    expect(plugin.allowed).toEqual(['改名']);
    expect(plugin.unavailable).toEqual(['移除', '编辑']);
    expect(projects.denied).toBe('访客未授权');
    expect(visitor).toEqual(before);
    visitor.services.projects = { ...global.projects };
    const [restricted] = effectiveVisitorAccess({ ...visitor, projectScope: { mode: 'selected', version: 1, allow: [] } }, global, [project]);
    expect(restricted).toMatchObject({ restricted: true, active: true, allowed: [] });
    global.projects.enabled = false;
    expect(effectiveVisitorAccess(visitor, global, [project])[0].denied).toBe('主机未开放');
    const remote = { id: 'lan-hosts', name: '连接', description: '', permissions: [{ key: 'files', label: '文件', detail: '' }] };
    visitor.services[remote.id] = global[remote.id] = { ...global[remote.id], enabled: true, files: true, terminal: false };
    expect(effectiveVisitorAccess(visitor, global, [remote])[0]).toMatchObject({ allowed: [], missing: ['文件（另需终端权限）'] });
  });

  it('limits a host preset to visible grants and leaves unavailable providers untouched', () => {
    const { global } = fixture();
    global.sample.retained = true;
    global.hidden = { enabled: true };
    const next = emptySharingServices([section]);
    next.sample = { enabled: true, rename: false, remove: true, edit: true, retained: false, unexpected: true };
    const changed = scopedServiceUpdate(global, next, [section]);
    expect(changed.sample).toEqual({ enabled: true, rename: false, remove: true, edit: false, retained: true });
    expect(changed.hidden).toBe(global.hidden);
    expect(changed.projects).toBe(global.projects);
    expect(global.sample).toMatchObject({ rename: true, remove: false, edit: true });
    expect(scopedServiceUpdate(global, next, [])).toEqual(global);
    next.sample.enabled = false;
    expect(scopedServiceUpdate(global, next, [section]).sample).toEqual({
      enabled: false, rename: false, remove: false, edit: false, retained: true,
    });
  });

  it('never reactivates a hidden permission when opening a section or mirroring access', () => {
    const { global, visitor } = fixture();
    visitor.services.sample = { enabled: false, retained: true };
    const host = scopedServiceUpdate(visitor.services, global, [section]);
    expect(host.sample).toMatchObject({ enabled: true, retained: false });
    for (const mode of ['mirror', 'readonly'] as const) {
      expect(batchVisitorGrants(visitor, global, [section], mode).services.sample)
        .toMatchObject({ enabled: true, retained: false });
    }
  });

  it('counts a paused operation as workspace access until the host disables the entire workspace', () => {
    const { visitor, global } = fixture();
    const visitors = [visitor, changeVisitorGrant(visitor, section.id, 'enabled', false)];
    expect(visitorGrantState(visitor, global, section).paused).toBe(true);
    expect(serviceAudience(visitors, global, section)).toEqual({ active: 1, paused: 0 });
    expect(activeVisitors(visitors, global, [section])).toBe(1);
    global.sample.enabled = false;
    expect(serviceAudience(visitors, global, section)).toEqual({ active: 0, paused: 1 });
    expect(activeVisitors(visitors, global, [section])).toBe(0);
    expect(activeVisitors(visitors, global, serviceCatalog)).toBe(2);
  });

  it('counts each visitor once across active sections and matches the host with an empty project selection', () => {
    const { visitor, global } = fixture();
    const granted = changeVisitorGrant(visitor, project.id, 'enabled', true);
    const limited = scopedVisitor(granted, { version: 1, mode: 'selected', allow: [] });
    const closed = scopedVisitor(granted, { version: 1, mode: 'closed' });
    const visitors = Array.from({ length: 30 }, (_, i) => ({ ...(i % 2 ? limited : closed), name: 'guest-' + i }));
    expect(serviceAudience(visitors, global, project)).toEqual({ active: 15, paused: 0 });
    expect(activeVisitors(visitors, global, [project])).toBe(15);
    expect(activeVisitors(visitors, global, [project, section])).toBe(30);
    expect(activeVisitors(visitors, global, [])).toBe(0);
    expect(activeVisitors([], global, serviceCatalog)).toBe(0);
    global.projects.enabled = false;
    expect(serviceAudience(visitors, global, project)).toEqual({ active: 0, paused: 15 });
  });

  it('distinguishes available permissions from active grants and flags paused sections and actions', () => {
    const { visitor, global } = fixture();
    const rename = section.permissions[0];
    expect(visitorGrantState(visitor, global, section)).toEqual({
      granted: true, active: true, paused: true, available: [rename], enabled: [rename],
    });
    visitor.services.sample = { enabled: false };
    expect(visitorGrantState(visitor, global, section)).toEqual({
      granted: false, active: false, paused: false, available: [rename], enabled: [],
    });
    visitor.services.sample.enabled = true;
    expect(visitorGrantState(visitor, global, section)).toMatchObject({ active: true, paused: false, enabled: [] });
    global.sample.enabled = false;
    expect(visitorGrantState(visitor, global, section)).toEqual({
      granted: true, active: false, paused: true, available: [], enabled: [],
    });
  });

  it('creates a fresh account from active, classified permissions only', () => {
    const { visitor, global } = fixture();
    const source = { ...visitor, password: 'newly-entered', hasPassword: true };
    visitor.services.sample.unknown = global.sample.unknown = true;
    visitor.services.hidden = global.hidden = { enabled: true, rename: true };
    global.transfer.enabled = false;
    const copy = copyVisitorAccess(source, global, [section, ...serviceCatalog]);
    const services = emptySharingServices([section]);
    services.sample = { enabled: true, rename: true, remove: false, edit: false };
    expect(copy).toEqual({ name: '', password: '', services, projectScope: { version: 1, mode: 'inherit' } });
    expect(visitorProblem([{ ...copy, name: 'new' }])).toMatchObject({ field: 'password' });
    copy.services.sample.rename = false;
    expect(source.services.sample.rename).toBe(true);
  });

  it('copies selected projects independently and keeps empty selections read-only', () => {
    const { visitor, global } = fixture();
    visitor.services.projects = { ...global.projects };
    for (const allow of [[], ['env:one']]) {
      const source = scopedVisitor(visitor, { version: 1, mode: 'selected', allow });
      expect(visitorGrantState(source, global, project)).toEqual({
        granted: true, active: true, paused: false, available: [], enabled: [],
      });
      const copy = copyVisitorAccess(source, global, [project]);
      expect(copy.projectScope).toEqual(source.projectScope);
      expect(copy.services.projects).toEqual({ enabled: true, edit: false, probe: false, configBackup: false });
      if (copy.projectScope?.mode === 'selected') copy.projectScope.allow.push('env:two');
      expect(allow).not.toContain('env:two');
    }
  });

  it('does not reopen closed projects or retain paused selections for future grants', () => {
    const { visitor, global } = fixture();
    visitor.services.projects = { ...global.projects };
    const legacy = copyVisitorAccess(visitor, global, [project]);
    expect(legacy.projectScope).toEqual({ version: 1, mode: 'inherit' });
    expect(legacy.services.projects).toEqual(global.projects);
    const closed = scopedVisitor(visitor, { version: 1, mode: 'closed' });
    const copy = copyVisitorAccess(closed, global, [project]);
    expect(copy.services.projects.enabled).toBe(false);
    expect(copy.projectScope).toEqual(closed.projectScope);
    global.projects.enabled = false;
    const limited = scopedVisitor(visitor, { version: 1, mode: 'selected', allow: ['env:one'] });
    const paused = copyVisitorAccess(limited, global, [project]);
    expect(paused.services.projects.enabled).toBe(false);
    expect(paused.projectScope).toEqual({ version: 1, mode: 'selected', allow: [] });
  });

  it('reopens a disabled section without resurrecting any previous write grants', () => {
    const { visitor } = fixture();
    const off = changeVisitorGrant(visitor, 'sample', 'enabled', false);
    const on = changeVisitorGrant(off, 'sample', 'enabled', true);
    expect(off.services.sample.enabled).toBe(false);
    expect(sharingServices(on, [section]).sample).toEqual({ enabled: true, rename: false, remove: false, edit: false });
    expect(visitor.services.sample.rename).toBe(true);
  });

  it('can grant a specific action directly without activating unrelated flags or changing other sections', () => {
    const { visitor, global } = fixture();
    visitor.services.sample.enabled = false;
    const next = toggleVisitorAction(visitor, global, section, 'rename');
    expect(next.services.sample).toEqual({ enabled: true, rename: true, remove: false, edit: false });
    expect(next.services.transfer).toBe(visitor.services.transfer);
    expect(visitor.services.sample.enabled).toBe(false);
    const revoked = toggleVisitorAction(next, global, section, 'rename');
    expect(revoked.services.sample).toEqual({ enabled: true, rename: false, remove: false, edit: false });
  });

  it('can remove paused grants but never enables unsupported, suspended or out-of-scope actions', () => {
    const { visitor, global } = fixture();
    const next = toggleVisitorAction(visitor, global, section, 'remove');
    expect(next.services.sample.remove).toBe(false);
    expect(toggleVisitorAction(next, global, section, 'remove')).toBe(next);
    const off = changeVisitorGrant(next, section.id, 'enabled', false);
    expect(toggleVisitorAction(off, global, section, 'edit')).toBe(off);
    expect(toggleVisitorAction(off, global, section, 'unknown')).toBe(off);
    global.sample.enabled = false;
    expect(toggleVisitorAction(off, global, section, 'rename')).toBe(off);
    for (const scope of [{ mode: 'selected', allow: ['env:one'] }, { mode: 'closed' }] as const) {
      const scoped = scopedVisitor(visitor, scope.mode === 'selected'
        ? { version: 1, mode: scope.mode, allow: [...scope.allow] } : { version: 1, mode: scope.mode });
      expect(toggleVisitorAction(scoped, global, project, 'edit')).toBe(scoped);
    }
  });

  it('can revoke an individual permission while the host has paused it', () => {
    const { visitor, global } = fixture();
    global.sample.rename = false;
    expect(visitorServices(global, visitor.services).sample.rename).toBe(false);
    const revoked = changeVisitorGrant(visitor, section.id, 'rename', false);
    global.sample.rename = true;
    expect(visitorServices(global, visitor.services).sample.rename).toBe(true);
    expect(visitorServices(global, revoked.services).sample.rename).toBe(false);
    expect(revoked.services.sample.enabled).toBe(true);
  });

  it('leaves paused sections untouched during grants but can explicitly clear them', () => {
    const { visitor, global } = fixture();
    global.sample.enabled = false;
    for (const mode of ['readonly', 'mirror'] as const) {
      expect(batchVisitorGrants(visitor, global, [section], mode).services.sample).toEqual(visitor.services.sample);
    }
    const cleared = batchVisitorGrants(visitor, global, [section], 'clear');
    global.sample.enabled = true;
    expect(visitorServices(global, cleared.services).sample.enabled).toBe(false);
    expect(cleared.services.transfer).toEqual(visitor.services.transfer);
  });

  it.each(['readonly', 'mirror', 'clear'] as const)('applies %s only to shown sections without widening project scope', mode => {
    const { visitor, global } = fixture();
    const scope: ProjectScope = { version: 1, mode: 'selected', allow: ['profile-a:one'] };
    const limited = scopedVisitor(visitor, scope);
    const changed = batchVisitorGrants(limited, global, [section, project], mode);
    expect(changed.services.sample).toEqual({ enabled: mode !== 'clear', rename: mode === 'mirror', remove: false, edit: false });
    expect(changed.services.transfer).toEqual({ enabled: true, edit: true });
    expect(changed.projectScope).toEqual(scope);
    expect(changed.services.projects).toEqual({ enabled: mode !== 'clear', edit: false, probe: false, configBackup: false });
    expect(global.sample.edit).toBe(true);
    expect(limited.services.sample.remove).toBe(true);
  });

  it('keeps closed projects closed during mirror and reopens them with an empty selection only on explicit action', () => {
    const { visitor, global } = fixture();
    const closed = scopedVisitor(visitor, { version: 1, mode: 'closed' });
    const mirrored = batchVisitorGrants(closed, global, [project], 'mirror');
    expect(mirrored.services.projects.enabled).toBe(false);
    const reopened = changeVisitorGrant(mirrored, 'projects', 'enabled', true);
    expect(reopened.projectScope).toEqual({ version: 1, mode: 'selected', allow: [] });
    expect(reopened.services.projects).toEqual({ enabled: true, edit: false, probe: false, configBackup: false });
  });
});

it('counts only effective permission changes, including revocation by disabling the service', () => {
  const catalog = [{ id: 'http', name: '接口', description: '', permissions: [{ key: 'send', label: '发送', detail: '' }] }];
  const source = emptySharingServices(catalog);
  const target = emptySharingServices(catalog);
  source.http.send = true;
  expect(sharingChanges(catalog, source, target)).toEqual([]);
  target.http.enabled = true;
  target.http.send = true;
  expect(sharingChanges(catalog, source, target)[0].added).toEqual(['查看', '发送']);
  expect(sharingChanges(catalog, target, source)[0].removed).toEqual(['查看', '发送']);
});

describe('project visibility in visitor settings', () => {
  it('retains a scoped empty selection and strips incompatible rights during bulk grants', () => {
    const services = emptySharingServices();
    services.projects = { enabled: true, edit: true, probe: true, configBackup: true };
    const visitor = { name: 'reviewer', services };
    expect(scopedVisitor(visitor).services.projects).toEqual(services.projects);
    const selected = scopedVisitor(visitor, { version: 1, mode: 'selected', allow: [] });
    expect(selected.projectScope).toMatchObject({ mode: 'selected', allow: [] });
    expect(selected.services.projects).toEqual({ enabled: true, edit: false, probe: false, configBackup: false });
    expect(scopedVisitor(visitor, { version: 1, mode: 'closed' }).services.projects.enabled).toBe(false);
  });
  it('shows same-named projects in distinct profiles without copying host variables or paths to the picker', () => {
    const data = initialState();
    const a = data.profiles[0];
    a.projects = [{ id: 'one', name: '订单', code: 'ABC', group: '服务', enabled: true, description: '', query: [], url: 'http://private/' }];
    data.profiles.push({ ...a, id: 'second', name: '测试' });
    const rows = projectScopeRows(data);
    expect(rows.map(row => row.id)).toEqual(['default:one', 'second:one']);
    expect(rows[1].filter).toContain('测试 订单 abc 服务');
    expect(JSON.stringify(rows)).not.toMatch(/private|127\.0\.0\.1/);
  });
});

const core: PluginRegistry = {
  workspaces: { projects: 'core', 'lan-hosts': 'core' }, tools: {}, features: {},
  protocols: { ssh: 'core', sftp: 'core', share: 'core' },
};
function withHandbooks(manual:boolean):PluginRegistry {
  const workspaces=['topic','reference'];
  const handbookEdit = { id: 'edit', label: '编辑', risk: 'write' };
  const pack={id:'handbooks',logicalId:'handbooks',publisher:'fixture',format:2,service:{},contributes:{workspaces},
    permissions: [handbookEdit],
    desktop:workspaces.map(id=>({id,group:'workspaces',name:id,description:'手册',
      whenFeature:{id:'extra-guide',sharingDescription:'扩展 命令手册'}}))};
  const registry=createPluginRegistry([pack,...(manual?[{id:'manual',publisher:'fixture',logicalId:'manual',format:2,contributes:{features:['extra-guide']}}]:[])]);
  return {
  ...core, sharing:registry.sharing,features:registry.features,
  workspaces: { ...core.workspaces, topic: 'handbooks', 'reference': 'handbooks' },
  protocols: { ...core.protocols, sample: 'surface' },
  protocolGrants:{inspect:{key:'inspect',owner:'example/surface',label:'查看画面',detail:'仅查看',risk:'read'}},
  };
}
const extended=withHandbooks(false);

describe('sharing grants follow registered workspaces and protocols', () => {
  it('does not grant same-named destructive or unclassified plugin rights through edit and collaboration presets', () => {
    const registry = withHandbooks(false);
    const { topic, reference } = registry.sharing!;
    topic.collaborationPreset = reference.collaborationPreset = true;
    const modes = ['edit','collab'] as const;
    for (const entry of [topic, reference]) entry.permissions[0].presets = [...modes];
    topic.permissions = topic.permissions.map(p => ({ ...p,risk:'destructive' }));
    for (const mode of modes) {
      const result = registeredSharingServices(registry).preset(mode);
      expect(result.topic).toMatchObject({enabled:true,edit:false});
      expect(result.reference).toMatchObject({enabled:true,edit:true});
      expect(result.projects).toMatchObject({enabled:true,edit:true});
    }
    expect(registeredSharingServices(registry).preset('full').topic).toMatchObject({enabled:true, edit:true});
    Reflect.deleteProperty(topic.permissions[0],'risk');
    for (const mode of ['edit','collab','full'] as const)
      expect(registeredSharingServices(registry).preset(mode).topic).toMatchObject({enabled:true, edit:false});
  });
  it('uses the signed preset regardless of the field name and keeps newly discovered services off', () => {
    const registry = withHandbooks(false);
    const { topic } = registry.sharing!;
    const mode = 'edit';
    const rename = {key:'retitle', label:'改名', detail:'仅名称', risk:'write', presets:[mode]};
    topic.permissions.push(rename);
    const {preset} = registeredSharingServices(registry);
    expect(preset(mode).topic).toMatchObject({enabled:true,retitle:true,edit:false});
    expect(preset(mode,{projects:{enabled:true}} as Parameters<typeof preset>[1]).topic)
      .toMatchObject({enabled:false,retitle:false,edit:false});
  });
  it('offers only registered sections, permissions and descriptions', () => {
    const { serviceCatalog: base } = registeredSharingServices(core);
    expect(base.map(s => s.id)).toEqual(['projects', 'lan-hosts']);
    const labels = base.find(s => s.id === 'lan-hosts')!.permissions.map(p => p.label);
    expect(labels).toContain('使用 SSH 终端');
    expect(labels).toContain('SFTP 文件');
    expect(labels).not.toContain('查看画面');

    const { serviceCatalog } = registeredSharingServices(extended);
    expect(serviceCatalog.map(s => s.id)).toContain('topic');
    expect(serviceCatalog.find(s => s.id === 'reference')?.description).not.toContain('扩展');
    const registered = serviceCatalog.find(s => s.id === 'lan-hosts')!.permissions.map(p => p.label);
    expect(registered).toEqual(expect.arrayContaining(['使用 SSH 终端', 'SFTP 文件', '查看画面']));
    const withManual = registeredSharingServices(withHandbooks(true));
    expect(withManual.serviceCatalog.find(s => s.id === 'reference')?.description).toContain('扩展');
  });

  it('preserves unregistered grants across bulk edits and updates them again after registration', () => {
    const current = emptySharingServices(registeredSharingServices(extended).serviceCatalog);
    current.topic = { enabled: true, edit: true };
    current['lan-hosts'] = { ...current['lan-hosts'], enabled: true, inspect: true, terminal: true };
    const next = emptySharingServices(registeredSharingServices(extended).serviceCatalog);
    next['lan-hosts'].enabled = true;
    next['reference'].enabled = true;
    const changed = registeredSharingServices(core).applyAvailable(current, next);
    expect(changed.topic).toEqual(current.topic);
    expect(changed['reference'].enabled).toBe(false);
    expect(changed['lan-hosts']).toMatchObject({ enabled: true, inspect: true, terminal: false });
    expect(current['lan-hosts'].terminal).toBe(true);
    expect(registeredSharingServices(extended).applyAvailable(changed, next)).toEqual(next);
  });
});
