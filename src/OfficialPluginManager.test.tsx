import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ChangeReview, confirmServices, servicePrompts, ImportReview, InstallRecords, listingNotice, PluginVersions, installationReport, linkedChanges, switchResult } from './OfficialPluginManager';
import { officialPluginStore, snapshotKey, type OfficialPlugin } from './official-plugins';
import { createInstallQueue } from './plugin-install-queue';
import { skippedUpdate } from './plugin-directory';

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

it('distinguishes an unknown installation from its online repair and warns before removing its record', () => {
  const p = { ...records(1, 0).plugins[0], status: 'incompatible' as const, online: true,
    recordedVersion: '1.0.0', recordOnly: true, preference: 'disabled' as const };
  const local = renderToStaticMarkup(<PluginVersions plugin={p} view="local" />);
  expect(local).toContain('本机版本未知，需修复');
  expect(local).toContain('在线可用 v1.0.0');
  expect(local).toContain('原选择为已停用');
  expect(local).toContain('仅移除记录');
  expect(local).not.toContain('本机版本 v');
  const missing = renderToStaticMarkup(<PluginVersions plugin={{ ...p, online: false, rollbackProblem: '上一版文件缺失' }} view="local" />);
  expect(missing).not.toContain('在线可用');
  expect(missing).toContain('无法回退 · 上一版文件缺失');
});

it('confirms the exact partner versions, target permissions and rollback scope once, then checks the result', () => {
  const [item, peer] = records(2, 0).plugins;
  const old = { installedVersion: '0.9.0', status: 'enabled' as const, recordedSha256: 'old', preference: 'enabled' as const };
  const adjust = { id: 'adjust', label: '调整色彩', risk: 'write' as const };
  const partner = { ...peer, ...old, sha256: peer.sha256!, skipVersion: peer.version, permissions: [adjust] };
  const root = { ...item, ...old, sha256: item.sha256!, linkedUpdates: [partner] };
  const changes = linkedChanges([root, { ...partner, linkedUpdates: [root] }]);
  const preview = renderToStaticMarkup(<ChangeReview changes={changes} />);
  expect(preview).toContain('联动更新 · 2 个插件');
  expect(preview).toContain('示例 1 · v0.9.0 → v1.0.0（曾跳过）');
  expect(preview).toContain('调整色彩（写入）');
  expect(switchResult(changes, [root, partner]).verified).toBe(false);
  const updated = [root, partner].map(p => ({ ...p, installedVersion: p.version }));
  expect(switchResult(changes, updated).message).toContain('已联动更新');
  const back = linkedChanges([{ ...updated[0], rollbackVersion: '0.9.0', rollbackPermissions: partner.permissions,
    linkedRollbacks: [{ ...updated[1], version: '0.9.0' }] }], true);
  const rollback = renderToStaticMarkup(<ChangeReview changes={back} rollback />);
  expect(rollback).toContain('联动回退 · 2 个插件');
  expect(rollback).toContain('示例 0 · v1.0.0 → v0.9.0');
  expect(rollback).toContain('调整色彩（写入）');
  expect(switchResult(back, [root, partner], true).message).toContain('已联动回退');
});

it('pages large linked operation reviews and excludes a skipped version from bulk retry', () => {
  const { plugins, batch } = records(10000, 1);
  const review = renderToStaticMarkup(<ChangeReview changes={plugins} />);
  expect(review).toContain('跳转到版本变更页');
  expect(review).not.toContain('示例 9999');
  const p = { ...plugins[0], status: 'enabled' as const, updateAvailable: true, skipVersion: plugins[0].version };
  expect(installationReport(batch, [p], true).retryable.size).toBe(0);
  expect(linkedChanges([p])).toHaveLength(1);
});

it('walks one shared 10,000-member group once per operation, including when the primary is in the group', async () => {
  const { plugins } = records(10000, 0);
  let iterations = 0;
  const members = plugins.map(({ id, name, version, sha256 }, index) => ({
    id, name, version, sha256: sha256!, installedVersion: '0.9.0', recordedSha256: 'old', preference: 'enabled' as const,
    skipVersion: index === plugins.length - 1 ? version : undefined,
  }));
  const shared = new Proxy(members, { get(target, key, receiver) {
    if (key === Symbol.iterator || key === 'some') iterations++;
    return Reflect.get(target, key, receiver);
  } });
  const rows = plugins.map(p => ({ ...p, status: 'enabled' as const, updateAvailable: true, linkedUpdates: shared }));
  const changes = linkedChanges(rows);
  expect(changes.length).toBe(rows.length);
  expect(linkedChanges([rows[99]])).toHaveLength(rows.length);
  expect(rows.every(skippedUpdate)).toBe(true);
  const snapshot = { ...officialPluginStore.getSnapshot(), plugins: rows };
  const before = snapshotKey(snapshot);
  expect(before.length).toBeLessThan(10000000);
  expect(before.match(/"recordedSha256"/g)).toHaveLength(rows.length);
  members.at(-1)!.version = '2.0.0';
  expect(snapshotKey(snapshot) === before).toBe(false);
  members.at(-1)!.version = '1.0.0';
  let switches = 0;
  const result = await createInstallQueue().start('offline', 'fixture', rows, async () => { switches++; });
  expect(switches).toBe(1);
  expect(result).toHaveLength(rows.length);
  expect(iterations).toBeLessThanOrEqual(4);
});

