import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import ConfigPluginReview from './ConfigPluginReview';

vi.mock('./official-plugins', () => ({
  useOfficialPlugins: () => ({
    ready: true, error: '',
    plugins: [
      { id: 'sample-clock', name: '自动提醒', status: 'available', service: { consent: { enable: '恢复计划后将自动提醒' } } },
      { id: 'sample-route', name: '样例传输', status: 'disabled',
        service: { consent: { enable:'候选版本的服务提示' } }, installedConsent: { enable:'本机版本的服务提示' },
        installedGuide: [{restoreNotice:'请确认传输地址'}], installedVersion: '1.0.0' },
      { id: 'sample-files', name: '文档', status: 'enabled', installedVersion: '1.0.1' },
      { id: 'sample-table', name: '表格', status: 'incompatible', installedVersion: '1.0.0' },
      { id: 'sample-chart', name: '图表', status: 'enabled', installedVersion: '1.0.0' },
    ],
  }),
}));

const backup = (id: string) => ({ id, version: '1.0.0', enabled: true });

it('distinguishes a preserved local library from skipped source files and keeps large conflicts collapsed', () => {
  const folder = '/configs/工作数据/离线库';
  const render = (offlineConflicts: string[]) => renderToStaticMarkup(
    <ConfigPluginReview snapshot={{ offlineLibraries:[folder], offlineConflicts }} />);
  const single = render(['source/demo.devkit-plugin']);
  expect(single).toContain('原位保留的本机离线库');
  expect(single).toContain(folder);
  expect(single).toContain('source/demo.devkit-plugin');
  const many = render(Array.from({length:10000},(_,i)=> 'archive/' + i + '.devkit-plugin'));
  expect(many).toContain('跳过的离线插件或冲突路径（10000）');
  expect(many).not.toContain('archive/0.');
});

it('summarizes restore differences without placing a long list before the confirmation buttons', () => {
  const pluginInventory = ['sample-clock', 'sample-route', 'sample-files', 'sample-table', 'sample-chart', 'unknown'].map(backup);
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
  expect(review(['sample-chart'])).not.toContain('查看差异');
  expect(review(['unknown'])).not.toContain('新安装的插件');
  expect(review(['sample-clock'])).toMatch(/立即启用.*自动提醒.*恢复计划后将自动提醒/);
  expect(review(['sample-clock'])).not.toContain('请确认传输地址');
  expect(review(['sample-route'])).toContain('请确认传输地址');
  expect(review(['sample-route'])).toContain('本机版本的服务提示');
  expect(review(['sample-route'])).not.toContain('候选版本的服务提示');
  expect(open).not.toHaveBeenCalled();
});
