import { afterEach, expect, it, vi } from 'vitest';
import { browserLimit, directBlocker, directDestination, DirectSender, receiveDirect } from './direct-transfer';

afterEach(() => {
  vi.unstubAllGlobals();
});

const item = { id: 'sample', name: '文档.txt', size: 128 };
function receive() {
  return receiveDirect(item, 'sample-ticket', new AbortController().signal, vi.fn());
}

it('直传能力在取件前判定，允许可选保存位置的浏览器或桌面端接收大文件', () => {
  const picker = vi.fn();
  vi.stubGlobal('window', { isSecureContext: true, showSaveFilePicker: picker });
  vi.stubGlobal('RTCPeerConnection', undefined);
  expect(directBlocker(1)).toContain('不支持在线直传');
  vi.stubGlobal('RTCPeerConnection', vi.fn());
  expect(directBlocker(browserLimit + 1)).toBe('');
  vi.stubGlobal('window', { isSecureContext: true });
  expect(directBlocker(browserLimit)).toBe('');
  expect(directBlocker(browserLimit + 1)).toContain('发送方改用主机暂存');
  vi.stubGlobal('window', { devkitCollab: {} });
  expect(directBlocker(browserLimit + 1)).toBe('');
  expect(picker).not.toHaveBeenCalled();
});

it('仅保留本页自己发布的原文件，取回待发不会改为自动上传或撤回直传', async () => {
  const request = vi.fn(async () => ({ data: { ids: ['mine'], offers: [] } }));
  vi.stubGlobal('window', { devkitCollab: { request } });
  const sender = new DirectSender();
  const file = new File(['资料'], '说明.txt');
  sender.add('mine', file);
  expect(sender.original('mine')).toBe(file);
  expect(sender.original('other')).toBeUndefined();
  expect(sender.owns('mine')).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith('transfer', 'presence', { ids: ['mine'] });
  sender.remove('mine');
  expect(sender.original('mine')).toBeUndefined();
  sender.close();
});

it.each(['AbortError', 'NotAllowedError', 'SecurityError'])('另存直传文件遇到 %s 时不发起连接或改为自动下载', async (name) => {
  const picker = vi.fn().mockRejectedValue(new DOMException('File access', name));
  const peer = vi.fn();
  vi.stubGlobal('window', { isSecureContext: true, showSaveFilePicker: picker });
  vi.stubGlobal('RTCPeerConnection', peer);
  if (name === 'AbortError') await expect(receive()).resolves.toBe('已取消取件');
  else await expect(receive()).rejects.toThrow('浏览器未允许保存文件');
  expect(picker).toHaveBeenCalledWith({ suggestedName: item.name });
  expect(peer).not.toHaveBeenCalled();
});

it('不支持原生另存的网页保留 64 MiB 的浏览器直传上限', async () => {
  const picker = vi.fn();
  const peer = vi.fn();
  vi.stubGlobal('window', { isSecureContext: false, showSaveFilePicker: picker });
  vi.stubGlobal('RTCPeerConnection', peer);
  const size = 64 * 1024 * 1024;
  expect(directDestination(size)).toContain('浏览器下载列表');
  expect(directDestination(size + 1)).toContain('超过浏览器直传上限');
  await expect(receiveDirect({ ...item, size: size + 1 }, 'ticket', new AbortController().signal, vi.fn())).rejects.toThrow('64 MiB');
  expect(picker).not.toHaveBeenCalled();
  expect(peer).not.toHaveBeenCalled();
});
