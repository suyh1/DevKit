export type WorkspaceShortcut = {from:string;action:'open'|'create';permission?:string;label:string;prefix?:string};
export type InvitePath = {prefix:string;type:'uuid'|'ipv4'};
export type SharedDeclaration = {shortcuts?:WorkspaceShortcut[];invitePaths?:InvitePath[];owner?:string;icon?:string;hint?:string;relatedFrom?:string[];section?:string;component?:string;portalDescription?:string;id:string;name:string;description:string;readLabel:string;guide?:unknown;collaborationPreset?:boolean;
  auditLabels?:Record<string,string>;permissions:{key:string;label:string;detail:string;risk:string;presets?:string[]}[]};
export type SessionField = {key:string; label:string; default:string|number; min?:number; max?:number; placeholder?:string; maxLength?:number; identity?:boolean; choices?:{value:string|number;label:string;short?:string}[]; portOverride?:{value:string|number;port:number}};
export type SessionProfile = {tips?:string[];grants?:string[];secondary?:{platform:string};slot:string;kind:'terminal'|'device'|'files'|'display';dialog?:string;component?:string;launch?:string;displayNumbers?:number;passwordLabel?:string;name:string;detail:string;title:string;port:number;addressHint?:string;summary?:{key:string;unit:string;format?:string};login?:{user:string;passwordLabel:string};fields:SessionField[]};
export type RegisteredEntry = {provider:string;route:string};
export function resolveEntry(registry:PluginRegistry,group:string,input:string):RegisteredEntry|undefined;
export function localEntry(route:string):string;
export function isEntryKey(key:unknown,group:string):boolean;
export type PluginRegistry = Record<'workspaces' | 'tools' | 'protocols' | 'features', Record<string, string>> &
  {entries?:Record<string,RegisteredEntry>;ambiguous?:string[];
    allowedOperations?: {slot:string;provider:string;section:string;action:string}[] } &
  { featureViews?:{mount:'terminal.toolbar';slot:string;provider:string;component:string}[]; protocolGrants?:Record<string,SharedDeclaration["permissions"][number] & {owner:string}>; sessions?:Record<string,SessionProfile>; sharing?: Record<string,SharedDeclaration> };
type Package = { id: string; format?: number; publisher?:string; logicalId?:string; kind?: string; capability?: string; tools?: string[]; contributes?: Partial<Record<'workspaces' | 'tools' | 'protocols' | 'features', string[]>> };
export const builtInWorkspaces: ReadonlySet<string>;
export const builtInToolIds: ReadonlySet<string>;
export function desktopOwner(group: 'tools' | 'workspaces', slot: string): string | undefined;
export function createPluginRegistry(active: readonly Package[]): PluginRegistry;
