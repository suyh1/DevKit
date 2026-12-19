import { createContext, lazy, memo, Suspense, useContext, useLayoutEffect, useState, type HTMLAttributes } from 'react';
import Skeleton from './Skeleton';

const HoldPane = createContext<((hold: boolean) => void) | undefined>(undefined);

// Only pages explicitly opting into reclamation supply tabOpen. Their owner
// keeps drafts or active operations alive after the navigation tab is closed.
export function useRetainWorkspace(hold: boolean) {
  const retain = useContext(HoldPane);
  useLayoutEffect(() => {
    if (!hold || !retain) return;
    retain(true);
    return () => retain(false);
  }, [hold, retain]);
}

type PaneProps = HTMLAttributes<HTMLDivElement> & {
  tabOpen?: boolean;
  // Local desktop panes only. Always publish a visibility transition, and
  // pass through every change to permissions and drafts on the shared site.
  idleDeps?: readonly unknown[];
};

function WorkspacePane({ hidden = false, children, tabOpen = true, idleDeps: _idle, ...props }: PaneProps) {
  const [visited, setVisited] = useState(!hidden);
  const [held, setHeld] = useState(false);
  const mounted = !hidden || (visited && (tabOpen || held));
  useLayoutEffect(() => { setVisited(mounted); }, [mounted]);
  return <div {...props} hidden={hidden} inert={hidden}>
    {mounted && <HoldPane.Provider value={setHeld}>
      <Suspense fallback={<Skeleton kind="list" label="正在打开工作区…" />}>{children}</Suspense>
    </HoldPane.Provider>}
  </div>;
}

export default memo(WorkspacePane, (a, b) => !!a.hidden && !!b.hidden && a.tabOpen === b.tabOpen &&
  !!a.idleDeps && a.idleDeps.length === b.idleDeps?.length &&
  a.idleDeps.every((dep, index) => Object.is(dep, b.idleDeps![index])));

export const HttpWorkbench = lazy(() => import('./HttpWorkbench'));
export const ProjectCenter = lazy(() => import('./ProjectCenter'));
export const NginxCenter = lazy(() => import('./NginxCenter'));
export const JarCenter = lazy(() => import('./JarCenter'));
export const LanHosts = lazy(() => import('./LanHosts'));
export const MonitorCenter = lazy(() => import('./MonitorCenter'));
export const LogCenter = lazy(() => import('./LogCenter'));
export const NetDiagWorkspace = lazy(() => import('./NetDiagWorkspace'));
export const CollaborationPage = lazy(() => import('./CollaborationPage').then(module => ({ default: module.CollaborationPage })));
export const FileShares = lazy(() => import('./FileShares'));
export const PublishedFileShares = lazy(() => import('./FileShares').then(module => ({ default: module.PublishedFileShares })));
