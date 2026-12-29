import { afterEach, expect, it, vi } from 'vitest';
import { SessionFullscreen } from './session-fullscreen';

function setup(platform = 'darwin') {
  const desktop = Object.assign(new EventTarget(), { devkitDesktop: { platform } });
  const parentNode = { insertBefore: vi.fn(() => { page.fullscreenElement = null; }) };
  const panel = { isConnected: true, parentNode, requestFullscreen: vi.fn(async () => { page.fullscreenElement = panel; }) } as unknown as HTMLElement;
  const page = {
    fullscreenElement: null as HTMLElement | null,
    exitFullscreen: vi.fn(async () => { page.fullscreenElement = null; }),
  };
  vi.stubGlobal('window', desktop);
  vi.stubGlobal('document', page);
  return { desktop, page, panel, parentNode, session: new SessionFullscreen() };
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('macOS 快速退出等待原生进场，重复点击只提交一次，再进入等待原生退场', async () => {
  const { session, desktop, page, panel } = setup();
  await session.enter(panel);
  const first = session.exit(panel);
  expect(session.exit(panel)).toBe(first);
  expect(page.exitFullscreen).not.toHaveBeenCalled();
  desktop.dispatchEvent(new Event('devkit:entered-fullscreen'));
  await first;
  expect(page.exitFullscreen).toHaveBeenCalledTimes(1);
  const reopen = session.enter(panel);
  expect(panel.requestFullscreen).toHaveBeenCalledTimes(1);
  desktop.dispatchEvent(new Event('devkit:left-fullscreen'));
  await reopen;
  desktop.dispatchEvent(new Event('devkit:entered-fullscreen'));
  expect(panel.requestFullscreen).toHaveBeenCalledTimes(2);
});

it('原生窗口退出后若 HTML 仍卡在全屏，恢复原面板且保留会话', async () => {
  const { session, desktop, page, panel, parentNode } = setup();
  await session.enter(panel);
  desktop.dispatchEvent(new Event('devkit:entered-fullscreen'));
  page.exitFullscreen.mockImplementation(() => new Promise(() => {}));
  const done = session.exit(panel);
  await Promise.resolve();
  desktop.dispatchEvent(new Event('devkit:left-fullscreen'));
  await done;
  expect(parentNode.insertBefore).toHaveBeenCalledTimes(1);
  expect(page.fullscreenElement).toBeNull();
});

it('没有收到原生事件也可重试，其他平台不等事件', async () => {
  vi.useFakeTimers();
  const { session, panel } = setup();
  await session.enter(panel);
  const done = session.exit(panel);
  await vi.advanceTimersByTimeAsync(1600);
  await done;
  const linux = setup('linux');
  await linux.session.enter(linux.panel);
  await linux.session.exit(linux.panel);
  expect(linux.page.exitFullscreen).toHaveBeenCalledTimes(1);
});
