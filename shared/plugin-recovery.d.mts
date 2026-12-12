export type PluginBackupRecord = {id: string; version: string | null; enabled: boolean | null; incompatible?: true; sourceId?: string};
export type PluginComparison = PluginBackupRecord & {
  name: string;
  installedVersion?: string;
  localEnabled: boolean;
  issue: 'missing' | 'unknown' | 'incompatible' | 'version' | 'state' | 'matched' | 'review';
  detail: string;
};
export function isSerialDriver(id: unknown): id is string;
export function mergePluginRecords(records: readonly PluginBackupRecord[], preferredDriver?: string): PluginBackupRecord[];
export function compareRestoredPlugins(
  inventory: readonly PluginBackupRecord[],
  plugins: ReadonlyArray<{id: string; name: string; installedVersion?: string; status: string; localOnly?: boolean}>
): PluginComparison[];
