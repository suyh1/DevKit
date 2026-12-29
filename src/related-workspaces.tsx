import {useOfficialPlugins} from './official-plugins';
import { useActiveCatalog } from './active-catalog';
import { builtInWorkspaces } from '../shared/workspace-plugins.mjs';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { workspaceModules } from './catalog';
import type { WorkspaceModuleId } from './catalog';
import { remoteAccess } from './workspace-remote';
import { openWorkspaceLink, parseWorkspaceLink, workspaceHash } from './workspace-links';
import type { SharingServices } from '../shared/sharing.mjs';

const Feedback = createContext<(text: string) => void>(() => {});
export const useWorkspaceFeedback = () => useContext(Feedback);
export function WorkspaceFeedback({ children }: { children: ReactNode }) {
  const [bubble, setBubble] = useState<{ text: string; container: Element } | null>(null);
  useEffect(() => {
    if (!bubble) return;
    const clear = () => setBubble(null);
    const timer = window.setTimeout(clear, 5000);
    window.addEventListener('hashchange', clear);
    return () => { clearTimeout(timer); window.removeEventListener('hashchange', clear); };
  }, [bubble]);
  return <Feedback.Provider value={text => setBubble({ text, container: document.activeElement?.closest('dialog[open]') || document.body })}>
    {children}
    {bubble && createPortal(<div className="workspace-access-bubble" role="status">{bubble.text}</div>, bubble.container)}
  </Feedback.Provider>;
}

const permissions:Record<string,string> = { edit: '编辑', send: '发送请求', control: '运行管理', jar: '服务日志', nginx: 'Nginx 日志' } as const;
export function workspaceRestriction<P extends WorkspaceModuleId>(page: P, ...required: (keyof SharingServices[P] & string)[]) {
  const access = remoteAccess();
  if (!access) return '';
  const grant = access.services?.[page];
  const name = workspaceModules.find(item => item.id === page)?.name ?? '共享栏目';
  if (!grant?.enabled) return `「${name}」未向当前访客共享。`;
  const missing = required.find(key => !grant[key]);
  return missing ? `当前访客没有「${name}」的${permissions[missing] ?? missing}权限。` : '';
}

export function useWorkspaceGuard() {
  const feedback = useWorkspaceFeedback();
  return <P extends WorkspaceModuleId,>(page: P, ...required: (keyof SharingServices[P] & string)[]) => {
    const restriction = workspaceRestriction(page, ...required);
    if (restriction) feedback(restriction);
    return !restriction;
  };
}

type ProjectOrigin = { name: string; id: string; opener?: HTMLElement | null; restore?: () => void };
type ProjectVisit = ProjectOrigin & { destination: string };

export function ProjectReturn({ page }: { page: string }) {
  const [visit, setVisit] = useState<ProjectVisit | null>(null);
  const returning = useRef<(ProjectVisit & { previousFocus: Element | null }) | null>(null);
  // A frame after changing the hash can still belong to the service page.
  // Wait for the project pane to lose hidden/inert before reopening its dialog.
  useLayoutEffect(() => {
    const pending = returning.current;
    returning.current = null;
    const anchor = pending?.opener;
    if (!anchor?.isConnected || page !== 'projects' || location.hash !== workspaceHash('projects')) return;
    // The user can move to a global control before the hash change commits.
    if (document.activeElement !== document.body && document.activeElement !== pending?.previousFocus) return;
    if (anchor.closest('[hidden], [inert]') || document.querySelector('dialog[open]')) return;
    anchor.focus({ preventScroll: true });
    anchor.scrollIntoView({ block: 'nearest' });
    pending?.restore?.();
  }, [page]);
  useEffect(() => {
    const remember = (event: Event) => {
      returning.current = null;
      setVisit((event as CustomEvent<ProjectVisit>).detail);
    };
    const follow = () => {
      if (location.hash !== workspaceHash('projects')) returning.current = null;
      setVisit(current => current?.destination === location.hash ? current : null);
    };
    window.addEventListener('devkit-project-visit', remember);
    window.addEventListener('hashchange', follow);
    return () => { window.removeEventListener('devkit-project-visit', remember); window.removeEventListener('hashchange', follow); };
  }, []);
  if (!visit || visit.destination !== location.hash || parseWorkspaceLink(visit.destination)?.page !== page) return null;
  return <button className="project-return" title={visit.name} onClick={() => {
    const anchor = visit.opener?.isConnected ? visit.opener : null;
    returning.current = anchor ? { ...visit, previousFocus: document.activeElement } : null;
    openWorkspaceLink('projects', anchor ? undefined : visit.id);
    setVisit(null);
  }}>返回项目 · {visit.name}</button>;
}

