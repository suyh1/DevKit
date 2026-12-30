import { isEntryKey } from './workspace-plugins.mjs';
const builtins = {
  projects: ["edit", "probe", "configBackup"],
  'file-shares': [],
  transfer: ['edit'],
  nginx: ["edit", "control", "deploy"],
  http: ["edit", "send"],
  jar: ["edit", "control", "backend"],
  monitor: ["edit", "control"],
  logs: ["jar", "nginx", "export", "raw"],
  'lan-hosts': ['edit', 'diagnose', 'terminal', 'files', 'discover', 'wake'],
  'net-diag': ['edit', 'control'],
};
const retiredServices = new Set(['releases', 'snippets', 'wireguard']);
const own = (value, key) => Object.hasOwn(value, key);
// Keep the built-in section intact. Each additional grant has its own provider.
export function sharingDeclarations(registry,available) {
  const declarations={...available?.sharing,...registry?.sharing};
  const permissions=Object.values({...available?.protocolGrants,...registry?.protocolGrants});
  if(permissions.length) {
    if(permissions.some(p=>builtins['lan-hosts'].includes(p.key))) throw Error('连接权限不能覆盖内置权限。');
    declarations['lan-hosts']={id:'lan-hosts',extend:true,permissions};
  }
  return declarations;
}
export function sharingProviders(declarations) {
  return Object.fromEntries(Object.entries(declarations ?? {}).flatMap(([id,row])=>row.extend
    ? row.permissions.map(p=>[id+'.'+p.key,p.owner]) : [[id,row.owner]]));
}
// Only use declarations from the verified active registry when accepting settings.
function schema(declarations) {
  const fields = { ...builtins };
  for (const { id, permissions, extend } of Object.values(declarations ?? {})) {
    if ((!/^[a-z][a-z0-9-]{0,63}$/.test(id) && !isEntryKey(id,'workspaces')) || own(Object.prototype,id) ||
        permissions.some(({key})=>key==='enabled' || own(Object.prototype,key) || !/^[a-z][a-zA-Z0-9-]{0,63}$/.test(key)))
      throw Error('无效的共享权限声明。');
    fields[id] = [...(extend ? builtins[id] : []), ...permissions.map(({ key }) => key)];
  }
  return fields;
}

// Read saved settings conservatively. Never infer a new grant from a stored field.
export function restoredServices(saved, declarations) {
  if (!saved.services) return sharingServices(saved, declarations);
  const blank = emptySharingServices(declarations);
  for (const [id, target] of Object.entries(blank)) {
    const old = saved.services[id];
    const owner = declarations?.[id]?.owner;
    if (!old || (owner || saved.providers?.[id]) && owner !== saved.providers?.[id]) continue;
    const section=declarations?.[id];
    for (const key of Object.keys(target)) {
      const provider=section?.extend && section.permissions.find(p=>p.key===key)?.owner;
      if (provider && saved.providers?.[id+'.'+key]!==provider) continue;
      target[key] = old.enabled === true && old[key] === true;
    }
  }
  return blank;
}

// For displaying an authenticated server response only. Never use on a write path.
export function sessionServices(value) {
  const declarations = Object.entries(value.services ?? {}).filter(([id, grant]) =>
    !own(builtins,id) || Object.keys(grant).some(k=>k!=='enabled' && !builtins[id].includes(k)))
    .map(([id, grant]) => ({ id, permissions:Object.keys(grant).filter(k=>k!=='enabled').map(key=>({key})) }));
  return sharingServices(value, declarations);
}

