import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import ConfigPluginReview from './ConfigPluginReview';

vi.mock('./official-plugins', () => ({
  useOfficialPlugins: () => ({
    ready: true, error: '',
    plugins: [
      { id: 'cron-jobs', name: '定时任务', status: 'available' },
      { id: 'relay', name: '转发', status: 'disabled', installedVersion: '1.0.0' },
      { id: 'documents', name: '文档', status: 'enabled', installedVersion: '1.0.1' },
      { id: 'excel', name: 'Excel', status: 'incompatible', installedVersion: '1.0.0' },
      { id: 'mermaid', name: 'Mermaid', status: 'enabled', installedVersion: '1.0.0' },
    ],
  }),
}));

const backup = (id: string) => ({ id, version: '1.0.0', enabled: true });

it('summarizes restore differences without placing a long list before the confirmation buttons', () => {
  const pluginInventory = ['cron-jobs', 'relay', 'documents', 'excel', 'mermaid', 'unknown'].map(backup);
  const markup = renderToStaticMarkup(<p><ConfigPluginReview snapshot={{ pluginInventory }} /></p>);
  for (const issue of ['未安装', '未收录', '版本不同', '启停不同', '不兼容', '一致']) {
    expect(markup).toContain(issue + ' 1');
  }
  expect(markup).toContain('查看差异（5）');
  expect(markup).toContain('aria-expanded="false"');
  expect(markup).not.toContain('data-plugin-source');
  const many = Array.from({ length: 1024 }, (_, i) => backup('old-' + i));
  const large = renderToStaticMarkup(<ConfigPluginReview snapshot={{ pluginInventory: many }} />);
  expect(large).toContain('查看差异（1024）');
  expect(large).not.toContain('data-restore-plugin');
});

it('explains old and incomplete backups and flags activation effects only when a known plugin needs review', () => {
  const open = vi.fn();
  const review = (ids: string[]) => renderToStaticMarkup(
    <ConfigPluginReview snapshot={{ pluginInventory: ids.map(backup) }} onOpen={open} />,
  );
  expect(renderToStaticMarkup(<ConfigPluginReview snapshot={{}} />)).toContain('此备份没有插件清单');
  expect(renderToStaticMarkup(<ConfigPluginReview snapshot={{ pluginWarning: '校验失败' }} />)).toContain('校验失败');
  expect(review(['mermaid'])).not.toContain('查看差异');
  expect(review(['unknown'])).not.toContain('新安装的插件');
  expect(review(['cron-jobs'])).toMatch(/立即启用.*定时任务.*代理/);
  expect(open).not.toHaveBeenCalled();
});
