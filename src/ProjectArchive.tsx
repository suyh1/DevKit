import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { openPluginManager, pluginAssetUrl, useOfficialPlugins } from './official-plugins';
import { useBeforeUnload, useConfirmation } from './Confirmation';
import { Modal, ModalCancel } from './project-components';
import SegmentedControl from './SegmentedControl';
import HostPathPicker from './HostPathPicker';
import Skeleton from './Skeleton';
import { findArchiveFolder } from './archive-path';
import { remoteRequest } from './workspace-remote';

const id = 'project-archive';
const bindings = { useBeforeUnload, useConfirmation, Modal, ModalCancel, SegmentedControl,
  HostPathPicker, Skeleton, findArchiveFolder, remoteRequest };
type Props = { active: boolean; access?: { create: boolean; download: boolean }; seed?: { path: string } };
type Workspace = ComponentType<Props & { recovery: { draft?: unknown } }>;
type Entry = { createWorkspace(react: typeof React, runtime: typeof jsx, host: typeof bindings): Workspace };

export default function ProjectArchive(props: Props) {
  const { installed, ready, revisions } = useOfficialPlugins();
  const version = installed.has(id) ? revisions[id] : undefined;
  const recovery = useRef<{ draft?: unknown }>({});
  const [loaded, setLoaded] = useState<{ version: string; Workspace?: Workspace }>();
  const [attempt, retry] = useState(0);
  const Workspace = loaded && loaded.version === version ? loaded.Workspace : undefined;
  useBeforeUnload(!Workspace && !!recovery.current.draft);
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
  }, [version, attempt]);
  if (Workspace) return <Workspace {...props} recovery={recovery.current} />;
  if (!ready || (version && !loaded)) return <Skeleton kind="list" label="正在打开代码项目打包…" />;
  return <section className="empty-state">
    <h1>代码项目打包</h1>
    {version ? <><p role="alert">暂时无法打开打包工作区，请检查插件状态。</p>
      <button type="button" className="secondary-button" onClick={() => retry(n => n + 1)}>重试</button></>
      : <p>{props.access ? '共享主机尚未启用代码项目打包插件。' : '安装并启用插件后，可以选择项目文件夹、预览排除规则和保存压缩包。'}</p>}
    {!!recovery.current.draft && <p>本次会话保留了未保存的打包规则，启用插件后可继续编辑。</p>}
    {!props.access && <button className="run-button" type="button" onClick={() => openPluginManager(id)}>管理代码项目打包插件</button>}
  </section>;
}
