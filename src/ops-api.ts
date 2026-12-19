import { remoteRequest } from './workspace-remote';

export type OpsModule = string;

declare global {
  interface Window {
    devkitOps?: {
      request(module: OpsModule, action: string, input?: unknown): Promise<{ data?: unknown; error?: string; status?: number }>;
    };
  }
}

export const isOpsDesktop = () => Boolean(window.devkitOps);

export async function opsRequest<T>(module: OpsModule, action: string, input?: unknown, signal?: AbortSignal): Promise<T> {
  if (!window.devkitOps) return remoteRequest<T>(module, action, input, signal);
  const result = await window.devkitOps.request(module, action, input);
  if (result.error) throw Object.assign(new Error(result.error), { status: result.status });
  return result.data as T;
}
