import { pluginAssetUrl, type OfficialPlugin } from './official-plugins';
import type { PluginRegistry } from '../shared/workspace-plugins.mjs';

type WorkerState = {
  registry: PluginRegistry;
  plugins: readonly Pick<OfficialPlugin, 'id' | 'capability'>[];
};

export function toolWorkerUrl(id: string, { registry, plugins }: WorkerState) {
  const provider = registry.tools[id];
  if (!provider || !plugins.some(plugin => plugin.id === provider && plugin.capability === 'tool-worker-v1')) return;
  return pluginAssetUrl(provider, 'tool.js');
}
