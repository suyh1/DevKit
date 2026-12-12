import catalog from '../official-plugins.json' with { type: 'json' };
import { emptySharingServices } from './sharing.mjs';

// Each extension declares the slots it contributes in the signed package.
// Reserve the host's extension points even if no package is installed. A
// package cannot replace a built-in or bind a different package's routes.
const services = emptySharingServices();
const owners = new Map();
const toolOwners = new Map();
for (const plugin of catalog.plugins) {
  const slots = plugin.contributes;
  for (const id of slots?.workspaces ?? []) if (Object.hasOwn(services, id)) owners.set(id, plugin.id);
  for (const id of slots?.tools ?? []) toolOwners.set(id, plugin);
}
export const pluginToolIds = new Set(toolOwners.keys());
export function toolProviderName(id) {
  return toolOwners.get(id)?.name;
}
export function workspaceProvider(section) {
  return owners.get(section);
}

export function createPluginRegistry(active) {
  const registry = {
    workspaces: Object.fromEntries(Object.keys(services).filter(id => !owners.has(id)).map(id => [id, 'core'])),
    tools: {}, protocols: { ssh: 'core', sftp: 'core', share: 'core' }, features: {},
  };
  for (const plugin of active) {
    const slots = plugin.contributes;
    if (!slots) continue;
    for (const id of slots.workspaces ?? []) {
      if (owners.get(id) === plugin.id) registry.workspaces[id] = plugin.id;
    }
    for (const id of slots.tools ?? []) {
      if (toolOwners.get(id)?.id === plugin.id) registry.tools[id] = plugin.id;
    }
    for (const id of slots.protocols ?? []) if (!Object.hasOwn(registry.protocols, id)) registry.protocols[id] = plugin.id;
    for (const id of slots.features ?? []) if (!Object.hasOwn(registry.features, id)) registry.features[id] = plugin.id;
  }
  return registry;
}
