import { workspacePlugin } from './WorkspacePlugin';
import { lazy, Suspense, useEffect, useState, type HTMLAttributes } from 'react';
import Skeleton from './Skeleton';

export default function WorkspacePane({ hidden = false, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  const [visited, setVisited] = useState(!hidden);
  useEffect(() => { if (!hidden) setVisited(true); }, [hidden]);
  return <div {...props} hidden={hidden} inert={hidden}>
    {(visited || !hidden) && <Suspense fallback={<Skeleton kind="list" label="正在打开工作区…" />}>{children}</Suspense>}
  </div>;
}

export const HttpWorkbench = lazy(() => import('./HttpWorkbench'));
export const ProjectCenter = lazy(() => import('./ProjectCenter'));
export const KnowledgeBase = workspacePlugin('documents', 'KnowledgeBase');
export const GitWorkspace = workspacePlugin('git', 'GitWorkspace');
export const TodoLists = lazy(() => import('./TodoPluginPane'));
export const NginxCenter = lazy(() => import('./NginxCenter'));
export const JarCenter = lazy(() => import('./JarCenter'));
export const LanHosts = lazy(() => import('./LanHosts'));
export const MonitorCenter = lazy(() => import('./MonitorCenter'));
export const LogCenter = lazy(() => import('./LogCenter'));
export const DbWorkbench = workspacePlugin('db-workbench', 'DbWorkbench');
export const ContainersWorkspace = workspacePlugin('containers', 'ContainersWorkspace');
export const CronJobsWorkspace = workspacePlugin('cron-jobs', 'CronJobsWorkspace');
export const EnvVaultWorkspace = workspacePlugin('env-vault', 'EnvVaultWorkspace');
export const RunbooksWorkspace = workspacePlugin('runbooks', 'RunbooksWorkspace');
export const AuditReleaseWorkspace = workspacePlugin('audit-release', 'AuditReleaseWorkspace');
export const NetDiagWorkspace = lazy(() => import('./NetDiagWorkspace'));
export const TrafficProxyWorkspace = workspacePlugin('traffic-proxy', 'TrafficProxyWorkspace');
export const IncidentBlackboxWorkspace = workspacePlugin('incident-blackbox', 'IncidentBlackboxWorkspace');
export const ProtocolLabWorkspace = workspacePlugin('protocol-lab', 'ProtocolLabWorkspace');
export const FleetRadarWorkspace = workspacePlugin('fleet-radar', 'FleetRadarWorkspace');
export const CollaborationPage = lazy(() => import('./CollaborationPage').then(module => ({ default: module.CollaborationPage })));
export const ProjectArchive = lazy(() => import('./ProjectArchive'));
export const FileShares = lazy(() => import('./FileShares'));
export const PublishedFileShares = lazy(() => import('./FileShares').then(module => ({ default: module.PublishedFileShares })));
