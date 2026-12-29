import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptySharingServices } from '../shared/sharing.mjs';
import { setRemoteAccess } from './workspace-remote';
import { reviewManifest, reviewReport, verifyReviewTarget, type Review } from './nginx-review';

const main = '/private/primary/nginx.conf';
const common = 'C:\\private\\common.conf';
const other = '/private/secondary/common.conf';
const before = 'proxy_set_header Token secret;\nproxy_read_timeout 30;\n';
const after = before.replace('30;', '60;');
function fixture(): Review {
  return {
    title: '草稿变更预览',
    instance: { id: 'internal-id', name: '预发网关', main, files: [common, other], platform: 'any', executable: '', prefix: '' },
    files: [{ path: main, before, after, conflict: false }],
    data: {
      files: [main, common, other].map(path => ({ path, hash: 'internal-hash', content: path === main ? before : 'unmodified-value' })),
      warnings: ['private warning with secret'],
      impacts: [{ id: 'internal-id', name: '预发网关', files: [main, common, other],
        references: [common, other].map(to => ({ to, from: main, line: 1, context: 'private context' })) }],
    },
  };
}

beforeEach(() => vi.stubGlobal('window', { devkitNginx: {} }));
afterEach(() => {
  setRemoteAccess(null);
  vi.unstubAllGlobals();
});

it('默认摘要只允许实例、变更、引用和状态等已核对的信息，区分不同主机路径的同名文件', () => {
  const review = fixture();
  const report = reviewReport(review, 'summary', false);
  expect(report).toMatchObject({
    范围: '影响摘要', 变更文件: ['nginx.conf'], 未修改文件: ['common.conf', 'common.conf（2）'],
    引用关系: [{ 实例: '预发网关', 涉及变更: true, 引用: [
      { 来源: 'nginx.conf', 目标: 'common.conf', 行号: 1 }, { 来源: 'nginx.conf', 目标: 'common.conf（2）', 行号: 1 },
    ] }],
  });
  expect(JSON.stringify(report)).not.toMatch(/internal-|private|C:|secret|proxy_|unmodified-value/);
});

it('无变更仍能导出引用，不能导出空差异', () => {
  const review = fixture();
  review.files = [];
  expect(reviewReport(review, 'summary', false)).toMatchObject({
    变更文件数: 0, 审阅状态: '无变更', 引用关系: [{ 涉及变更: false }],
  });
  expect(() => reviewReport(review, 'diff', false)).toThrow('没有变更');
});

it('差异不含未改行和其他文件正文，完整配置须确认，缺少原文件时不能输出虚假差异或完整配置', () => {
  const review = fixture();
  const diff = JSON.stringify(reviewReport(review, 'diff', false));
  expect(diff).toContain('-proxy_read_timeout 30;');
  expect(diff).toContain('+proxy_read_timeout 60;');
  expect(diff).not.toMatch(/private|secret|unmodified-value/);
  expect(() => reviewReport(review, 'full', false)).toThrow('确认');
  const full = JSON.stringify(reviewReport(review, 'full', true));
  expect(full).toContain('unmodified-value');
  expect(full).toContain('secret');
  expect(full).toContain('proxy_read_timeout 60;');
  review.data.files.shift();
  expect(reviewManifest(review).complete).toBe(false);
  expect(() => reviewReport(review, 'full', true)).toThrow();
  expect(() => reviewReport(review, 'diff', false)).toThrow('不可读取');
});

it('禁止失权后读取或导出缓存正文，远程离线清单不能充当授权', async () => {
  const review = fixture();
  const services = emptySharingServices();
  const request = vi.fn().mockResolvedValue({ data: { instances: [review.instance], groups: [{ id: '', phase: 'failed' }] } });
  vi.stubGlobal('window', { devkitNginx: { request } });
  const signal = new AbortController().signal;
  setRemoteAccess({ role: 'editor', services });
  await expect(verifyReviewTarget(review.instance, signal)).rejects.toThrow('权限');
  expect(request).not.toHaveBeenCalled();
  expect(() => reviewReport(review, 'full', true)).toThrow('权限');
  services.nginx.enabled = true;
  await expect(verifyReviewTarget(review.instance, signal)).rejects.toThrow('无法确认');
  expect(request).toHaveBeenCalledWith('get', { scope: 'inventory-local' });
  request.mockResolvedValue({ data: { instances: [review.instance], groups: [] } });
  await verifyReviewTarget(review.instance, signal);
  services.nginx.enabled = false;
  expect(() => reviewReport(review, 'diff', false)).toThrow('权限');
});
