import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { useEffect, useState, type ComponentType } from 'react';
import { pluginAssetUrl, useOfficialPlugins } from './official-plugins';
import { useBeforeUnload, useConfirmation } from './Confirmation';
import { Modal, ModalCancel } from './project-components';
import SegmentedControl from './SegmentedControl';
import HostPathPicker from './HostPathPicker';
import Skeleton from './Skeleton';
import { findArchiveFolder } from './archive-path';
import { remoteRequest } from './workspace-remote';

const bindings = { useBeforeUnload, useConfirmation, Modal, ModalCancel, SegmentedControl,
  HostPathPicker, Skeleton, findArchiveFolder, remoteRequest };
type Props = { active: boolean; access?: { create: boolean; download: boolean }; seed?: { path: string } | { text: string } };
type Workspace = ComponentType<Props & { recovery: { draft?: unknown } }>;
type Entry = { createWorkspace(react: typeof React, runtime: typeof jsx, host: typeof bindings): Workspace };

export default function ProjectArchive({ id, recovery, ...props }: Props & { id: string; recovery: { draft?: unknown } }) {
  const version = useOfficialPlugins().revisions[id];
  const [loaded, setLoaded] = useState<{ version: string; Workspace?: Workspace }>();
  const [attempt, retry] = useState(0);
  const Workspace = loaded && loaded.version === version ? loaded.Workspace : undefined;
  useBeforeUnload(!Workspace && !!recovery.draft);
  useEffect(() => {
    setLoaded(undefined);
    if (!version) return;
    let current = true;
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = pluginAssetUrl(id, 'ui.css') + '&attempt=' + attempt;
    const styles = new Promise<void>((resolve, reject) => {
      css.onload = () => resolve();
      css.onerror = reject;
    });
    document.head.append(css);
    const url = pluginAssetUrl(id, 'ui.js') + '&attempt=' + attempt;
    void Promise.all([import(/* @vite-ignore */ url) as Promise<Entry>, styles]).then(([entry]) => {
      if (current) setLoaded({ version, Workspace: entry.createWorkspace(React, jsx, bindings) });
    }).catch(() => { if (current) setLoaded({ version }); });
    return () => { current = false; css.remove(); };
  }, [id, version, attempt]);
  if (Workspace) return <Workspace {...props} recovery={recovery} />;
  if (!version) return null;
  if (!loaded) return <Skeleton kind="list" label="正在打开代码项目打包…" />;
  return <section className="empty-state">
    <p role="alert">暂时无法打开打包工作区，请检查插件状态。</p>
    <button type="button" className="secondary-button" onClick={() => retry(n => n + 1)}>重试</button>
  </section>;
}