export function RelatedLink({ page, id, children, onOpen, project }: { project?: ProjectOrigin; page: WorkspaceModuleId; id?: string; children: ReactNode; onOpen?: (button: HTMLButtonElement) => void }) {
  const guard = useWorkspaceGuard();
  if (!useActiveCatalog().hasWorkspace(page) && !builtInWorkspaces.has(page)) return null;
  return <button type="button" className="text-button" onClick={event => {
    if (!guard(page)) return;
    const opener = project?.opener ?? event.currentTarget;
    onOpen?.(event.currentTarget);
    openWorkspaceLink(page, id);
    if (project) window.dispatchEvent(new CustomEvent<ProjectVisit>('devkit-project-visit', {
      detail: { ...project, opener, destination: location.hash },
    }));
  }}>{children}</button>;
}

type CreatePage = WorkspaceModuleId;

export function WorkspaceShortcuts({from,resource}:{from:string;resource:string}) {
  const {desktop,registry}=useOfficialPlugins();
  const grants=remoteAccess()?.services;
  return <>{desktop.flatMap(entry=>{
    if(entry.group!=='workspaces' || registry.workspaces[entry.id]!==entry.provider) return [];
    if(grants && !grants[entry.id]?.enabled) return [];
    return (entry.shortcuts??[]).filter(link=>link.from===from).map((link,i)=>{
      const key=entry.id+'/'+i;
      if(link.action==='create') return grants && (!link.permission || !grants[entry.id]?.[link.permission]) ? null :
        <CreateRelated key={key} from={from} page={entry.id} resource={resource} required={link.permission}>{link.label}</CreateRelated>;
      return <RelatedLink key={key} page={entry.id} id={(link.prefix??'')+resource}>{link.label}</RelatedLink>;
    });
  })}</>;
}
type Creation = { page: CreatePage; from: WorkspaceModuleId; resource?: string; pending: boolean };

// Keep the origin's resource hash and any outer creation when opening a nested form.
export function CreateRelated({ from, page, resource, beforeOpen, children, required='edit' }: { required?:string; beforeOpen?: () => boolean; from: WorkspaceModuleId; page: CreatePage; resource?: string; children: ReactNode }) {
  const guard = useWorkspaceGuard();
  if (!useActiveCatalog().hasWorkspace(page) && !builtInWorkspaces.has(page)) return null;
  return <button type="button" className="text-button" onClick={() => {
    if (!guard(page,required) || (beforeOpen && !beforeOpen())) return;
    if (parseWorkspaceLink(location.hash)?.page !== from) history.replaceState(history.state, '', workspaceHash(from));
    history.pushState({ creation: { page, from, resource, pending: true } satisfies Creation }, '', workspaceHash(page));
    window.dispatchEvent(new Event('hashchange'));
  }}>{children}</button>;
}

export function useRelatedCreation(page: CreatePage, ready: boolean, open: (from: WorkspaceModuleId, resource?: string) => void) {
  const opened = useRef(false);
  useEffect(() => {
    const request: Creation | undefined = history.state?.creation;
    if (ready && location.hash === workspaceHash(page) && request?.page === page && request.pending) {
      history.replaceState({ ...history.state, creation: { ...request, pending: false } }, '');
      opened.current = true;
      open(request.from, request.resource);
    }
  }, [ready, page, open]);
  return () => {
    if (opened.current && location.hash === workspaceHash(page) && history.state?.creation?.page === page) {
      opened.current = false;
      history.replaceState(null, '');
      history.back();
      return true;
    }
    return false;
  };
}
