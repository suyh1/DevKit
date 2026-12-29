import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import ResultPager from './ResultPager';
import { PluginDownloads, PluginDownloadSummary } from './OfflinePluginLibrary';
import { PackageInfo } from './PluginDirectory';
import type { OfficialPlugin, PluginDownloadResult } from './official-plugins';

const saved: PluginDownloadResult = {
  folder: '/media/团队离线库/DevKit-Plugins', total: 3, downloaded: 1, skipped: 2,
  removed: 4, errors: [], cleanupErrors: [],
};
const report = (changes: Partial<PluginDownloadResult>) =>
  renderToStaticMarkup(<PluginDownloadSummary result={{ ...saved, ...changes }} />);

it('explains the destination and cleanup scope before choosing a folder', () => {
  const html = renderToStaticMarkup(<PluginDownloads summary={{count:77,bytes:10485760}} offline={false} locked={false} sharing={false} onUse={async () => {}} />);
  expect(html).toContain('77 个包（约 10.0 MiB）');
  expect(html).toMatch(/id="plugin-download-scope".*DevKit-Plugins.*父文件夹.*校验通过.*删除.*旧包.*失败时保留.*不影响本机安装/);
  expect(html).toMatch(/aria-describedby="plugin-download-scope".*下载全部插件/);
});

it('keeps old file counts separate from the number of packages in the current catalog', () => {
  const success = report({});
  expect(success).toMatch(/role="status".*共 3 个插件包.*已下载 1 个.*复用 2 个.*删除旧包 4 个/);
  expect(success).toContain(saved.folder);
  expect(success).not.toContain('<details');
  const partial = report({ cleanupErrors: [{ name: '旧版本', message: '文件占用' }] });
  expect(partial).not.toContain('下载失败');
  expect(partial).toMatch(/清理失败 1 项.*旧版本.*文件占用/);
});

it('keeps download and cleanup errors in separate keyboard-accessible lists', () => {
  const html = report({
    downloaded: 0, errors: [{ name: '新版', message: '网络中断' }],
    cleanupErrors: [{ name: '旧包', message: '文件占用' }],
  });
  expect(html).toMatch(/下载失败 1 个.*清理失败 1 项/);
  expect(html.match(/<ul tabindex="0"/gi)).toHaveLength(2);
  expect(html).toMatch(/新版.*网络中断.*<\/details>.*<details>.*旧包.*文件占用/);
});

it('fits complete grid rows in a compact or regular catalog including a task strip', async () => {
  const { pluginGridCapacity } = await import('./PluginDirectory');
  expect(pluginGridCapacity(1440, 814)).toEqual({ columns: 4, size: 20 });
  expect(pluginGridCapacity(1140, 638)).toEqual({ columns: 4, size: 16 });
  expect(pluginGridCapacity(836, 412)).toEqual({ columns: 3, size: 9 });
  expect(pluginGridCapacity(836, 392)).toEqual({ columns: 3, size: 6 });
  expect(pluginGridCapacity(600, 290)).toEqual({ columns: 2, size: 4 });
  expect(pluginGridCapacity(300, 120)).toEqual({ columns: 1, size: 1 });
});

it('keeps long package paths intact for focus, selection and copy, including non-BMP characters', () => {
  const plugin = { id: 'demo', filename: 'demo.devkit-plugin' } as OfficialPlugin;
  const parent = '/media/开发插件安装包/团队备份/2026/';
  const location = parent + '📦ABCDEFGHIJK';
  const html = renderToStaticMarkup(<PackageInfo plugin={plugin} location={location} view="offline" />);
  expect(html).toContain('title="' + location + '"');
  expect(html).toContain('aria-label="复制 ' + location + '"');
  expect(html).toContain('<span class="plugin-package-path"><span>' + parent + '</span>📦ABCDEFGHIJK</span>');
  expect(html).toContain('devkit plugin install demo --offline');
  const online = renderToStaticMarkup(<PackageInfo plugin={plugin} location={location} view="catalog" />);
  expect(online).not.toContain(parent);
  expect(online).not.toContain('--offline');
});

it('lets an installed plugin without an online match be checked again in place', () => {
  const plugin = { id: 'offline-only', installedVersion: '2.0.0', online: false } as OfficialPlugin;
  const html = renderToStaticMarkup(<PackageInfo plugin={plugin} location="" view="local" checkUpdates={async () => []} />);
  expect(html).toContain('offline-only');
  expect(html).toContain('暂无在线版本可核对');
  expect(html).toContain('重新核对');
  expect(html).not.toContain('失败');
  expect(html).not.toContain('devkit plugin install');
});

it('keeps the catalog page control bounded for very large plugin libraries', () => {
  const page = (pages: number) => renderToStaticMarkup(<ResultPager page={0} pages={pages} jumpLabel="跳转到插件页" onPage={() => {}} />);
  expect(page(72)).toContain('第 72 页');
  expect(page(10000)).toContain('inputMode="numeric"');
  expect(page(10000)).not.toContain('<option');
});
