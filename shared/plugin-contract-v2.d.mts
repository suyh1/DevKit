type Adapter = 'worker' | 'panel' | 'search' | 'nodeRuntime';
type AdapterContract = Readonly<{ kind: string; apiVersion: number; capability: string }>;
export const adapterTypes: Readonly<Record<Adapter,string>>;
export function matchesAdapter(item: AdapterContract, name: Adapter): boolean;
export type Entry = {key:string;path:string;category:string;aliases?:string[];domains:string[];outcome:string};
export function entries(item:object): Entry[];
export function filterCatalog<T extends object>(items:T[],filters?:{categories?:string[];domains?:string[];visible?:(key:string)=>boolean}):{key:string;matches:Entry[];packages:T[]}[];
