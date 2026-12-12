import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { useEffect, useState } from 'react';
import type { ComponentType } from 'react';
import * as host from './todo-plugin-api';
import type { ToolId } from './tools';
import type { TodoDocument } from './planning-share-api';
import { useActiveCatalog } from './active-catalog';
import { pluginAssetUrl, useOfficialPlugins } from './official-plugins';

export type TodoRecovery = {
  draft: { base: TodoDocument; body: string } | null;
  settings: { current?: TodoDocument; name: string; published: boolean; reference?: string; imported?: string } | null;
};
type Props = { active: boolean; portal?: boolean; canEdit?: boolean; onOpenTool?: (tool: ToolId) => void;
  recovery: TodoRecovery; workspaces?: Record<string,string>; tools?: Record<string,string>; seed?: { text: string }; consumeSeed?: () => void };
type Entry = { createWorkspace(react: typeof React, jsx: typeof jsxRuntime, api: typeof host): ComponentType<Props> };

export default function TodoPluginPane({ id, ...props }: Props & { id: string }) {
  const { registry, revisions } = useOfficialPlugins();
  const { providers } = useActiveCatalog();
  const revision = revisions[id];
  const [Workspace, setWorkspace] = useState<ComponentType<Props>>();
  const [failure, setFailure] = useState(''), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!revision) return;
    setFailure(''); setWorkspace(undefined);
    let current = true;
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = pluginAssetUrl(id, 'ui.css');
    const styled = new Promise<void>((resolve, reject) => {
      css.onload = () => resolve();
      css.onerror = () => reject(new Error('无法读取待办清单的样式。'));
    });
    document.head.append(css);
    const url = pluginAssetUrl(id, 'ui.js');
    void Promise.all([import(/* @vite-ignore */ url) as Promise<Entry>, styled])
      .then(([entry]) => {
        if (current) setWorkspace(() => entry.createWorkspace(React, jsxRuntime, host));
      })
      .catch(error => { if (current) setFailure('无法打开待办清单。' + error.message); });
    return () => { current = false; css.remove(); };
  }, [id, attempt, revision]);
  if (Workspace) return <Workspace {...props} workspaces={registry.workspaces} tools={providers} />;
  if (failure) return <p role="alert">{failure} <button type="button" className="secondary-button" onClick={() => { setFailure(''); setAttempt(value => value + 1); }}>重试</button></p>;
  return <host.Skeleton kind="list" label="正在打开待办清单…" />;
}
