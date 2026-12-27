import { afterEach, expect, it, vi } from 'vitest';
import { directDestination, receiveDirect } from './direct-transfer';

afterEach(() => {
  vi.unstubAllGlobals();
});

const item = { id: 'sample', name: '文档.txt', size: 128 };
function receive() {
  return receiveDirect(item, 'sample-ticket', new AbortController().signal, vi.fn());
}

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
