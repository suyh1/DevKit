import { Modal } from './project-components';
import { resultSourceName } from './task-input';
import type { Task } from './workbench';

export default function ResumeChoice({
  name,
  tasks,
  activity,
  close,
  resume,
  fresh,
}: {
  name: string;
  tasks: Task[];
  activity: ReadonlyMap<string, number>;
  close: () => void;
  resume: (id: string) => void;
  fresh: () => void;
}) {
  return (
    <Modal title="继续哪个任务？" description={name} close={close}>
      <div className="resume-choice">
        {tasks.map((task, i) => {
          const last = activity.get(task.id);
          const source = resultSourceName(task);
          return (
            <button type="button" className="resume-entry" key={task.id} onClick={() => resume(task.id)}>
              <strong>{source || name} · {i + 1}</strong>
              <span>{task.status === 'running' ? '查看进度' : '继续编辑'}</span>
              <small>
                {task.status === 'running' ? '进行中' : task.saved ? '已保存' : '当前会话'} ·{' '}
                {task.fileOnly ? '文件任务' : task.input.length.toLocaleString() + ' 字符'}
                {last && ' · 最近操作 ' + new Date(last).toLocaleString()}
              </small>
            </button>
          );
        })}
      </div>
      <footer className="pc-form-footer">
        <button className="secondary-button" type="button" onClick={close}>
          取消
        </button>
        <button className="run-button" type="button" onClick={fresh}>
          新建空白任务
        </button>
      </footer>
    </Modal>
  );
}
