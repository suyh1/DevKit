import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { pasteInfo, readPaste, TerminalPaste } from './TerminalPaste';

afterEach(() => vi.unstubAllGlobals());

it('HTTP 无需读取剪贴板，浏览器拒绝时同样降级为手动输入', async () => {
  const readText = vi.fn().mockRejectedValue(new DOMException('无法读取', 'NotAllowedError'));
  vi.stubGlobal('navigator', { clipboard: { readText } });
  vi.stubGlobal('window', { isSecureContext: false });
  expect(await readPaste()).toBe('');
  expect(readText).not.toHaveBeenCalled();
  vi.stubGlobal('window', { isSecureContext: true });
  expect(await readPaste()).toBe('');
  expect(readText).toHaveBeenCalledOnce();
  readText.mockResolvedValue('pwd');
  expect(await readPaste()).toBe('pwd');
});

it('换行、末尾回车、隐藏控制字符和带括号粘贴的字节边界分别处理', () => {
  expect(pasteInfo('pwd\r\nls\r', false)).toMatchObject({ lines: 3, normalized: 'pwd\nls\n' });
  expect(pasteInfo('pwd\t', false).problem).toBe('');
  expect(pasteInfo('pwd\x1b', false).problem).toContain('控制字符');
  expect(pasteInfo('a'.repeat(524288), false).problem).toBe('');
  expect(pasteInfo('a'.repeat(524288), true).problem).toContain('512 KiB');
  expect(pasteInfo('字'.repeat(175000), false).problem).toContain('512 KiB');
});

it('手动输入和预览显示目标会话，默认不发送，末尾换行明确警告', () => {
  const send = vi.fn();
  const preview = (initial: string) => renderToStaticMarkup(
    <TerminalPaste name="模拟主机" endpoint="示例会话" initial={initial} bracketed={false} close={vi.fn()} send={send} />,
  );
  expect(preview('')).toContain('Ctrl+V');
  expect(preview('')).toMatch(/disabled=""[^>]*>确认粘贴/);
  expect(preview('pwd\n')).toContain('末尾有换行');
  expect(preview('pwd\n')).toContain('模拟主机 · 示例会话');
  expect(send).not.toHaveBeenCalled();
});
