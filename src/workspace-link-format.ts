import { workspaceModules, type WorkspaceModuleId } from './catalog';
import { entryRoute } from './entry-routes';

export type WorkspaceLink = { page: WorkspaceModuleId; id?: string };
export function parseWorkspaceLink(hash: string): WorkspaceLink | undefined {
  const parts = hash.slice(1).split('/');
  const name=parts.length>=4 && parts[2]==='workspaces'
    ? entryRoute(parts.splice(0,4).join('/')) : parts.shift();
  const resource = parts.join('/');
  const page = workspaceModules.find(item => item.id === name)?.id;
  if (!page || !resource) return page ? { page } : undefined;
  try { return { page, id: decodeURIComponent(resource).slice(0, 240) }; }
  catch { return { page, id: resource.slice(0, 240) }; }
}
