import type { ApiState } from "../shared/api-workspace.mjs";
import { remoteRequest } from './workspace-remote';
export type ApiLibrary = {
  state: ApiState;
  canRestore: boolean;
  directory: string;
};
async function requestLibrary<T>(
  action: "get-library" | "save-library" | "restore-library",
  payload?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  if (!window.devkitHttp) return remoteRequest<T>('http', action, payload, signal);
  const result = await window.devkitHttp.request(action, payload);
  if (result.error) throw new Error(result.error);
  return result.data as T;
}

export const apiLibrary = requestLibrary<ApiLibrary>;

type ApiIndex = {projects: {id: string; name: string; endpoints: {
  id: string; name: string; method: string; path: string; group: string;
}[]}[]};
export async function apiIndex(signal?: AbortSignal): Promise<ApiIndex> {
  const result = await requestLibrary<ApiLibrary | ApiIndex>('get-library', { summary: true }, signal);
  // Older hosts return the full library envelope.
  return 'state' in result ? result.state : result;
}
