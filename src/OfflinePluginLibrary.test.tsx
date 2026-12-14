import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PluginDownloads, PluginDownloadSummary } from './OfflinePluginLibrary';
import type { PluginDownloadResult } from './official-plugins';

const saved: PluginDownloadResult = {
  folder: '/media/团队离线库/DevKit-Plugins', total: 3, downloaded: 1, skipped: 2,
  removed: 4, errors: [], cleanupErrors: [],
};
const report = (changes: Partial<PluginDownloadResult>) =>
  renderToStaticMarkup(<PluginDownloadSummary result={{ ...saved, ...changes }} />);

it('explains the destination and cleanup scope before choosing a folder', () => {
  const html = renderToStaticMarkup(<PluginDownloads offline={false} locked={false} sharing={false} onUse={async () => {}} />);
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
