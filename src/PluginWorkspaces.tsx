import { DraftContext, DraftSession, registerDraftGuard } from './plugin-drafts';
import { PluginBoundary } from './PluginBoundary';
import { useConfirmation } from './Confirmation';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { MotionToast } from './Motion';
import { saveText } from './files';
import { useOfficialPlugins } from './official-plugins';
import { PluginPanel } from './WorkspacePlugin';
import WorkspacePane, { CollaborationPage } from './WorkspacePane';
import { useActiveCatalog } from './active-catalog';
import { entryRoute, workspaceAddress } from './entry-routes';
import type { WorkspaceModuleId } from './catalog';
import type { ToolId } from './tools';
import type { HttpDraft } from './http-model';
import type { SharingServices } from '../shared/sharing.mjs';
import { canEditSection } from './workspace-remote';

type Props = {
  page?: string; services?: SharingServices; visitor?: string;
  seed?: { page: WorkspaceModuleId; text: string };
  consumeSeed?: () => void;
  onOpenTool?: (id: ToolId) => void; onPrepareHttp: (draft: HttpDraft) => void;
  portalActions?: HTMLElement | null;
};

type Recovery = { dirty?: boolean; exportDraft?: { name: string; text: string; notice: string } };

function DraftNotice({ name, text, notice }: NonNullable<Recovery['exportDraft']>) {
  const [message, setMessage] = useState('');
  const [dismissed, dismiss] = useState(false);
  if (dismissed) return null;
  return createPortal(<section className="notice-stack plugin-draft-notice">
    <MotionToast onClose={() => dismiss(true)}>
      <span>{notice}{message}</span>
      <button type="button" onClick={() => void saveText(text, name).then(setMessage, error => setMessage(error.message))}>导出草稿</button>
      <button type="button" aria-label="关闭通知" onClick={() => dismiss(true)}><X size={14} /></button>
    </MotionToast>
  </section>, document.body);
}

function DraftScope({ provider, session, name, children }: { provider: string; name?: string; session: DraftSession; children: ReactNode }) {
  const confirm = useConfirmation();
  useLayoutEffect(() => {
    const stop = registerDraftGuard(provider, session, confirm, name);
    return () => { stop(); session.detach(); };
  }, [provider, session, confirm, name]);
  return <DraftContext.Provider value={session}>{children}</DraftContext.Provider>;
}

// Drafts belong to the session. Unregistering a route disposes its entire
// plugin component tree, including subscriptions, styles and async loaders.
export default function PluginWorkspaces({ page, services, visitor, seed, consumeSeed, onOpenTool, onPrepareHttp, portalActions }: Props) {
  const { registry, revisions, desktop, collaboration } = useOfficialPlugins();
  const { providers } = useActiveCatalog();
  const recoveries = useRef(new Map<string, Recovery>());
  const drafts = useRef(new Map<string, DraftSession>());
  const portal = !!services;
  const routes = registry.workspaces;
  useEffect(() => {
    // Re-enabling a plugin does not reopen its editor until the next visit.
    const protectDrafts = (event: BeforeUnloadEvent) => {
      if (![...recoveries.current.values()].some(state => state.dirty)
          && ![...drafts.current.values()].some(session => session.dirty)) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', protectDrafts);
    return () => window.removeEventListener('beforeunload', protectDrafts);
  }, []);
  return <>
    {[...recoveries.current].map(([key, state]) => state.exportDraft && !routes[entryRoute(key.split(':')[1])]
      ? <DraftNotice key={key} {...state.exportDraft} /> : null)}
    {Object.entries(routes).map(([key, provider]) => {
      const id = key as WorkspaceModuleId;
      if (provider === 'core' || (services && !services[id]?.enabled)) return null;
      const active = page === id;
      const access = services?.[id];
      const edit = !portal || canEditSection(access);
      const permissions = Object.fromEntries(Object.entries(access ?? {}).map(([key, value]) =>
        ['can' + key[0].toUpperCase() + key.slice(1), value]));
      const input = seed?.page === id ? seed : undefined;
      const scope = provider + ':' + workspaceAddress(id);
      const session = drafts.current.get(scope) ?? new DraftSession();
      drafts.current.set(scope, session);
      const recovery = recoveries.current.get(scope) ?? {};
      recoveries.current.set(scope, recovery);
      return <DraftScope key={scope + ':' + revisions[provider]} provider={provider} session={session}
        name={desktop.find(entry => entry.group === 'workspaces' && entry.id === id)?.name}>
        <WorkspacePane data-plugin-pane={provider} id={'panel-' + id} hidden={!active}
        data-motion-page={portal ? undefined : true} className={portal ? 'portal-page' : 'workspace'}>
        <PluginBoundary>
        {collaboration.includes(provider)
          ? <CollaborationPage module={id as import('./collab-api').CollabModule} active={active} edit={edit === true} onPrepareHttp={onPrepareHttp} portalActions={portalActions} />
        : <PluginPanel id={provider} component={desktop.find(entry => entry.group === 'workspaces' && entry.id === id)?.component} props={{ ...permissions, active, portal, visitor, section: id,
            recovery, canEdit: edit, onOpenTool, tools: providers, consumeSeed, access,
            edit, seed: input }} />}
        </PluginBoundary>
        </WorkspacePane>
      </DraftScope>;
    })}
  </>;
}
