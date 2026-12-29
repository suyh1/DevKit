import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { InstallRecords, installationReport } from './OfficialPluginManager';
import type { OfficialPlugin } from './official-plugins';

function records(count: number, failed: number) {
  const plugins: OfficialPlugin[] = Array.from({ length: count }, (_, i) => ({
    id: 'demo-' + i, name: '示例 ' + i, description: '演示', filename: i + '.devkit-plugin',
    size: 1, version: '1.0.0', sha256: String(i).padStart(64, '0'), status: 'available',
  }));
  const batch = { source: 'lan' as const, location: 'host', total: count,
    results: plugins.map((plugin, i) => ({ plugin, error: i < failed ? '连接中断' : undefined })) };
  const report = installationReport(batch, plugins, true);
  const render = (page: number) => renderToStaticMarkup(<InstallRecords batch={batch} report={report}
    page={page} onPage={() => {}} locked={false} retry={() => {}} />);
  return { render, report, plugins, batch };
}

it('keeps 10,000 failures retryable across pages while rendering only current records', () => {
  const { render, report } = records(10000, 10000);
  const first = render(0), last = render(499);
  expect(first).toContain('重试全部可重试项（10000）');
  expect(first).toContain('跳转到安装记录页');
  expect(first.match(/重试此项/g)).toHaveLength(20);
  expect(first).not.toContain('示例 9999');
  expect(last).toContain('示例 9999');
  expect(last.match(/查看失败原因/g)).toHaveLength(20);
  expect(report.retryable.size).toBe(10000);
});

it('paginates the failure and success boundary together and clamps a stale page', () => {
  const { render } = records(10000, 21);
  const second = render(1);
  expect(second.match(/重试此项/g)).toHaveLength(1);
  expect(second.match(/安装成功/g)).toHaveLength(19);
  expect(render(500)).toContain('示例 9999');
});

it('keeps small batches on one page and retries only eligible unchanged packages from the same source', () => {
  const { render, plugins, batch } = records(4, 3);
  expect(render(0)).toContain('重试失败的 3 项');
  expect(render(0)).not.toContain('安装记录分页');
  const current = [{ ...plugins[0], sha256: 'changed' }, { ...plugins[1], status: 'enabled' as const }, plugins[2], plugins[3]];
  expect([...installationReport(batch, current, true).retryable.keys()]).toEqual([plugins[2].id]);
  expect(installationReport(batch, plugins, false).retryable.size).toBe(0);
  expect(installationReport({ ...batch, current: plugins[3] }, plugins, true).retryable.size).toBe(0);
});
