export type PluginRegistry = Record<'workspaces' | 'tools' | 'protocols' | 'features', Record<string, string>>;
type Package = { id: string; kind?: string; capability?: string; tools?: string[]; contributes?: Partial<Record<keyof PluginRegistry, string[]>> };
export function workspaceProvider(section: string): string | undefined;
export function toolProviderName(id: string): string | undefined;
export const builtInToolIds: ReadonlySet<string>;
export function desktopOwner(group: 'tools' | 'workspaces', slot: string): string | undefined;
export const pluginToolIds: ReadonlySet<string>;
export function createPluginRegistry(active: readonly Package[]): PluginRegistry;
