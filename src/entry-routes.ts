import { isEntryKey, localEntry } from '../shared/workspace-plugins.mjs';

type Group = 'tools' | 'workspaces';
type Entry = {group:Group; id:string; owner?:string; key?:string};
const byKey=new Map<string,string>();
const keys=new Map<string,string>();

// Built only from the current surface's authorized projection. Persist keys,
// never the availability or permissions of the entries behind them.
export function syncEntryRoutes(entries:readonly Entry[]) {
  byKey.clear();
  keys.clear();
  for (const {group,id,key,owner} of entries) {
    const full=key ?? (owner && owner+'/'+group+'/'+localEntry(id));
    if (!full || !isEntryKey(full,group)) continue;
    byKey.set(full,id);
    keys.set(group+'/'+id,full);
  }
}
export const entryAddress=(group:Group,id:string)=>keys.get(group+'/'+id) ?? id;
export const entryRoute=(key:string)=>byKey.get(key) ?? key;
export const workspaceAddress=(id:string)=>entryAddress('workspaces',id);
export const toolAddress=(id:string)=>entryAddress('tools',id);
export function taskRoute(id:string,owner?:string) {
  if (!owner || !owner.includes('/')) return entryRoute(id);
  const full=owner+'/tools/'+localEntry(id);
  return byKey.get(full) ?? id;
}
