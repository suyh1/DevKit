// Only the shell owns these pages. A signed extension cannot displace one.
export const builtInWorkspaces = new Set(['projects','file-shares','transfer','nginx','http','jar','monitor','logs','lan-hosts','net-diag']);
// Reserve only host-owned slots. New signed desktop entries never grant a service,
// protocol, scheduler or native driver. A test checks this set against the UI.
export const builtInToolIds = new Set(`json-lines markdown-table screen-capture qr-code semver css-flex css-motion-shadow reconcile csv-health pivot
json-map pseudonym invisible intervals git-ignore npm-lock-diff changelog sbom-diff rrule tokens i18n-diff markdown-lint
ast-search spring-config har-waterfall openapi-diff http-cache cookie-context css-grid encoding-repair cert-inspect
file-signature zip-inventory http-raw template-render log-analyze route-match secret-scan snowflake cors-csp otp-debug
binary-struct repro-anonymize state-rbac-verify trace-stitch vision-sim yaml csv-json sql diff url-inspect password
json-path json-schema query-string http-code cron env properties hmac unicode css-unit http-status xml gzip ipv4 chmod
ulid text-stats json json-code type-json json-csv base64 url html timestamp hash uuid regex jwt radix text color-picker
color-convert color-palette color-gradient color-contrast color-mix`.split(/\s+/));
const pages = new Set(['core', 'home', 'favorites', 'recent', 'settings', 'plugins', 'task', ...builtInWorkspaces]);
export function desktopOwner(group, slot) {
  if (Object.hasOwn(Object.prototype, slot) || slot === 'core') return 'core';
  if (group === 'tools') return (builtInToolIds.has(slot) || ['json-java','json-ts'].includes(slot) ? 'core' : undefined);
  return pages.has(slot) ? 'core' : undefined;
}
// One route per visible entry. The full key never changes, even when a short
// spelling stops being unique. Only the verified registry may translate it.
export function resolveEntry(registry, group, input) {
  if (typeof input !== 'string') return;
  if (input.includes('/')) {
    if (input.split('/')[2] !== group) return;
    return registry.entries?.[input];
  }
  if (registry.ambiguous?.includes(group + '/' + input))
    throw Error('存在同名插件入口，请使用完整入口键：' + group + '/' + input);
  const index = registry[group];
  if (index && Object.hasOwn(index, input)) return {provider:index[input],route:input};
}

export function localEntry(route) {
  return route.split('/').at(-1);
}

export function isEntryKey(key,group) {
  if (typeof key !== 'string') return false;
  const parts=key.split('/');
  return parts.length===4 && parts[2]===group && parts.every(id=>
    id.length<=64 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id) &&
    id!=='core' && !Object.hasOwn(Object.prototype,id));
}

