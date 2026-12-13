export const adapterTypes: Readonly<Record<'worker' | 'panel' | 'search' | 'nodeRuntime',string>>;
export type Entry = {key:string;path:string;category:string;aliases?:string[];domains:string[];outcome:string};
export function entries(item:object): Entry[];
export function filterCatalog<T extends object>(items:T[],filters?:{categories?:string[];domains?:string[];visible?:(key:string)=>boolean}):{key:string;matches:Entry[];packages:T[]}[];
