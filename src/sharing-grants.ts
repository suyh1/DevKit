import { visitorName, type SharingServices } from '../shared/sharing.mjs';
import type { SharingVisitor } from './project-api';
import { scopedVisitor } from './VisitorProjectScope';

type SharingPermission = { key:string; label:string; detail:string; extension?:boolean; risk?:string; presets?:string[] };
export type SharingService = { id:string; name:string; description:string; readLabel?:string; collaborationPreset?:boolean;
  permissions:readonly SharingPermission[] };

// An extension key may also be a built-in permission name. Never infer its risk from that spelling.
export function allowPreset(perm:SharingPermission, full=false) {
  return !perm.extension || perm.risk === 'write' || (full && (perm.risk === 'read' || perm.risk === 'destructive'));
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

export function batchVisitorGrants(visitor: SharingVisitor, global: SharingServices, shown: SharingService[],
  mode: 'readonly' | 'mirror' | 'clear') {
  const services = { ...visitor.services };
  for (const { id, permissions } of shown) {
    if (!global[id]?.enabled && mode !== 'clear') continue;
    const grant: SharingServices[string] = { ...visitor.services[id], enabled: mode !== 'clear' };
    if (mode === 'clear') for (const key of Object.keys(grant)) grant[key] = false;
    for (const permission of permissions) {
      grant[permission.key] = mode === 'mirror' && allowPreset(permission, true) && global[id][permission.key] === true;
    }
    services[id] = grant;
  }
  return scopedVisitor({ ...visitor, services });
}
