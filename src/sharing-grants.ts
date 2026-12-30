import { emptySharingServices, visitorName, visitorServices, type SharingServices } from '../shared/sharing.mjs';
import type { Sharing, SharingVisitor } from './project-api';
import { scopedVisitor } from './VisitorProjectScope';

type SharingPermission = { key:string; label:string; detail:string; extension?:boolean; risk?:string; presets?:string[] };
export type SharingService = { id:string; name:string; description:string; readLabel?:string; collaborationPreset?:boolean;
  permissions:readonly SharingPermission[] };

export function passwordAdminAvailable(value: Sharing, secret = '') {
  return value.allowDefault !== false && (value.hasPassword === true || secret.length >= 8);
}

// Both login selectors pass through here. An undone mode change must never
// silently reinstate a grant for everyone who has the shared password.
export function sharingDraft(value: Sharing, secret = ''): Sharing {
  return value.passwordRemoteAdmin === true && !passwordAdminAvailable(value, secret)
    ? { ...value, passwordRemoteAdmin: false } : value;
}

export function sharingFields(value: Sharing, secret = '') {
  return {
    host: value.host, port: value.port, services: value.services, autoStart: value.autoStart,
    password: value.allowDefault === false ? '' : secret, allowDefault: value.allowDefault !== false,
    passwordRemoteAdmin: sharingDraft(value, secret).passwordRemoteAdmin === true,
    visitors: value.visitors, tls: value.tls,
  };
}

// An extension key may also be a built-in permission name. Never infer its risk from that spelling.
export function allowPreset(perm:SharingPermission, full=false) {
  return !perm.extension || perm.risk === 'write' || (full && (perm.risk === 'read' || perm.risk === 'destructive'));
}

// A preset may contain every workspace. Only replace the fields displayed in
// the current results, preserving grants from temporarily unavailable providers.
export function scopedServiceUpdate(current: SharingServices, next: SharingServices, visible: readonly SharingService[]): SharingServices {
  const result = { ...current };
  for (const { id, permissions } of visible) {
    const update = next[id];
    const grant: SharingServices[string] = { ...current[id], enabled: update?.enabled === true };
    // A newly granted section starts clean, even if stale flags from an
    // unavailable extension were present on its inactive record.
    if (grant.enabled && !current[id]?.enabled)
      for (const key of Object.keys(grant)) if (key !== 'enabled') grant[key] = false;
    for (const permission of permissions) {
      grant[permission.key] = grant.enabled && allowPreset(permission, true) && update[permission.key] === true;
    }
    result[id] = grant;
  }
  return result;
}

function hasVisitorGrant(visitor: SharingVisitor, id: string) {
  return visitor.services[id]?.enabled === true && (id !== 'projects' || visitor.projectScope?.mode !== 'closed');
}

export function serviceAudience(visitors: readonly SharingVisitor[], services: SharingServices, item: SharingService) {
  let count = 0;
  for (const visitor of visitors) if (hasVisitorGrant(visitor, item.id)) count++;
  return services[item.id]?.enabled === true ? { active: count, paused: 0 } : { active: 0, paused: count };
}

export function activeVisitors(visitors: readonly SharingVisitor[], services: SharingServices, catalog: readonly SharingService[]) {
  let count = 0;
  for (const visitor of visitors) {
    if (catalog.some(({ id }) => services[id]?.enabled === true && hasVisitorGrant(visitor, id))) count++;
  }
  return count;
}

export function visitorGrantState(visitor: SharingVisitor, global: SharingServices, { id, permissions }: SharingService) {
  const host = global[id], service = visitor.services[id];
  const scope = id === 'projects' ? visitor.projectScope : undefined;
  const granted = service?.enabled === true;
  const active = host?.enabled === true && hasVisitorGrant(visitor, id);
  const canGrant = (permission: SharingPermission) => host?.enabled === true && (!scope || scope.mode === 'inherit') &&
    allowPreset(permission, true) && host[permission.key] === true;
  const available = permissions.filter(canGrant);
  const enabled = active ? available.filter(p => service[p.key] === true) : [];
  const paused = granted && (!active || permissions.some(p => service[p.key] === true && !canGrant(p)));
  return { granted, active, paused, available, enabled };
}

// Mirror the host's intersection. The preview never changes stored choices,
// reopens paused grants, or enables a prerequisite on the visitor's behalf.
export function effectiveVisitorAccess(visitor: SharingVisitor, host: SharingServices, catalog: readonly SharingService[]) {
  const grants = visitorServices(host, scopedVisitor(visitor).services);
  return catalog.map(item => {
    const { id, permissions } = item;
    const active = grants[id]?.enabled === true;
    const restricted = id === 'projects' && visitor.projectScope?.mode === 'selected';
    const denied = !host[id]?.enabled ? '主机未开放' : !active ? '访客未授权' : '';
    const allowed: string[] = [], unavailable: string[] = [], missing: string[] = [];
    if (active && !restricted) for (const permission of permissions) {
      const { key, label } = permission;
      if (!allowPreset(permission, true) || !host[id][key]) unavailable.push(label);
      else if (!grants[id][key]) missing.push(label);
      else if (id === 'lan-hosts' && key === 'files' && !grants[id].terminal)
        missing.push(label + '（另需终端权限）');
      else allowed.push(label);
    }
    const base = restricted ? '指定项目只读' : item.readLabel || (id === 'file-shares' ? '查看与下载' :
      id === 'projects' ? '查看全部项目' : '查看');
    return { id, name: item.name, active, denied, restricted, base, allowed, missing, unavailable };
  });
}

