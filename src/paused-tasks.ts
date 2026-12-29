import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { OfficialPlugin } from './official-plugins';
import type { EditorLanguage } from './CodeEditor';
import type { Task } from './workbench';

type Identity = { files?: string[]; name: string; pluginId?: string };
export type PausedTask = Identity & { task: Task; ready: boolean; label: string; language?: EditorLanguage };
export type EditorPosition = { anchor: number; head: number; top: number; left: number };
export type TaskCursor = { position?: EditorPosition; focus?: boolean; language?: EditorLanguage };

// Session-only display metadata. Do not hold plugin components or callbacks
// once their authorized registry entries have gone away.
export function usePausedTasks(tasks: Task[], available: Task[], tools: Map<string, { name: string }>,
  providers: Record<string,string>, plugins: OfficialPlugin[],
  files: ReadonlyMap<string, {file?: File; right?: File}>) {
  const identities = useRef(new Map<string, Identity>());
  const cursors = useRef(new Map<string, TaskCursor>());
  const [waiting, setWaiting] = useState<Set<string>>(() => new Set());
  const [announcement, setAnnouncement] = useState('');
  const unavailable = useMemo(() => {
    const enabled = new Set(available.map(item => item.id));
    return new Set(tasks.filter(task => !enabled.has(task.id)).map(task => task.id));
  }, [tasks, available]);
  const previous = useRef(new Set<string>());
  useLayoutEffect(() => {
    const ids = new Set(tasks.map(task => task.id));
    for (const id of identities.current.keys()) if (!ids.has(id)) identities.current.delete(id);
    for (const id of cursors.current.keys()) if (!ids.has(id)) cursors.current.delete(id);
    for (const task of available) {
      const pluginId = providers[task.toolId];
      if (!pluginId || pluginId === 'core') continue;
      identities.current.set(task.id, { pluginId, name: tools.get(task.toolId)?.name || task.toolId });
    }
    if ([...waiting].some(id => !ids.has(id)) || [...unavailable].some(id => !waiting.has(id))) {
      setWaiting(new Set([...waiting, ...unavailable].filter(id => ids.has(id))));
    }
    const restored = [...previous.current].filter(id => ids.has(id) && !unavailable.has(id));
    if (restored.length) setAnnouncement(restored.length + ' 个插件任务可以继续编辑');
    else if ([...unavailable].some(id => !previous.current.has(id)) || !waiting.size) setAnnouncement('');
    previous.current = unavailable;
  }, [available, providers, tasks, tools, unavailable, waiting]);

  function cursor(id: string) {
    const item = cursors.current.get(id) ?? {};
    cursors.current.set(id, item);
    return item;
  }
  const paused = new Map<string, PausedTask>();
  const impact = new Map<string, number>();
  const details = new Map<string,{text:number;files:number;running:number;names:string[]}>();

  for (const task of tasks) {
    const ready = !unavailable.has(task.id);
    const identity = identities.current.get(task.id);
    const owner = task.provider && plugins.find(plugin =>
      plugin.id === task.provider || (plugin.publisher && plugin.logicalId && plugin.publisher + '/' + plugin.logicalId === task.provider));
    const pluginId = ready ? providers[task.toolId] : identity?.pluginId || (owner ? owner.id : undefined);
    const draft = files.get(task.id);
    const fileNames = [draft?.file?.name, draft?.right?.name].filter((name): name is string => !!name);
    if (pluginId && pluginId !== 'core') {
      impact.set(pluginId, (impact.get(pluginId) ?? 0) + 1);
      const summary = details.get(pluginId) ?? {text:0,files:0,running:0,names:[] as string[]};
      if(task.fileOnly || fileNames.length)summary.files++;
      if(task.input)summary.text++;
      if(task.status==='running')summary.running++;
      summary.names.push(fileNames.join(' / ') || task.fileName || task.originFile || identity?.name || tools.get(task.toolId)?.name || '未命名任务');
      details.set(pluginId,summary);
    }
    if (ready && !waiting.has(task.id)) continue;
    const plugin = plugins.find(item => item.id === pluginId);
    paused.set(task.id, { task, ready, pluginId, files: fileNames, language: cursors.current.get(task.id)?.language, name: identity?.name || plugin?.name || task.toolId,
      label: ready ? '继续编辑' : plugin?.status === 'disabled' ? '已停用' : '暂不可用' });
  }
  function resume(id: string) {
    if (!paused.get(id)?.ready) return;
    cursor(id).focus = true;
    setWaiting(before => {
      const next = new Set(before);
      next.delete(id);
      return next;
    });
  }
  return { paused, impact, details, resume, cursor, announcement };
}