it('reports withdrawal only from a confirmed listing, with the actual installation state', () => {
  const p = { ...records(1, 0).plugins[0], online: false, listing: 'withdrawn' as const, installedVersion: '1.0.0' };
  for (const [status, message] of [
    ['enabled', '已下架，本机仍可使用'], ['disabled', '已下架，本机已停用，仍可启用'], ['incompatible', '已下架，本机安装需要修复'],
  ] as const) {
    const html = renderToStaticMarkup(<PluginVersions plugin={{ ...p, status }} view="local" />);
    expect(html).toContain(message);
    expect(html).not.toContain('在线可用');
  }
  for (const view of ['local', 'offline', 'lan'] as const) {
    expect(listingNotice({ ...p, listing: 'unknown' }, view)).toContain('无法确认当前上架状态');
    expect(listingNotice({ ...p, listing: undefined }, view)).not.toContain('已下架');
    expect(listingNotice({ ...p, listing: 'listed' }, view)).toBe('');
  }
  expect(listingNotice(p, 'lan')).toContain('无法从局域网安装');
  expect(listingNotice(p, 'offline')).toContain('仅可单独确认导入');
});

it('explains signed historical media and never treats an unknown listing as withdrawn', () => {
  const p = records(1, 0).plugins[0];
  const preview = (listing: OfficialPlugin['listing']) => renderToStaticMarkup(
    <ImportReview plugin={{ ...p, listing }} location="/demo/archive" />);
  expect(preview('withdrawn')).toContain('此插件已下架');
  expect(preview('withdrawn')).toContain('/demo/archive');
  expect(preview('withdrawn')).toContain(p.filename);
  expect(preview('unknown')).toContain('无法确认当前上架状态');
  expect(preview('unknown')).not.toContain('已下架');
  expect(preview('listed')).not.toContain('无法确认当前上架状态');
});

it('excludes withdrawn selections and their linked updates from retries while allowing a later listing', () => {
  const { plugins, batch } = records(4, 4);
  const peer = { ...plugins[1], listing: 'withdrawn' as const, sha256: plugins[1].sha256!,
    installedVersion: '0.9.0', recordedSha256: 'old', preference: 'enabled' as const };
  const rows = [{ ...plugins[0], linkedUpdates: [peer], status: 'enabled' as const, updateAvailable: true }, peer,
    { ...plugins[2], listing: 'unknown' as const }, { ...plugins[3], listing: 'listed' as const }];
  expect([...installationReport(batch, rows, true).retryable.keys()]).toEqual(['demo-2', 'demo-3']);
  expect(listingNotice(rows[0], 'local')).toContain('关联插件已下架');
});

it('confirms the installed version when enabling even if a newer online or offline candidate dropped its notice', async () => {
  const p = { ...records(1, 0).plugins[0], status: 'disabled' as const, preference: 'disabled' as const, installedVersion: '0.8.0',
    installedConsent: { enable: '恢复本机示例提醒', disable: '暂停本机示例提醒' } };
  const next = { ...p, service: { consent: { enable: '开始候选包提醒', disable: '暂停候选包提醒' } } };
  for (const item of [p, next]) {
    const approved = await confirmServices(async options => {
      const html = renderToStaticMarkup(<>{options.detail}</>);
      expect(html).toContain('v0.8.0');
      expect(html).toContain('恢复本机示例提醒');
      expect(html).not.toContain('候选包');
      expect(options.alternative).toBeUndefined();
      return true;
    }, [item], false);
    expect(approved?.has(p.id)).toBe(true);
    expect(servicePrompts([item], true)).toHaveLength(0);
  }
  expect(servicePrompts([{ ...next, installedConsent: undefined }], false)).toHaveLength(0);
});

it('distinguishes cancelling, installing paused, and explicit consent when updates introduce background services', async () => {
  const consent = { enable: '订阅示例消息', disable: '取消订阅示例消息' };
  const [a, b, existing] = records(3, 0).plugins.map(item => ({ ...item, status: 'enabled' as const,
    installedVersion: '0.7.0', preference: 'enabled' as const, service: { consent } }));
  const rows = [a, b, { ...existing, installedConsent: consent }];
  expect(await confirmServices(async () => false, rows, true)).toBeUndefined();
  const paused = await confirmServices(async options => {
    const html = renderToStaticMarkup(<>{options.detail}</>);
    expect(html).toContain(a.name + ' v1.0.0');
    expect(html).toContain(b.name + ' v1.0.0');
    expect(html).not.toContain(existing.name);
    expect(options.alternative?.label).toBe('安装后停用');
    options.alternative?.choose();
    return true;
  }, rows, true);
  expect(paused?.size).toBe(0);
  const approved = await confirmServices(async () => true, rows, true);
  expect([...approved!]).toEqual([a.id, b.id]);
});
