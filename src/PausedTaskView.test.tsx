import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PausedTaskRows, PausedTaskView } from './PausedTaskView';
import { createTask } from './workbench';
import type { PausedTask } from './paused-tasks';

beforeEach(() => { vi.stubGlobal('window', { devkitPlugins: {} }); });
afterEach(() => { vi.unstubAllGlobals(); });

function draft(ready: boolean, fileOnly = false): PausedTask {
  return {
    ready, name: '文档工具', pluginId: 'example-tool', label: ready ? '继续编辑' : '已停用',
    task: { ...createTask('json'), fileOnly },
  };
}

it('keeps empty drafts read-only and only offers editing after the provider returns', () => {
  for (const fileOnly of [false, true]) {
    const render = (ready: boolean) => renderToStaticMarkup(
      <PausedTaskView entry={draft(ready, fileOnly)} resume={vi.fn()} notify={vi.fn()} />,
    );
    const disabled = render(false);
    expect(disabled).toContain(fileOnly ? '工作区不会保存文件内容' : '没有输入文字');
    expect(disabled).toContain('管理插件');
    expect(disabled).not.toMatch(/继续编辑<\/button>|复制原文|导出草稿/);
    const ready = render(true);
    expect(ready).toContain('继续编辑</button>');
    expect(ready).not.toMatch(/管理插件|启用原插件后|复制原文|导出草稿/);
  }
});

it('uses file and session metadata for paused rows without rendering draft text or options', () => {
  const entry = draft(false);
  Object.assign(entry.task, { fileName: 'settings.json', input: 'private-text', options: { key: 'private-key' } });
  const html = renderToStaticMarkup(<PausedTaskRows entries={[entry]} onResume={vi.fn()} />);
  expect(html).toContain('settings.json');
  expect(html).toContain('已停用 · 未保存 · 本次会话');
  expect(html).toContain('aria-label="管理插件 · 文档工具"');
  expect(html).not.toMatch(/private-text|private-key/);
});

it('names both file inputs without offering an empty export even for a custom panel', () => {
  const entry = { ...draft(false), files: ['left.fixture', 'right.fixture'] };
  const html = renderToStaticMarkup(<PausedTaskView entry={entry} resume={vi.fn()} notify={vi.fn()} />);
  expect(html).toContain('left.fixture / right.fixture');
  expect(html).toContain('保留原文件');
  expect(html).not.toContain('导出草稿');
});
