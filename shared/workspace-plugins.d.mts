export type WorkspaceShortcut = {from:string;action:'open'|'create';permission?:string;label:string;prefix?:string};
export type InvitePath = {prefix:string;type:'uuid'|'ipv4'};
export type SharedDeclaration = {shortcuts?:WorkspaceShortcut[];invitePaths?:InvitePath[];owner?:string;icon?:string;hint?:string;relatedFrom?:string[];section?:string;component?:string;portalDescription?:string;id:string;name:string;description:string;readLabel:string;guide?:unknown;collaborationPreset?:boolean;
  permissions:{key:string;label:string;detail:string;risk:string}[]};
export type PluginRegistry = Record<'workspaces' | 'tools' | 'protocols' | 'features', Record<string, string>> &
  { sharing?: Record<string,SharedDeclaration> };
type Package = { id: string; kind?: string; capability?: string; tools?: string[]; contributes?: Partial<Record<'workspaces' | 'tools' | 'protocols' | 'features', string[]>> };
export const builtInWorkspaces: ReadonlySet<string>;
export const builtInToolIds: ReadonlySet<string>;
export function desktopOwner(group: 'tools' | 'workspaces', slot: string): string | undefined;
export function createPluginRegistry(active: readonly Package[]): PluginRegistry;
