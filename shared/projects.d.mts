export type QueryRow = {
  id: string;
  key: string;
  value: string;
  enabled: boolean;
};
export type Project = {
  id: string;
  name: string;
  code: string;
  group: string;
  description: string;
  url: string;
  enabled: boolean;
  query: QueryRow[];
  resources?: ProjectResources;
};
export const projectModules: readonly ['http','jar','nginx','monitor'];
export const resourceLimit: number;
export type ProjectResources = {
  version?: 2;
  http?: string;
  monitor?: string;
  jar?: string | string[];
  nginx?: string | string[];
};
export function projectResourceIds(resources: ProjectResources | undefined, module: typeof projectModules[number]): string[];
export function changeProjectResource(resources: ProjectResources | undefined, module: 'jar'|'nginx', id: string, selected: boolean): ProjectResources;
export type Profile = {
  id: string;
  name: string;
  description: string;
  variables: { key: string; value: string }[];
  projects: Project[];
};
export type ProjectState = {
  schemaVersion: 2;
  revision: number;
  profiles: Profile[];
};
export const LIMITS: {
  projects: number;
  profiles: number;
  variables: number;
  query: number;
  bytes: number;
};
export function validateState(input: unknown): ProjectState;
export function initialState(): ProjectState;
export function resolveProject(
  project: Project,
  profile: Profile,
): {
  url: string;
  enabled: boolean;
  error: string;
  localOnly: boolean;
  missingVariables: string[];
};
export function resolveProfile(profile: Profile): ReturnType<typeof resolveProject>[];
export function importState(input: string): ProjectState;
export function exportState(state: ProjectState): string;
export function mergeProjectState(
  current: ProjectState,
  imported: ProjectState,
): ProjectState;
