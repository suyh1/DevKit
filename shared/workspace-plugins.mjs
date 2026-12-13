// Only the shell owns these pages. A signed extension cannot displace one.
export const builtInWorkspaces = new Set(['projects','file-shares','transfer','nginx','http','jar','monitor','logs','lan-hosts','net-diag']);
// Reserve only host-owned slots. New signed desktop entries never grant a service,
// protocol, scheduler or native driver. A test checks this set against the UI.
export const builtInToolIds = new Set(`json-lines markdown-table qr-code semver css-flex css-motion-shadow reconcile csv-health pivot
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
export function createPluginRegistry(active) {
  const registry = {
    workspaces: Object.fromEntries([...builtInWorkspaces].map(id => [id, 'core'])),
    tools: {}, protocols: { ssh: 'core', sftp: 'core', share: 'core' }, features: {},
  };
  for (const plugin of active) {
    const slots = plugin.contributes;
    if (!slots || plugin.id === 'core' || Object.hasOwn(Object.prototype, plugin.id)) continue;
    for (const group of ['ui','themes','providers','resources']) for (const v of slots[group] ?? []) {
      const local = v.id ?? v;
      const index = registry[group] ??= {};
      if (Object.hasOwn(index, local)) throw Error('重复插件入口：' + group + '/' + local);
      index[local] = plugin.id;
    }
    for (const id of slots.workspaces ?? []) {
      const owner = desktopOwner('workspaces', id);
      if (!owner && !Object.hasOwn(registry.workspaces, id)) {
        registry.workspaces[id] = plugin.id;
        if (plugin.format === 2 && plugin.service && plugin.permissions) {
          const entry = plugin.desktop?.find(e=>e.group === 'workspaces' && e.id === id);
          const sharing = registry.sharing ??= {};
          const grants=entry?.grants;
          sharing[id] = {
            owner: plugin.publisher + '/' + plugin.logicalId,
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
              key:p.id,label:grants?.find(g=>g.key===p.id)?.label ?? p.label,detail:grants?.find(g=>g.key===p.id)?.detail ?? p.detail ?? p.label,risk:p.risk
            })) };
        }
      }
    }
    for (const id of slots.tools ?? []) {
      const owner = desktopOwner('tools', id);
      if (!owner && !Object.hasOwn(registry.tools, id))
        registry.tools[id] = plugin.id;
    }
    for (const id of slots.protocols ?? []) if (!Object.hasOwn(registry.protocols, id)) registry.protocols[id] = plugin.id;
    if (plugin.format===2) for(const session of plugin.sessionProfiles ?? []) {
      if (registry.protocols[session.slot]!==plugin.id) continue;
      (registry.sessions ??= {})[session.slot] = session;
    }
    for (const id of slots.features ?? []) if (!Object.hasOwn(registry.features, id)) registry.features[id] = plugin.id;
    if(plugin.format===2) for(const view of plugin.featureViews ?? []) {
      if(registry.features[view.slot]!==plugin.id)continue;
      (registry.featureViews??=[]).push({...view,provider:plugin.id});
    }
  }
  const routed = new Set();
  for (const plugin of active) for (const rule of plugin.portalAccess ?? []) {
    if (plugin.format!==2 || registry[rule.group]?.[rule.slot]!==plugin.id) continue;
    for (const route of rule.routes) {
      const key=rule.section+'/'+route;
      if (routed.has(key)) throw Error('重复的服务操作入口。');
      routed.add(key);
    }
    if(rule.group==='protocols' && rule.section==='lan-hosts') {
      const session=registry.sessions?.[rule.slot];
      if(session) registry.sessions[rule.slot]={...session,grants:rule.grants};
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
    (registry.portalAccess ??= []).push({...rule,provider:plugin.id});
  }
  for (const plugin of active) for (const entry of plugin.desktop ?? []) {
    const variant = entry.whenFeature;
    if (!variant || !Object.hasOwn(registry.features,variant.id) || registry.workspaces[entry.id]!==plugin.id) continue;
    const row = registry.sharing?.[entry.id];
    if (!row) continue;
    row.description = variant.sharingDescription ?? row.description;
    row.portalDescription = variant.portalDescription ?? row.portalDescription;
  }
  return registry;
}
