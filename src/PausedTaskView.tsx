import { useLayoutEffect, useRef } from 'react';
import { Copy, Download, FileCode2, Package, Play } from 'lucide-react';
import { hasUnsavedTask } from './workbench';
import { openPluginManager } from './official-plugins';
import { saveText } from './files';
import { copyText } from './motion-primitives';
import CodeEditor from './CodeEditor';
import { OverflowName } from './FileMeta';
import type { PausedTask } from './paused-tasks';
import type { Notify } from './ToastStack';
import './paused-tasks.css';

export function PausedTaskView({ active, entry, resume, notify }: {
  active?: boolean; entry: PausedTask; resume: () => void; notify: Notify;
}) {
  const { task, ready, name, pluginId, label } = entry;
  const resumeButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!active || !ready) return;
    const button = resumeButton.current;
    if (!button || document.querySelector('dialog[open]')) return;
    const focused = document.activeElement;
    if (focused && focused !== document.body && !focused.closest('[inert],[hidden],.official-plugin-page,.paused-task-status')) return;
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: 'nearest' });
  }, [active, ready]);
  const filename = entry.files?.join(' / ') || task.fileName || task.originFile || name;
  const text = task.input;
  const suggested = (task.fileName || task.originFile || name) + '-草稿.txt';
  async function copy() {
    try { await copyText(text); notify('已复制草稿原文', 'success'); }
    catch { notify('未能复制，请选中草稿文字后手动复制。', 'error'); }
  }
  async function save() {
    try { await saveText(text, suggested, notify); }
    catch (error) { notify('导出失败，' + (error as Error).message, 'error'); }
  }
  return <div className="paused-task-view">
    <section className="paused-task-status">
      <Package aria-hidden size={22}/>
      <div><h1>{name} · {ready ? '插件已恢复' : '插件' + label}</h1>
        <p>{ready ? '原任务与参数已保留，继续编辑可回到原任务。' : '当前任务只读。启用原插件后可以继续，启用失败仍可返回此页。'}</p>
      </div>
      {ready ? <button ref={resumeButton} type="button" className="run-button" onClick={resume}><Play size={15}/>继续编辑</button> :
        window.devkitPlugins && <button type="button" className="secondary-button" onClick={() =>
          openPluginManager(pluginId, label === '已停用' ? 'local' : 'catalog')}><Package size={15}/>管理插件</button>}
    </section>
    <article className="paused-draft" aria-label="只读草稿">
      <header>
        <FileCode2 aria-hidden size={18}/>
        <strong><OverflowName name={filename}/></strong>
        {hasUnsavedTask(task) && <small>未保存</small>}
        {!!text && <div>
          <button type="button" className="text-button" onClick={() => void copy()}><Copy size={15}/>复制原文</button>
          <button type="button" className="text-button" onClick={() => void save()}><Download size={15}/>导出草稿</button>
        </div>}
      </header>
      {!!text && <p className="paused-export-info">导出草稿将另存「{suggested}」，只含未脱敏的输入原文，不含参数、输出和源文件。退出前请另存需要保留的内容。</p>}
      {text ? <CodeEditor value={text} language={entry.language} readOnly label="草稿原文"/> :
        <p>{task.fileOnly || entry.files?.length ? '这是文件任务，工作区不会保存文件内容。请保留原文件，恢复时可能需要重新选择。' : '原任务没有输入文字。'}
          {ready ? '选择“继续编辑”返回原任务。' : '启用原插件后可检查任务状态。'}</p>}
      <footer><span>只读{entry.language && entry.language !== "text" && " · " + entry.language} · {text.length.toLocaleString()} 字符{task.encoding && ' · ' + task.encoding}</span>
        <span>草稿仅在本次会话保留</span></footer>
    </article>
  </div>;
}

export function PausedTaskRows({ entries, onResume }: { entries: PausedTask[]; onResume: (id: string) => void }) {
  return <section className="paused-task-rows" aria-label="继续工作">
    {entries.map(({ task, name, ready, label, pluginId }) => <div key={task.id}>
      <button type="button" onClick={() => onResume(task.id)}>
        <FileCode2 size={17} aria-hidden/>
        <span><strong>{name}{task.fileName && ' · ' + task.fileName}</strong>
          <small>{label}{hasUnsavedTask(task) && ' · 未保存'} · 本次会话</small>
        </span>
      </button>
      {!ready && window.devkitPlugins && <button type="button" className="text-button" aria-label={'管理插件 · ' + name}
        onClick={() => openPluginManager(pluginId, label === '已停用' ? 'local' : 'catalog')}>管理插件</button>}
    </div>)}
  </section>;
}
