import { DraftContext } from './plugin-drafts';
import { PluginBoundary } from './PluginBoundary';
import { useContext, useEffect, useRef, useState, type ComponentType } from 'react';
import { openPluginManager, pluginAssetUrl, useOfficialPlugins } from './official-plugins';
import { workspaceBindings } from './workspace-bindings';
import Skeleton from './Skeleton';
import { remoteAccess } from './workspace-remote';
import './ops-workspaces.css';

type Module = {
  bindings: string[];
  createWorkspace(host: Record<string, unknown>): Promise<Record<string, ComponentType<Record<string, unknown>>>>;
};
export function workspacePlugin<T extends object>(id: string, component: string) {
  return function WorkspacePlugin(props: T) {
    return <PluginPanel id={id} component={component} props={props} />;
  };
}

export function PluginPanel({ id, component, props }: { id: string; component?: string; props: object }) {
  const { registry, revisions, styles: styledPlugins } = useOfficialPlugins();
  const revision = revisions[id];
  const live = useRef(registry);
  live.current = registry;
  const draftSession = useContext(DraftContext);
  const hasStyles = styledPlugins.includes(id);
  const [entry, setEntry] = useState<{ revision: string; Panel: ComponentType<Record<string, unknown>> }>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!revision) return;
    let current = true;
    const css = document.createElement('link');
    const styles = hasStyles ? new Promise<void>((resolve, reject) => {
      css.rel = 'stylesheet';
      css.href = pluginAssetUrl(id, 'ui.css');
      css.onload = () => resolve();
      css.onerror = () => reject(Error('无法加载工作区样式。'));
      document.head.append(css);
    }) : undefined;
    setError('');
    const url = pluginAssetUrl(id, 'ui.js') + '&attempt=' + attempt;
    void Promise.all([import(/* @vite-ignore */ url) as Promise<Module>, styles]).then(async ([mod]) => {
      if (!current) return;
      const bindings = await workspaceBindings(mod.bindings, id, () => live.current);
      if (!current) return;
      const panels = await mod.createWorkspace(bindings);
      const Panel = component ? panels[component] : Object.values(panels)[0];
      if (typeof Panel !== 'function') throw Error('工作区入口与当前版本不兼容。');
      if (current) setEntry(previous => previous?.revision === revision ? previous : { revision, Panel });
    }).catch(reason => { if (current) setError('无法打开工作区。' + reason.message); });
    return () => { current = false; css.remove(); };
  }, [id, component, revision, hasStyles, attempt]);
  if (!revision) return null;
  if (error) return <div role="alert">{error} <button type="button" className="secondary-button" onClick={() => setAttempt(value => value + 1)}>重试</button></div>;
  if (!entry || entry.revision !== revision) return <Skeleton kind="list" label="正在打开工作区…" />;
  function workspaceGranted(key: string, permission: string) {
    const item = live.current.entries?.[key];
    if (!item || key.split('/')[2] !== 'workspaces' || live.current.workspaces[item.route] !== item.provider) return false;
    const grants = remoteAccess()?.services;
    if (!grants) return !!window.devkitPlugins;
    const access = grants[item.route as keyof typeof grants];
    return access?.enabled === true && Object.hasOwn(access, permission) && access[permission as keyof typeof access] === true;
  }
  const workspaceEntries = Object.fromEntries(Object.entries(registry.entries ?? {}).filter(([key, item]) =>
    key.split('/')[2] === 'workspaces' && registry.workspaces[item.route] === item.provider));
  return <PluginBoundary key={revision}><entry.Panel {...props} draftSession={draftSession} protocols={registry.protocols} workspaces={registry.workspaces} workspaceEntries={workspaceEntries} workspaceGranted={workspaceGranted}
      features={registry.features} revisions={revisions} managePlugin={window.devkitPlugins ? openPluginManager : undefined} /></PluginBoundary>;
}
