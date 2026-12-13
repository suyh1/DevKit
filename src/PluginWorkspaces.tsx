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
import WorkspacePane, { CollaborationPage, ProjectArchive, TodoLists } from './WorkspacePane';
import type { TodoRecovery } from './TodoPluginPane';
import type { WorkspaceModuleId } from './catalog';
import type { ToolId } from './tools';
import type { HttpDraft } from './http-model';
import type { SharingServices } from '../shared/sharing.mjs';

type Props = {
  page?: string; services?: SharingServices; visitor?: string;
  seed?: { page: WorkspaceModuleId; text: string }; gitSeed?: import('./git-api').GitSeed;
  archiveSeed?: { path: string }; consumeSeed?: () => void;
  onOpenTool?: (id: ToolId) => void; onPrepareHttp: (draft: HttpDraft) => void;
  portalActions?: HTMLElement | null;
};

function TodoDraftNotice({ draft, settings }: TodoRecovery) {
  const [message, setMessage] = useState('');
  const [dismissed, dismiss] = useState(false);
  if (dismissed || (!draft && !settings)) return null;
  const text = draft?.body ?? settings?.imported ?? settings?.current?.body ?? '';
  const name = draft?.base.name || settings?.name || '待办草稿';
  return createPortal(<section className="notice-stack todo-draft-notice">
    <MotionToast onClose={() => dismiss(true)}>
      <span>已保留了未保存的编辑。重新启用待办清单后可继续编辑。{message}</span>
      <button type="button" onClick={() => void saveText(text, name + '.todo').then(setMessage, error => setMessage(error.message))}>导出草稿</button>
      <button type="button" aria-label="关闭通知" onClick={() => dismiss(true)}><X size={14} /></button>
    </MotionToast>
  </section>, document.body);
}

function DraftScope({ provider, session, children }: { provider: string; session: DraftSession; children: ReactNode }) {
  const confirm = useConfirmation();
  useLayoutEffect(() => {
    const stop = registerDraftGuard(provider, session, confirm);
    return () => { stop(); session.detach(); };
  }, [provider, session, confirm]);
  return <DraftContext.Provider value={session}>{children}</DraftContext.Provider>;
}

// Drafts belong to the session. Unregistering a route disposes its entire
// plugin component tree, including subscriptions, styles and async loaders.
export default function PluginWorkspaces({ page, services, visitor, seed, gitSeed, archiveSeed, consumeSeed, onOpenTool, onPrepareHttp, portalActions }: Props) {
  const { registry, revisions, desktop } = useOfficialPlugins();
  const todo = useRef<TodoRecovery>({ draft: null, settings: null });
  const drafts = useRef(new Map<string, DraftSession>());
  const archive = useRef<{ draft?: unknown }>({});
  const portal = !!services;
  const routes = registry.workspaces;
  useEffect(() => {
    // Re-enabling a plugin does not reopen its editor until the next visit.
    const protectDrafts = (event: BeforeUnloadEvent) => {
      const { draft, settings } = todo.current;
      if ((!draft || draft.base.body === draft.body) && !settings && !archive.current.draft
          && ![...drafts.current.values()].some(session => session.dirty)) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', protectDrafts);
    return () => window.removeEventListener('beforeunload', protectDrafts);
  }, []);
  return <>
    {!routes['project-todos'] && <TodoDraftNotice {...todo.current} />}
    {Object.entries(routes).map(([key, provider]) => {
      const id = key as WorkspaceModuleId;
      if (provider === 'core' || (services && !services[id]?.enabled)) return null;
      const active = page === id;
      const access = services?.[id];
      const edit = access && 'edit' in access ? access.edit : !portal;
      const permissions = Object.fromEntries(Object.entries(access ?? {}).map(([key, value]) =>
        ['can' + key[0].toUpperCase() + key.slice(1), value]));
      const input = seed?.page === id ? seed : undefined;
      const scope = provider + ':' + id;
      const session = drafts.current.get(scope) ?? new DraftSession();
      drafts.current.set(scope, session);
      return <DraftScope key={scope + ':' + revisions[provider]} provider={provider} session={session}>
        <WorkspacePane data-plugin-pane={provider} id={'panel-' + id} hidden={!active}
        data-motion-page={portal ? undefined : true} className={portal ? 'portal-page' : 'workspace'}>
        <PluginBoundary>
        {id === 'project-todos' ? <TodoLists id={provider} active={active} portal={portal} canEdit={edit}
          recovery={todo.current} seed={input} consumeSeed={consumeSeed} onOpenTool={onOpenTool} />
        : id === 'project-archive' ? <ProjectArchive id={provider} active={active} access={services?.[id]} seed={input ?? archiveSeed} recovery={archive.current} />
        : id === 'mock' || id === 'whiteboard' || id === 'relay'
          ? <CollaborationPage module={id} active={active} edit={edit} onPrepareHttp={onPrepareHttp} portalActions={portalActions} />
        : <PluginPanel id={provider} component={desktop.find(entry => entry.group === 'workspaces' && entry.id === id)?.component} props={{ ...permissions, active, portal, visitor, section: id,
            edit, sync: services?.git.sync ?? true, seed: id === 'git' ? gitSeed : input }} />}
        </PluginBoundary>
        </WorkspacePane>
      </DraftScope>;
    })}
  </>;
}
