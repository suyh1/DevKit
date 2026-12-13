import { pluginContract, workspaceIds } from './plugin-catalog.mjs';
import { createPluginRegistry, workspaceProvider } from '../shared/workspace-plugins.mjs';

// Two independently authorized libraries use the same editor. The host keeps
// their stores, credentials, scheduler and audit trail outside the plugin tree.
export function workspacePluginFor(section, action) {
  if (section === 'lan-hosts' && /^(?:open-rdp|vnc-open|rdp-open)$/.test(action)) return pluginContract('protocols', action === 'vnc-open' ? 'vnc' : 'rdp').id;
  const provider = workspaceProvider(section);
  // Dedicated adapters manage their own leases.
  return workspaceIds.has(provider) ? provider : undefined;
}

// Filter the live registrations before exposing any assets to the guest.
export function sharedPluginSnapshot(plugins, services) {
  const { registry, revisions, styles = [], extensions = [], clients = [], resources = [], collaboration = [] } = plugins?.snapshot() ?? { registry: createPluginRegistry([]), revisions: {} };
  const themes = extensions.filter(e=>e.tokensVersion && e.surfaces.includes('portal'));
  const visible = new Set();
  for (const [section, provider] of Object.entries(registry.workspaces)) {
    if (!services[section]?.enabled) continue;
    visible.add(provider);
    if (section === 'dev-docs') visible.add(registry.features['linux-manual']);
    if (section === 'protocol-lab') visible.add(registry.protocols.serial);
    if (section === 'lan-hosts') {
      const grants = services[section];
      if (grants.rdp) visible.add(registry.protocols.rdp);
      if (grants.terminal) visible.add(registry.features['terminal-tools']);
      if (grants.terminal) visible.add(registry.protocols.telnet);
      if (grants.terminal && grants.files) visible.add(registry.protocols.ftp);
    }
  }
  const searchId = registry.features['task-search-v1'];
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
    registry: { ...(registry.sharing && {sharing:Object.fromEntries(Object.entries(registry.sharing)
      .filter(([id])=>services[id]?.enabled)
      .map(([id,row])=>[id,{...row,
        ...(row.guide && {guide:{...row.guide,
          related:row.guide.related.filter(key=>services[key]?.enabled),
          permissions:row.guide.permissions.filter(p=>services[id][p.key]===true)}}),
        permissions:row.permissions.filter(p=>services[id][p.key] === true)}]))}),
      workspaces: project(registry.workspaces, id => services[id]?.enabled),
      tools: {}, features: project(registry.features), protocols: project(registry.protocols) },
  };
}