export function copyVisitorAccess(source: SharingVisitor, global: SharingServices, catalog: SharingService[]): SharingVisitor {
  const services = emptySharingServices(catalog);
  for (const item of catalog) {
    const { active, enabled } = visitorGrantState(source, global, item);
    if (!active) continue;
    services[item.id].enabled = true;
    for (const permission of enabled) services[item.id][permission.key] = true;
  }
  // A paused selection must not silently reappear if the new account gains project access later.
  const scope = source.projectScope;
  return scopedVisitor({ name: '', password: '', services }, scope?.mode === 'selected'
    ? { version: 1, mode: 'selected', allow: services.projects.enabled ? [...scope.allow] : [] }
    : { version: 1, mode: scope?.mode ?? 'inherit' });
}

// Leave unchanged project lists alone when editing credentials or another visitor.
export function sameVisitor(a: SharingVisitor, b: SharingVisitor | undefined) {
  return a === b || (!!b && a.name === b.name && a.hasPassword === b.hasPassword && a.password === b.password && (a.remoteAdmin === true) === (b.remoteAdmin === true) &&
    (a.services === b.services || JSON.stringify(a.services) === JSON.stringify(b.services)) &&
    (a.projectScope === b.projectScope || JSON.stringify(a.projectScope) === JSON.stringify(b.projectScope)));
}

export function visitorProblem(visitors: SharingVisitor[]) {
  const names = new Set<string>();
  for (const [index, visitor] of visitors.entries()) {
    const name = visitorName(visitor.name);
    if (!name) return { index, field: 'name', message: '请填写访客名称，仅可使用文字、数字、下划线、点和短横线。' };
    if (names.has(name)) return { index, field: 'name', message: '访客名称重复，请换一个名称。' };
    names.add(name);
    if ((!visitor.hasPassword || visitor.password) && (visitor.password || '').length < 8)
      return { index, field: 'password', message: '请为访客「' + name + '」填写至少 8 位口令。' };
    if ((visitor.password?.length || 0) > 128)
      return { index, field: 'password', message: '访问口令最多 128 位。' };
  }
}

export function changeVisitorGrant(visitor: SharingVisitor, id: string, key: string, value: boolean) {
  // Toggling a section back on must not restore a previously removed write grant.
  const service = { ...visitor.services[id], [key]: value };
  if (key === 'enabled') {
    for (const field of Object.keys(service)) if (field !== 'enabled') service[field] = false;
  }
  const next = { ...visitor, services: { ...visitor.services, [id]: service } };
  if (id === 'projects' && key === 'enabled' && value && visitor.projectScope?.mode === 'closed')
    return scopedVisitor(next, { version: 1, mode: 'selected', allow: [] });
  return scopedVisitor(next);
}

// A single action also needs the section's base grant. Start with a clean
// section so an old, inactive flag cannot turn into an unrelated permission.
export function toggleVisitorAction(visitor: SharingVisitor, global: SharingServices, item: SharingService, key: string) {
  const { id } = item;
  const state = visitorGrantState(visitor, global, item);
  if (state.granted && visitor.services[id][key]) return changeVisitorGrant(visitor, id, key, false);
  if (!state.available.some(p => p.key === key)) return visitor;
  const base = state.granted ? visitor : changeVisitorGrant(visitor, id, 'enabled', true);
  return changeVisitorGrant(base, id, key, true);
}

export function sharingChanges(catalog: readonly SharingService[], before: SharingServices, after: SharingServices) {
  return catalog.flatMap(service => {
    const left = before[service.id], right = after[service.id];
    const added: string[] = [], removed: string[] = [];
    for (const { key, label } of [{ key: 'enabled', label: service.readLabel || '查看' }, ...service.permissions]) {
      const was = !!(left?.enabled && left[key]), next = !!(right?.enabled && right[key]);
      if (was !== next) (next ? added : removed).push(label);
    }
    return added.length || removed.length ? [{ id: service.id, name: service.name, added, removed }] : [];
  });
}

export function batchVisitorGrants(visitor: SharingVisitor, global: SharingServices, shown: SharingService[],
  mode: 'readonly' | 'mirror' | 'clear') {
  const services = { ...visitor.services };
  for (const { id, permissions } of shown) {
    if (!global[id]?.enabled && mode !== 'clear') continue;
    const grant: SharingServices[string] = { ...visitor.services[id], enabled: mode !== 'clear' };
    if (mode === 'clear' || !visitor.services[id]?.enabled)
      for (const key of Object.keys(grant)) if (key !== 'enabled') grant[key] = false;
    for (const permission of permissions) {
      grant[permission.key] = mode === 'mirror' && allowPreset(permission, true) && global[id][permission.key] === true;
    }
    services[id] = grant;
  }
  return scopedVisitor({ ...visitor, services });
}
