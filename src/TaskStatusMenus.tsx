import { useLayoutEffect, useRef } from 'react';
import type { Layout } from './AppearanceExtensions';
import type { WorkspaceTab } from './WorkspaceTabs';
import type { Task } from './workbench';
import ActionPopover from './ActionPopover';

type Tab = Pick<WorkspaceTab, 'id' | 'name'>;
type Target = { selected: string | null | undefined; jump: (id: string) => void };

export function StatusMenu({
  status,
  tabs,
  toolCount,
  running,
  selected,
  jump,
}: Target & {
  status: Pick<Layout, 'name' | 'key' | 'layout'>[];
  tabs: Tab[];
  toolCount: number;
  running: { id: string }[];
}) {
  if (!status.length) return null;
  const opened = status.filter((ext) => ext.layout.variant === 'opened');
  const active = status.filter((ext) => ext.layout.variant === 'running');
  function row(name: string, items: { id: string }[], empty: string, key: string, label = '') {
    const target = items.find((tab) => tab.id === selected) ?? items[0];
    return (
      <button
        key={key}
        type="button"
        data-layout-status={key}
        aria-disabled={!target}
        data-keep-open={target ? undefined : true}
        onClick={() => target && jump(target.id)}
      >
        <span>{name}</span>
        <small>{target ? label + items.length : empty}</small>
      </button>
    );
  }
  return (
    <ActionPopover className="extension-status" label="更多状态" above trigger="状态">
      {opened.map((ext) => row(ext.name, tabs, '尚未打开标签', ext.key, '已打开标签 '))}
      {!!opened.length && (
        <>
          {row('工具任务', tabs.slice(0, toolCount), '尚未打开工具', 'tools')}
          {row('共享栏目', tabs.slice(toolCount), '尚未打开栏目', 'workspaces')}
        </>
      )}
      {active.length
        ? active.map((ext) => row(ext.name, running, '没有运行中的任务', ext.key))
        : row('运行任务', running, '没有运行中的任务', 'running')}
    </ActionPopover>
  );
}

export function RunningTasks({
  running,
  tabs,
  toolName,
  selected,
  jump,
}: Target & {
  running: Task[];
  tabs: Tab[];
  toolName: (id: Task['toolId']) => string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const focused = useRef<number | null>(null);
  // A worker can finish while its menu item or the trigger has focus.
  // Keep the surviving item, or move to the nearest row when it disappears.
  useLayoutEffect(() => {
    const index = focused.current;
    if (index === null || document.activeElement !== document.body) return;
    focused.current = null;
    if (!running.length) {
      const current = selected ? document.getElementById('tab-' + selected) : null;
      (current ?? document.querySelector<HTMLButtonElement>('.home-tab'))?.focus({ preventScroll: true });
      return;
    }
    const menu = root.current?.querySelector<HTMLElement>('[popover]');
    if (menu?.matches(':popover-open')) {
      const items = menu.querySelectorAll('button');
      items[Math.min(index, items.length - 1)]?.focus();
    }
  }, [running, selected]);
  if (!running.length) return null;
  const names = new Map(tabs.map((tab) => [tab.id, tab.name]));
  const copies = new Map<string, number>();
  const sequence = new Map<string, number>();
  for (const tab of tabs) {
    const count = (copies.get(tab.name) ?? 0) + 1;
    copies.set(tab.name, count);
    sequence.set(tab.id, count);
  }
  return (
    <div
      ref={root}
      className="running-status"
      onFocusCapture={(event) => {
        focused.current = Number(event.target.dataset.runningIndex ?? 0);
      }}
      onBlurCapture={(event) => {
        if (event.relatedTarget) focused.current = null;
      }}
    >
      <ActionPopover
        className="running-tasks"
        label="运行中的任务"
        above
        trigger={`运行中 · ${running.length}`}
      >
        {running.map((task, index) => {
          const name = names.get(task.id);
          const tool = toolName(task.toolId);
          const source = task.originFile || (task.source && toolName(task.source.toolId));
          const context = [
            task.fileName && tool,
            source && source !== name && source !== tool && source,
          ].filter(Boolean);
          if (name && (copies.get(name) ?? 0) > 1) context.push('任务 ' + sequence.get(task.id));
          return (
            <button type="button" key={task.id} data-running-index={index} onClick={() => jump(task.id)}>
              <span>
                {name}
                {!!context.length && <small>{context.join(' · ')}</small>}
              </span>
              <small>进行中 · 可切换</small>
            </button>
          );
        })}
      </ActionPopover>
    </div>
  );
}
