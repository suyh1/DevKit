import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { createTask } from './workbench';
import { RunningTasks, StatusMenu } from './TaskStatusMenus';

const counter = {
  name: '示例状态',
  key: 'sample/status',
  layout: { variant: 'opened', component: 'counter', children: ['label', 'value'] },
};
const jump = () => {};

it('keeps the empty states separate when there is only a workspace to return to', () => {
  const html = renderToStaticMarkup(
    <StatusMenu
      status={[counter]}
      tabs={[{ id: 'first', name: '本地' }]}
      toolCount={0}
      running={[]}
      selected={null}
      jump={jump}
    />,
  );
  expect(html).toContain('已打开标签 1');
  expect(html).toContain('尚未打开工具');
  expect(html).toContain('没有运行中的任务');
  expect(html.match(/aria-disabled="true"/g)).toHaveLength(2);
});

it('distinguishes matching names and keeps the task number after a sibling finishes', () => {
  const task = { ...createTask('json'), fileName: 'sample.json', input: 'private-input' };
  const other = { ...task, id: 'other', originFile: 'origin.json' };
  const tabs = [task, other].map((item) => ({ id: item.id, name: item.fileName }));
  const view = (running: (typeof task)[]) =>
    renderToStaticMarkup(
      <RunningTasks running={running} tabs={tabs} selected={null} jump={jump} toolName={() => '转换'} />,
    );
  expect(view([task, other])).toContain('转换 · 任务 1');
  expect(view([other])).toContain('转换 · origin.json · 任务 2');
  expect(view([other])).not.toContain('private-input');
  expect(view([])).toBe('');
});
