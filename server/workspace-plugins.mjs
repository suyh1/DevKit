import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import { officialPlugins } from './official-plugins.mjs';
import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
import { setImmediate } from 'node:timers/promises';

// Coalesce overlapping portal reads, never a subsequent poll. Take the verified
// snapshot *after* the wait. Grants and asset checks stay per request.
export function portalPluginReads(read) {
  let pending;
  return () => pending ??= setImmediate().then(() => {
    pending = undefined;
    const snapshot = read();
    return { runtime: () => snapshot };
  });
}

export function workspacePluginFor(section, action, registry = officialPlugins?.runtime().registry) {
  if (!registry) return;
  const provider = registry.portalAccess?.find(r=>r.section===section && r.routes.includes(action))?.provider
    ?? registry.workspaces[section];
  return provider && provider!=='core' ? provider : undefined;
}

export function protocolOperation(registry,section,action) {
  const rule=registry?.portalAccess?.find(r=>r.group==='protocols' && r.section===section &&
    r.operations && Object.hasOwn(r.operations,action) && registry.protocols[r.slot]===r.provider);
  if (!rule) return;
  const operation=rule.operations[action];
  const key = Object.entries(registry.entries ?? {}).find(([name, item]) =>
    name.split('/')[2] === 'protocols' && item.route === rule.slot && item.provider === rule.provider)?.[0];
  return {...operation,entryKey:key,slot:rule.slot,provider:rule.provider,grants:[...rule.grants,...(operation.grants??[])]};
}

// Public visual data only. Never expose other surfaces, provider paths or installed revisions.
export function publicThemes(extensions,surface){
  if(!['portal','transfer'].includes(surface))return [];
  return (extensions??[]).filter(e=>e.tokensVersion===1 && e.surfaces.includes(surface) && e.sharedWith?.includes(surface))
    .map(({id,key,name,light,dark})=>({id,key,name,light,dark,tokensVersion:1,surfaces:[surface],description:'',provider:''}));
}

// Filter the live registrations before exposing any assets to the guest.
export function sharedPluginSnapshot(plugins, services) {
  const { registry, revisions, styles = [], extensions = [], clients = [], resources = [], collaboration = [] } = plugins?.runtime?.() ?? plugins?.snapshot() ?? { registry: createPluginRegistry([]), revisions: {} };
  const themes = publicThemes(extensions,'portal');
  const visible = new Set();
  for (const [section, provider] of Object.entries(registry.workspaces)) {
    if (!services[section]?.enabled) continue;
    visible.add(provider);
  }
  const allowedOperations = [];
  const permitted={protocols:new Set(),features:new Set()};
  for(const rule of registry.portalAccess ?? []) {
    const rights=services[rule.section];
    if(!rights?.enabled || !rule.grants.every(key=>Object.hasOwn(rights,key) && rights[key]===true)) continue;
    visible.add(rule.provider);
    permitted[rule.group].add(rule.slot);
    if (rule.group !== 'protocols' || registry.protocols[rule.slot] !== rule.provider) continue;
    const { slot, provider, section } = rule;
    for (const [action, operation] of Object.entries(rule.operations ?? {})) {
      if ((operation.grants ?? []).every(key => Object.hasOwn(rights, key) && rights[key] === true))
        allowedOperations.push({ slot, provider, section, action });
    }
  }
  const searchId = registry.features[adapterTypes.search];
  if (searchId) visible.add(searchId);
  const allowed = Object.fromEntries(Object.entries(revisions).filter(([id]) => visible.has(id)));
  const project = (slots, check = () => true) => Object.fromEntries(Object.entries(slots)
    .filter(([key, provider]) => (provider === 'core' || visible.has(provider)) && check(key)));
  return {
    ...(themes.length && {extensions:themes}),
    clients: clients.filter(id => id === searchId && visible.has(id)),
    resources: resources.filter(id => services[id]?.enabled),
    collaboration: collaboration.filter(id => visible.has(id)),
    revisions: allowed, styles: styles.filter(id => Object.hasOwn(allowed, id)), installed: Object.keys(allowed), searchId,
    registry: { ...(registry.entries && {entries:Object.fromEntries(Object.entries(registry.entries)
      .filter(([key,{route,provider}])=>key.split('/')[2]==='workspaces' && registry.workspaces[route]===provider && services[route]?.enabled))}),
      ...(registry.sharing && {sharing:Object.fromEntries(Object.entries(registry.sharing)
      .filter(([id])=>services[id]?.enabled)
      .map(([id,row])=>[id,{...row,
        ...(row.shortcuts && {shortcuts:row.shortcuts.filter(s=>services[s.from]?.enabled && (!s.permission || services[id][s.permission]===true))}),
        ...(row.relatedFrom && {relatedFrom:row.relatedFrom.filter(key=>services[key]?.enabled)}),
        ...(row.guide && {guide:{...row.guide,
          related:row.guide.related.filter(key=>services[key]?.enabled),
          permissions:row.guide.permissions.filter(p=>services[id][p.key]===true)}}),
        permissions:row.permissions.filter(p=>services[id][p.key] === true)}]))}),
      workspaces: project(registry.workspaces, id => services[id]?.enabled),
      tools: {}, features: project(registry.features,key=>registry.features[key]===searchId || permitted.features.has(key)),
      ...(registry.featureViews && {featureViews:registry.featureViews.filter(view=>
        permitted.features.has(view.slot) && registry.features[view.slot]===view.provider &&
        services['lan-hosts']?.enabled && services['lan-hosts']?.terminal===true)}),
      ...(allowedOperations.length && {allowedOperations}),
      ...(registry.sessions && {sessions:Object.fromEntries(Object.entries(registry.sessions)
        .filter(([key,definition])=>permitted.protocols.has(key) && definition.kind!=='device'))}),
      protocols: project(registry.protocols,key=>registry.protocols[key]==='core' || permitted.protocols.has(key)) },
  };
}
