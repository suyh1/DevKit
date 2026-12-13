export type PluginBackupRecord = {id: string; version: string | null; enabled: boolean | null; incompatible?: true; sourceId?: string};
export type PluginComparison = PluginBackupRecord & {
  name: string;
  installedVersion?: string;
  localEnabled: boolean;
  issue: 'missing' | 'unknown' | 'incompatible' | 'version' | 'state' | 'matched' | 'review';
  detail: string;
};
type LocalPlugin = {id:string; kind?:string; logicalId?:string; localOnly?:boolean};
export function sameDriverFamily(id:unknown, source:unknown): boolean;
export function mergePluginRecords(records: readonly PluginBackupRecord[], plugins?: readonly LocalPlugin[]): PluginBackupRecord[];
export function compareRestoredPlugins(
  inventory: readonly PluginBackupRecord[],
  plugins: ReadonlyArray<LocalPlugin & {name: string; installedVersion?: string; status: string; localOnly?: boolean}>
): PluginComparison[];
