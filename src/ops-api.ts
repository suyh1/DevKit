import { remoteRequest } from './workspace-remote';

export type OpsModule =
  | 'db-workbench'
  | 'containers'
  | 'cron-jobs'
  | 'env-vault'
  | 'runbooks'
  | 'audit-release'
  | 'net-diag'
  | 'traffic-proxy'
  | 'incident-blackbox'
  | 'protocol-lab'
  | 'fleet-radar';

declare global {
  interface Window {
    devkitOps?: {
      request(module: OpsModule, action: string, input?: unknown): Promise<{ data?: unknown; error?: string }>;
    };
  }
}

export const isOpsDesktop = () => Boolean(window.devkitOps);

export async function opsRequest<T>(module: OpsModule, action: string, input?: unknown): Promise<T> {
  if (!window.devkitOps) return remoteRequest<T>(module, action, input);
  const result = await window.devkitOps.request(module, action, input);
  if (result.error) throw new Error(result.error);
  return result.data as T;
}
