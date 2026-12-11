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
export const KnowledgeBase = lazy(() => import('./KnowledgeBase'));
export const GitWorkspace = lazy(() => import('./GitWorkspace'));
export const TodoLists = lazy(() => import('./TodoPluginPane'));
export const NginxCenter = lazy(() => import('./NginxCenter'));
export const JarCenter = lazy(() => import('./JarCenter'));
export const LanHosts = lazy(() => import('./LanHosts'));
export const MonitorCenter = lazy(() => import('./MonitorCenter'));
export const LogCenter = lazy(() => import('./LogCenter'));
export const DbWorkbench = lazy(() => import('./DbWorkbench'));
export const ContainersWorkspace = lazy(() => import('./ContainersWorkspace'));
export const CronJobsWorkspace = lazy(() => import('./CronJobsWorkspace'));
export const EnvVaultWorkspace = lazy(() => import('./EnvVaultWorkspace'));
export const RunbooksWorkspace = lazy(() => import('./RunbooksWorkspace'));
export const AuditReleaseWorkspace = lazy(() => import('./AuditReleaseWorkspace'));
export const NetDiagWorkspace = lazy(() => import('./NetDiagWorkspace'));
export const TrafficProxyWorkspace = lazy(() => import('./TrafficProxyWorkspace'));
export const IncidentBlackboxWorkspace = lazy(() => import('./IncidentBlackboxWorkspace'));
export const ProtocolLabWorkspace = lazy(() => import('./ProtocolLabWorkspace'));
export const FleetRadarWorkspace = lazy(() => import('./FleetRadarWorkspace'));
export const CollaborationPage = lazy(() => import('./CollaborationPage').then(module => ({ default: module.CollaborationPage })));
export const ProjectArchive = lazy(() => import('./ProjectArchive'));
export const FileShares = lazy(() => import('./FileShares'));
export const PublishedFileShares = lazy(() => import('./FileShares').then(module => ({ default: module.PublishedFileShares })));
