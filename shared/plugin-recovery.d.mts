export type PluginBackupRecord = {id: string; version: string; enabled: boolean};
export type PluginComparison = PluginBackupRecord & {
  name: string;
  installedVersion?: string;
  localEnabled: boolean;
  issue: 'missing' | 'unknown' | 'incompatible' | 'version' | 'state' | 'matched';
  detail: string;
};
export function compareRestoredPlugins(
  inventory: readonly PluginBackupRecord[],
  plugins: ReadonlyArray<{id: string; name: string; installedVersion?: string; status: string}>
): PluginComparison[];
