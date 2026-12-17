const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

// Keep complete frames in the host and dedicated, sandboxed selection windows.
// The requesting renderer cannot choose coordinates or submit the selection.
function matchScreens(displays, sources, pointerDisplay) {
  const images = sources.filter((source) => !source.thumbnail.isEmpty());
  const matched = displays.flatMap((display) => {
    const source = images.find((s) => s.display_id === String(display.id));
    return source ? [{ display, image: source.thumbnail }] : [];
  });
  // PipeWire can present its own picker and supply only one, unlabelled source.
  if (!matched.length && images.length === 1) return [{ display: pointerDisplay, image: images[0].thumbnail }];
  return matched;
}

function createCapture({ BrowserWindow, screen, desktopCapturer, systemPreferences }) {
  let busy = false;
  return async function capture(owner) {
    if (busy) throw Error('正在选择截图区域，请先完成或取消。');
    if (!owner.isVisible() || !owner.isFocused()) throw Error('请在当前桌面窗口点击截图。');
    if (
      process.platform === 'darwin' &&
      ['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('screen'))
    )
      throw Error('请在系统设置的“隐私与安全性”中允许 DevKit 录制屏幕，或使用系统截图后粘贴。');
    busy = true;
    const windows = [];
    const done = Promise.withResolvers();
    const cancel = () => done.resolve(null);
    const failed = () => done.reject(Error('无法打开截图选区，请重试或使用系统截图后粘贴。'));
    const contents = owner.webContents;
    const timer = setTimeout(cancel, 90000);
    owner.once('closed', cancel);
    contents.once('render-process-gone', cancel);
    contents.once('did-start-navigation', cancel);
    screen.on('display-removed', cancel);
    screen.on('display-metrics-changed', cancel);
    let closed = false;
    async function start() {
      const displays = screen.getAllDisplays();
      // Wayland does not provide a global cursor position. Use the requesting window there.
      const current =
        process.platform === 'linux' && process.env.WAYLAND_DISPLAY
          ? screen.getDisplayMatching(owner.getBounds())
          : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      const pixels = (key) =>
        Math.min(8192, Math.max(...displays.map((d) => Math.round(d.size[key] * d.scaleFactor))));
      owner.hide();
      await delay(200);
      if (closed) return;
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: pixels('width'), height: pixels('height') },
      });
      if (closed) return;
      const targets = matchScreens(displays, sources, current);
      if (!targets.length) {
        done.reject(Error('未能读取屏幕，请检查系统录屏权限，或使用系统截图后粘贴。'));
        return;
      }
      await Promise.all(
        targets.map(async ({ display, image }) => {
          const overlay = new BrowserWindow({
            ...display.bounds,
            show: false,
            frame: false,
            thickFrame: false,
            roundedCorners: false,
            autoHideMenuBar: true,
            resizable: false,
            skipTaskbar: true,
            alwaysOnTop: true,
            hasShadow: false,
            enableLargerThanScreen: true,
            backgroundColor: '#162230',
            webPreferences: {
              preload: path.join(__dirname, 'region-preload.cjs'),
              partition: 'capture-overlay',
              sandbox: true,
              contextIsolation: true,
              nodeIntegration: false,
              devTools: false,
              backgroundThrottling: false,
            },
          });
          windows.push(overlay);
          overlay.setMenu(null);
          overlay.setAlwaysOnTop(true, 'screen-saver');
          if (process.platform === 'darwin')
            overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
          overlay.once('closed', cancel);
          const view = overlay.webContents;
          view.setWindowOpenHandler(() => ({ action: 'deny' }));
          view.on('will-navigate', (event) => event.preventDefault());
          view.once('render-process-gone', failed);
          view.on('before-input-event', (_, input) => {
            if (input.key === 'Escape') cancel();
          });
          const ready = Promise.withResolvers();
          view.ipc.once('region:ready', () => ready.resolve());
          view.ipc.once('region:done', (event, bytes) => {
            if (closed || event.senderFrame !== view.mainFrame) return;
            if (bytes === null) cancel();
            else if (bytes instanceof Uint8Array && bytes.length > 0 && bytes.length <= 128 * 1024 * 1024)
              done.resolve(bytes);
            else failed();
          });
          await overlay.loadURL(
            'data:text/html;charset=utf-8,' +
              encodeURIComponent(
                '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src blob:"><title>DevKit · 框选截图</title><body>',
              ),
          );
          if (closed) return;
          view.send('region:frame', image.toPNG());
          await ready.promise;
        }),
      );
      if (closed) return;
      for (const overlay of windows) overlay.showInactive();
      const active = windows[targets.findIndex((target) => target.display.id === current.id)] || windows[0];
      active.show();
      active.focus();
    }
    try {
      start().catch(() => {
        if (!closed) failed();
      });
      return await done.promise;
    } finally {
      closed = true;
      clearTimeout(timer);
      screen.off('display-removed', cancel);
      screen.off('display-metrics-changed', cancel);
      owner.off('closed', cancel);
      contents.off('did-start-navigation', cancel);
      contents.off('render-process-gone', cancel);
      for (const overlay of windows) if (!overlay.isDestroyed()) overlay.destroy();
      busy = false;
      if (!owner.isDestroyed()) {
        owner.show();
        owner.focus();
      }
    }
  };
}

module.exports = { createCapture, matchScreens };
