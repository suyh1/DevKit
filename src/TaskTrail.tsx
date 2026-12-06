import { ChevronRight, FileText, GitBranch } from 'lucide-react';
import { OverflowName } from './FileMeta';
import { tools } from './tools';
import { taskAncestors, type Task } from './workbench';

const names = new Map(tools.map(tool => [tool.id, tool.name]));

export default function TaskTrail({ task, tasks, onFocus, onBranch }: {
  task: Task;
  tasks: Task[];
  onFocus: (id: string) => void;
  onBranch: (parent: Task) => void;
}) {
  const children = tasks.filter(item => item.source?.id === task.id);
  if (!task.source && !children.length) return null;
  const path = taskAncestors(task, tasks);
  const file = path[0].fileName || task.originFile;
  const parent = path.at(-2);
  const changed = path.some((step, index) => index > 0 && step.source?.revision !== (path[index - 1].revision ?? 0));
  const focusStep = (id: string) => {
    onFocus(id);
    requestAnimationFrame(() => document.getElementById('tab-' + id)?.focus({ preventScroll: true }));
  };
  function title(step: Task) {
    const peers = tasks.filter(item => item.toolId === step.toolId);
    return names.get(step.toolId) + (peers.length > 1 ? ' · ' + (peers.indexOf(step) + 1) : '');
  }
  return <nav className="task-trail" aria-label="任务处理路径">
    <div className="trail-path"><GitBranch size={16} aria-hidden="true" />
      {file && <span className="trail-file" title={file}><FileText size={14} /><OverflowName name={file} /></span>}
      {path[0].source && <span>来源已关闭</span>}
      {path.map((step, index) => <span key={step.id} className="trail-step">
        {(index > 0 || file || path[0].source) && <ChevronRight size={13} />}
        {step === task ? <strong aria-current="step">{title(step)}</strong> : <button onClick={() => focusStep(step.id)}>{title(step)}</button>}
      </span>)}
    </div>
    {children.length > 0 && <div className="trail-branches"><span>后续步骤</span>{children.map(item =>
      <button key={item.id} onClick={() => focusStep(item.id)}>{title(item)}</button>)}</div>}
    {changed && <div className="trail-changed" role="status">上游任务已修改，当前输入保留转交时的内容。
      {parent?.status === 'success' && task.source?.revision !== (parent.revision ?? 0) && parent.output.length <= 2_000_000 &&
        <button onClick={() => onBranch(parent)}>用最新结果新建分支</button>}
    </div>}
  </nav>;
}
