import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { openPluginManager, pluginAssetUrl, useOfficialPlugins } from './official-plugins';
import { workspaceBindings } from './workspace-bindings';
import Skeleton from './Skeleton';
import catalog from '../official-plugins.json';
import './ops-workspaces.css';

type Module = {
  bindings: string[];
  createWorkspace(host: Record<string, unknown>): Promise<Record<string, ComponentType<Record<string, unknown>>>>;
};
type Props = {
  active?: boolean; section?: 'knowledge' | 'dev-docs'; portal?: boolean; canEdit?: boolean; visitor?: string;
  seed?: unknown; edit?: boolean; sync?: boolean; resource?: string; canQuery?: boolean; canWrite?: boolean;
  canControl?: boolean; canReveal?: boolean; canRun?: boolean; canCapture?: boolean; canConnect?: boolean; canScan?: boolean;
};

export function PluginPrompt({ id, name, children }: { id: string; name?: string; children?: ReactNode }) {
  const state = useOfficialPlugins();
  if (!state.ready) return <Skeleton kind="list" label="正在检查插件…" />;
  const title = name || catalog.plugins.find(p => p.id === id)?.name || '此工作区';
  return <section className="empty-state" data-missing-plugin={id}>
    <h2>{title}</h2>
    <p>{state.error || (window.devkitPlugins ? '安装并启用插件后即可继续使用。已有数据保留在原位置。' : '请联系共享主机管理员启用此插件。')}</p>
    {id === 'cron-jobs' && <p>未启用时定时任务暂停。重新启用后从下一次计划继续，不补跑错过的任务。</p>}
    {window.devkitPlugins && <button className="run-button" onClick={() => openPluginManager(id)}>打开插件管理</button>}
    {children}
  </section>;
}

// Retain mounted editors on disable so local drafts do not disappear. Session
// panes are disposed on disconnect and a newer package creates a new instance.
export function workspacePlugin<T extends object = Props>(id: string, component: string, session = false) {
  return function WorkspacePlugin(props: T) {
    const { installed, revisions, ready } = useOfficialPlugins();
    const enabled = installed.has(id);
    const revision = revisions[id];
    const [entry, setEntry] = useState<{ revision: string; Panel: ComponentType<Record<string, unknown>> }>();
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
      if (!enabled || !revision) { if (session) setEntry(undefined); return; }
      let current = true;
      const css = document.createElement('link');
      const styles = ['git','documents'].includes(id) ? new Promise<void>((resolve, reject) => {
        css.rel = 'stylesheet';
        css.href = pluginAssetUrl(id, 'ui.css');
        css.onload = () => resolve();
        css.onerror = () => reject(Error('无法加载工作区样式。'));
        document.head.append(css);
      }) : undefined;
      setError('');
      const url = pluginAssetUrl(id, 'ui.js') + '&attempt=' + attempt;
      void Promise.all([import(/* @vite-ignore */ url) as Promise<Module>, styles]).then(async ([mod]) => {
        const bindings = await workspaceBindings(mod.bindings);
        const Panel = (await mod.createWorkspace(bindings))[component];
        if (typeof Panel !== 'function') throw Error('工作区入口与当前版本不兼容。');
        if (current) setEntry(previous => previous?.revision === revision ? previous : { revision, Panel });
      }).catch(reason => { if (current) setError('无法打开工作区。' + reason.message); });
      return () => { current = false; css.remove(); };
    }, [enabled, revision, attempt]);
    const visible = enabled && entry && entry.revision === revision;
    const extra = id === 'documents' ? {
      manualRevision: installed.has('linux-manual') ? revisions['linux-manual'] : undefined,
      onManageManual: window.devkitPlugins ? () => openPluginManager('linux-manual') : undefined,
    } : {};
    return <>
      {entry && (!session || visible) && <div style={{display:visible ? 'contents' : 'none'}} inert={!visible} data-plugin-pane={id}>
        <entry.Panel {...props} {...extra} {...(!visible ? {active:false} : {})} />
      </div>}
      {!visible && (ready && !enabled ? <PluginPrompt id={id} /> : error
        ? <div role="alert">{error} <button type="button" className="secondary-button" onClick={() => setAttempt(value => value + 1)}>重试</button></div>
        : <Skeleton kind="list" label="正在打开工作区…" />)}
    </>;
  };
}
