export type SharingServices = {
  [key: string]: { enabled: boolean; [grant:string]: boolean | undefined };
  projects: { enabled: boolean; edit: boolean; probe: boolean; configBackup?: boolean };
  'file-shares': { enabled: boolean };
  transfer: { enabled: boolean; edit: boolean };
  nginx: { enabled: boolean; edit: boolean; control: boolean; deploy?: boolean };
  http: { enabled: boolean; edit: boolean; send: boolean };
  jar: { enabled: boolean; edit: boolean; control: boolean; backend: boolean };
  monitor: { enabled: boolean; edit: boolean; control: boolean };
  logs: { enabled: boolean; jar: boolean; nginx: boolean; export: boolean; raw: boolean };
  'lan-hosts': { enabled: boolean; edit: boolean; diagnose: boolean; terminal: boolean; files: boolean; discover: boolean; wake: boolean; [permission:string]:boolean | undefined };
  'net-diag': { enabled: boolean; edit: boolean; control: boolean };
};
type Declarations = ReadonlyArray<{id:string;permissions:ReadonlyArray<{key:string}>}> | NonNullable<import('./workspace-plugins.mjs').PluginRegistry['sharing']>;
export function emptySharingServices(declarations?: Declarations): SharingServices;
export function sessionServices(value:unknown): SharingServices;
export function hasLegacySharing(value?: unknown): boolean;
export function sharingServices(value?: unknown, declarations?: Declarations): SharingServices;
export function sharingAliases(services: SharingServices): { canEdit: boolean; shareProjects: boolean; shareNginx: boolean; shareHttp: boolean; nginxControl: boolean };
export function visitorServices(serviceGrants: SharingServices, visitor: SharingServices): SharingServices;
export function visitorName(value: unknown): string;
type Providers = Record<string, string>;
export function sameSharingGrants(before: SharingServices | undefined, after: SharingServices | undefined, previousProviders?: Providers, nextProviders?: Providers): boolean;
type VisitorSettings = {
  providers?: Providers;
  visitors?: ReadonlyArray<{
    name: string;
    salt: string;
    hash: string;
    services: SharingServices;
    remoteAdmin?: boolean;
    projectScope?: { version: 1; mode: 'inherit' | 'closed' } | { version: 1; mode: 'selected'; allow: string[] };
  }>;
};
export function changedVisitors(previous: VisitorSettings, next: VisitorSettings): Set<string>;
