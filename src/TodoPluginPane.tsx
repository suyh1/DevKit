import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { useEffect, useRef, useState } from 'react';
import type { ComponentType } from 'react';
import * as host from './todo-plugin-api';
import type { ToolId } from './tools';
import type { TodoDocument } from './planning-share-api';
import { openPluginManager, pluginAssetUrl, useOfficialPlugins } from './official-plugins';

type TodoRecovery = {
  draft: { base: TodoDocument; body: string } | null;
  settings: { current?: TodoDocument; name: string; published: boolean; reference?: string; imported?: string } | null;
};
type Props = { active: boolean; portal?: boolean; canEdit?: boolean; onOpenTool?: (tool: ToolId) => void;
  recovery?: TodoRecovery; seed?: { text: string }; consumeSeed?: () => void };
type Entry = { createWorkspace(react: typeof React, jsx: typeof jsxRuntime, api: typeof host): ComponentType<Props> };

export default function TodoPluginPane(props: Props) {
  const { installed, ready, revisions } = useOfficialPlugins();
  const revision = revisions['project-todos'];
  const enabled = installed.has('project-todos');
  const [Workspace, setWorkspace] = useState<ComponentType<Props>>();
  const [failure, setFailure] = useState(''), [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState('');
  const recovery = useRef<TodoRecovery>({ draft: null, settings: null });
  const payload = recovery.current;
  const unsaved = !!(payload.draft || payload.settings);
  host.useBeforeUnload(!enabled && unsaved);
  useEffect(() => {
    if (!enabled) { setWorkspace(undefined); setFailure(''); return; }
    setFailure(''); setWorkspace(undefined);
    let current = true;
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = pluginAssetUrl('project-todos', 'ui.css');
    const styled = new Promise<void>((resolve, reject) => {
      css.onload = () => resolve();
      css.onerror = () => reject(new Error('无法读取待办清单的样式。'));
    });
    document.head.append(css);
    const url = pluginAssetUrl('project-todos', 'ui.js');
    void Promise.all([import(/* @vite-ignore */ url) as Promise<Entry>, styled])
      .then(([entry]) => {
        if (current) setWorkspace(() => entry.createWorkspace(React, jsxRuntime, host));
      })
      .catch(error => { if (current) setFailure('无法打开待办清单。' + error.message); });
    return () => { current = false; css.remove(); };
  }, [enabled, attempt, revision]);
  if (enabled && Workspace) return <Workspace {...props} recovery={payload} />;
  if (failure && enabled) return <p role="alert">{failure} <button type="button" className="secondary-button" onClick={() => { setFailure(''); setAttempt(value => value + 1); }}>重试</button></p>;
  if (!ready || enabled) return <host.Skeleton kind="list" label="正在打开待办清单…" />;
  const exportable = payload.draft ? { text: payload.draft.body, name: payload.draft.base.name } : payload.settings ? { text: payload.settings.imported ?? payload.settings.current?.body ?? '', name: payload.settings.name } : null;
  return <section className="empty-state"><h2>待办清单</h2><p>{props.portal ? '共享主机尚未启用待办清单插件。' : '安装并启用待办清单后，即可在这里使用已有清单。'}</p>
    {unsaved && <p>此页保留了未保存的编辑。插件再次启用后可以继续编辑。</p>}
    {exportable && <button type="button" className="secondary-button" onClick={() => {
      void host.saveText(exportable.text, (exportable.name || '待办草稿') + '.todo').then(setMessage, error => setMessage(error.message));
    }}>导出草稿</button>}
    {!props.portal && <button type="button" className="run-button" onClick={() => openPluginManager('project-todos')}>打开插件管理</button>}
    {message && <p role="status">{message}</p>}
  </section>;
}