export function emptySharingServices(declarations) {
  const fields = schema(declarations);
  return Object.fromEntries(
    Object.entries(fields).map(([id, permissions]) => [
      id,
      Object.fromEntries(
        ["enabled", ...permissions].map((key) => [key, false]),
      ),
    ]),
  );
}
export function hasLegacySharing(value = {}) {
  return (
    !own(value, "services") &&
    [
      "canEdit",
      "shareProjects",
      "shareNginx",
      "shareHttp",
      "nginxControl",
    ].some((key) => own(value, key))
  );
}
export function sharingServices(value = {}, declarations) {
  const fields = schema(declarations);
  if (value.services !== undefined) {
    if (
      !value.services ||
      typeof value.services !== "object" ||
      Array.isArray(value.services) ||
      Object.keys(value.services).some((key) => !own(fields, key) && !retiredServices.has(key))
    )
      throw new Error("共享服务设置无效。");
    const result = emptySharingServices(declarations);
    for (const [id, permissions] of Object.entries(fields)) {
      // Services added after v2 remain disabled in older settings.
      const service = value.services[id] ?? (['projects', 'nginx', 'http'].includes(id) ? undefined : result[id]);
      if (
        !service ||
        typeof service !== "object" ||
        Array.isArray(service) ||
        typeof service.enabled !== "boolean" ||
        Object.keys(service).some(
          (key) => !["enabled", ...permissions].includes(key),
        )
      )
        throw new Error(`共享服务 ${id} 的设置无效。`);
      result[id].enabled = service.enabled;
      for (const key of permissions) {
        if (service[key] !== undefined && typeof service[key] !== "boolean")
          throw new Error(`共享权限 ${id}.${key} 必须为布尔值。`);
        result[id][key] = service.enabled && service[key] === true;
      }
    }
    return result;
  }
  if (value.accessVersion !== undefined)
    throw new Error("缺少共享服务权限配置。");
  const result = emptySharingServices(declarations);
  if (!hasLegacySharing(value)) return result;
  for (const key of [
    "canEdit",
    "shareProjects",
    "shareNginx",
    "shareHttp",
    "nginxControl",
  ])
    if (value[key] !== undefined && typeof value[key] !== "boolean")
      throw new Error("旧版共享权限设置无效。");
  const edit = value.canEdit === true;
  result.projects = {
    enabled: value.shareProjects !== false,
    edit: value.shareProjects !== false && edit,
    probe: value.shareProjects !== false && edit,
    configBackup: false,
  };
  result.nginx = {
    enabled: value.shareNginx === true,
    edit: value.shareNginx === true && edit,
    deploy: false,
    control: value.shareNginx === true && edit && value.nginxControl === true,
  };
  result.http = {
    enabled: value.shareHttp === true,
    edit: value.shareHttp === true && edit,
    send: value.shareHttp === true && edit,
  };
  return result;
}
export function sharingAliases({ projects, nginx, http }) {
  return {
    canEdit: projects.edit,
    shareProjects: projects.enabled,
    shareNginx: nginx.enabled,
    shareHttp: http.enabled,
    nginxControl: nginx.control,
  };
}

export function visitorName(value) {
  const name = typeof value === 'string' ? value.normalize('NFC').trim() : '';
  return /^[\p{L}\p{N}_.-]{1,48}$/u.test(name) ? name : '';
}

export function visitorServices(serviceGrants, visitor) {
  const result = Object.fromEntries(Object.entries(serviceGrants).map(([id, grants]) => [id, {...grants}]));
  for (const [module, permissions] of Object.entries(result)) {
    for (const key of Object.keys(permissions)) permissions[key] = serviceGrants[module]?.enabled === true && visitor[module]?.enabled === true &&
      serviceGrants[module]?.[key] === true && visitor[module]?.[key] === true;
  }
  return result;
}

// Compare validated grants. Registry order and newly declared, disabled fields
// can change between saves without changing anyone's access.
export function sameSharingGrants(before, after, previousProviders, nextProviders) {
  if (!before || !after) return false;
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const left = before[id], right = after[id];
    if (left?.enabled !== true && right?.enabled !== true) continue;
    if (left?.enabled !== true || right?.enabled !== true || previousProviders?.[id] !== nextProviders?.[id]) return false;
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      if (left[key] !== true && right[key] !== true) continue;
      const provider = id + '.' + key;
      if (left[key] !== right[key] || previousProviders?.[provider] !== nextProviders?.[provider]) return false;
    }
  }
  return true;
}

function sameProjectScope(before, after) {
  if (before?.version !== after?.version || before?.mode !== after?.mode) return false;
  // The host validates, deduplicates and sorts both selections before comparison.
  return before?.mode !== 'selected' || (before.allow.length === after.allow.length &&
    before.allow.every((entry, index) => entry === after.allow[index]));
}

export function changedVisitors(previous, next) {
  const updated = new Map((next.visitors ?? []).map(visitor => [visitor.name, visitor]));
  const changed = new Set();
  for (const visitor of previous.visitors ?? []) {
    const current = updated.get(visitor.name);
    if (!current || visitor.salt !== current.salt || visitor.hash !== current.hash ||
        (visitor.remoteAdmin === true) !== (current.remoteAdmin === true) ||
        !sameProjectScope(visitor.projectScope, current.projectScope) ||
        !sameSharingGrants(visitor.services, current.services, previous.providers, next.providers))
      changed.add(visitor.name);
  }
  return changed;
}
