import { useMemo } from 'react';
import { pluginToolIds, type PluginRegistry } from '../shared/workspace-plugins.mjs';
import { categories, sharedModuleGroups, workspaceModules } from './catalog';
import { tools, type ToolId } from './tools';
import { useOfficialPlugins } from './official-plugins';
import type { Suggestion } from './detection';

// The full definitions also describe saved tasks and generate the manuals.
// Only built-ins and currently registered extensions can be launched.
const builtIns = tools.filter(tool => !pluginToolIds.has(tool.id));
export function activeCatalog(registry: PluginRegistry) {
  const providers = { ...Object.fromEntries(builtIns.map(t => [t.id, 'core'])), ...registry.tools };
  const hasTool = (id: string) => Object.hasOwn(providers, id);
  const hasWorkspace = (id: string) => Object.hasOwn(registry.workspaces, id);
  const modules = workspaceModules.filter(item => hasWorkspace(item.id));
  function accepts(match: Suggestion | { kind: 'plugin' | 'config' }) {
    if (match.kind === 'tool') return hasTool(match.id);
    if (match.kind !== 'workspace') return true;
    return hasWorkspace(match.id)
      && (!match.hostDraft?.mode || Object.hasOwn(registry.protocols, match.hostDraft.mode))
      && (!match.protocol || Object.hasOwn(registry.protocols, match.protocol))
      && (!match.feature || Object.hasOwn(registry.features, match.feature));
  }
  return {
    hasTool, hasWorkspace, accepts, providers,
    tools: tools.filter(item => hasTool(item.id)),
    categories: categories.map(c => ({ ...c, ids: c.ids.filter(hasTool) as ToolId[] })).filter(c => c.ids.length),
    workspaceModules: modules,
    sharedModuleGroups: sharedModuleGroups.map(g => ({ ...g, ids: g.ids.filter(hasWorkspace) })).filter(g => g.ids.length),
  };
}

export function useActiveCatalog() {
  const { registry } = useOfficialPlugins();
  return useMemo(() => activeCatalog(registry), [registry]);
}