export function createPluginRegistry(active, owners = {}) {
  const registry = {
    workspaces: Object.fromEntries([...builtInWorkspaces].map(id => [id, 'core'])),
    tools: {}, protocols: { ssh: 'core', sftp: 'core', share: 'core' }, features: {},
  };
  const names = new Map(), claims = new Map();
  const fullKey = (p,group,local) => [p.publisher,p.logicalId,group,local].join('/');
  for (const p of active) {
    if (p.format!==2 || !p.publisher || !p.logicalId) throw Error('请更新插件，旧版入口不能注册。');
    for (const [group, values] of Object.entries(p.contributes ?? {})) for (const value of values) {
      const local = value.id ?? value;
      const key = fullKey(p,group,local);
      const path = group + '/' + local;
      const targets = claims.get(key) ?? new Set();
      for (const target of p.platforms ?? ['all']) {
        if (targets.has(target) || targets.has('all') || (target === 'all' && targets.size))
          throw Error('其他插件重复声明入口：' + key);
        targets.add(target);
      }
      claims.set(key,targets);
      const previous=names.get(path) ?? owners[path];
      names.set(path,previous === undefined || previous === key ? key : false);
    }
  }
  const ambiguous = [...names].filter(([,key])=>!key).map(([path])=>path).sort();
  if (ambiguous.length) registry.ambiguous=ambiguous;
  function bind(p,group,local) {
    const index=registry[group] ??= {};
    const key=fullKey(p,group,local);
    const route=names.get(group+'/'+local) ? local : key;
    if ((['workspaces','tools'].includes(group) && desktopOwner(group,local)) ||
        Object.hasOwn(index,route)) return;
    index[route]=p.id;
    (registry.entries ??= {})[key]={provider:p.id,route};
    return route;
  }
  function routeFor(p,group,local) {
    return registry.entries?.[fullKey(p,group,local)]?.route ?? local;
  }
  for (const plugin of active) {
    const slots = plugin.contributes;
    if (!slots || plugin.id === 'core' || Object.hasOwn(Object.prototype, plugin.id)) continue;
    for (const group of ['ui','themes','providers','resources']) for (const v of slots[group] ?? []) {
      bind(plugin,group,v.id ?? v);
    }
    for (const local of slots.workspaces ?? []) {
      const id = bind(plugin,'workspaces',local);
      if (id) {
        if (plugin.format === 2 && plugin.service && plugin.permissions) {
          const entry = plugin.desktop?.find(e=>e.group === 'workspaces' && e.id === local);
          const sharing = registry.sharing ??= {};
          const grants=entry?.grants;
          sharing[id] = {
            owner: plugin.publisher + '/' + plugin.logicalId,
            ...(entry?.auditLabels && {auditLabels:entry.auditLabels}),
            ...(entry?.component && { component:entry.component }),
            ...(entry?.shortcuts && {shortcuts:entry.shortcuts}),
            ...(entry?.invitePaths && {invitePaths:entry.invitePaths}),
            ...(entry?.icon && {icon:entry.icon}),
            ...(entry?.hint && {hint:entry.hint}),
            ...(entry?.relatedFrom && {relatedFrom:entry.relatedFrom}),
            ...(entry?.section && { section:entry.section }),
            ...(entry?.guide && {guide:entry.guide}),
            collaborationPreset:entry?.collaborationPreset===true, id, name:entry?.name ?? plugin.name, description:entry?.sharingDescription ?? entry?.description ?? plugin.description,
            ...(entry?.portalDescription && {portalDescription:entry.portalDescription}),
            readLabel:entry?.readLabel ?? '已授权的内容', permissions:plugin.permissions.filter(p=>!grants || grants.some(g=>g.key===p.id)).map(p=>({
              key:p.id,label:grants?.find(g=>g.key===p.id)?.label ?? p.label,detail:grants?.find(g=>g.key===p.id)?.detail ?? p.detail ?? p.label,risk:p.risk,...(p.presets && {presets:p.presets})
            })) };
        }
      }
    }
    for (const id of slots.tools ?? []) bind(plugin,'tools',id);
    for (const id of slots.protocols ?? []) bind(plugin,'protocols',id);
    if (plugin.format===2) for(const session of plugin.sessionProfiles ?? []) {
      const slot=routeFor(plugin,'protocols',session.slot);
      if (registry.protocols[slot]!==plugin.id) continue;
      (registry.sessions ??= {})[slot] = {...session,slot};
    }
    for (const id of slots.features ?? []) bind(plugin,'features',id);
    if(plugin.format===2) for(const view of plugin.featureViews ?? []) {
      const slot=routeFor(plugin,'features',view.slot);
      if(registry.features[slot]!==plugin.id)continue;
      (registry.featureViews??=[]).push({...view,slot,provider:plugin.id});
    }
  }
  const routed = new Set();
  for (const plugin of active) for (const rule of plugin.portalAccess ?? []) {
    const slot=routeFor(plugin,rule.group,rule.slot);
    if (plugin.format!==2 || registry[rule.group]?.[slot]!==plugin.id) continue;
    for (const route of rule.routes) {
      const key=rule.section+'/'+route;
      if (routed.has(key)) throw Error('重复的服务操作入口。');
      routed.add(key);
    }
    if(rule.group==='protocols' && rule.section==='lan-hosts') {
      const session=registry.sessions?.[slot];
      if(session) registry.sessions[slot]={...session,grants:rule.grants};
      for(const key of new Set([...rule.grants,...Object.values(rule.operations ?? {}).flatMap(op=>op.grants ?? [])])) {
        const permission=plugin.permissions?.find(p=>p.id===key);
        if(!permission) continue;
        const grants=registry.protocolGrants ??= {};
        const owner=plugin.publisher+'/'+plugin.logicalId;
        if(Object.hasOwn(Object.prototype,key) || key==='enabled' || (grants[key] && grants[key].owner!==owner))
          throw Error('重复的连接权限。');
        grants[key]={key,owner,label:permission.label,detail:permission.detail ?? permission.label,risk:permission.risk};
      }
    }
    (registry.portalAccess ??= []).push({...rule,slot,provider:plugin.id});
  }
  for (const plugin of active) for (const entry of plugin.desktop ?? []) {
    const variant = entry.whenFeature;
    const route=routeFor(plugin,'workspaces',entry.id);
    if (!variant || !Object.hasOwn(registry.features,variant.id) || registry.workspaces[route]!==plugin.id) continue;
    const row = registry.sharing?.[route];
    if (!row) continue;
    row.description = variant.sharingDescription ?? row.description;
    row.portalDescription = variant.portalDescription ?? row.portalDescription;
  }
  return registry;
}
