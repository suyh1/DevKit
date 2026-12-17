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

// Windows can keep compositing a fading copy after hide() and isVisible() === false.
// Capture exclusion also takes effect on a later composition. Keep it through the
// capture and allow the native transition to finish before either backend reads pixels.
function concealForCapture(win, settleMs, platform = process.platform) {
  if (!win.isVisible() || win.isMinimized?.()) return { ready: Promise.resolve(), restore() {} };
  const undo = [];
  let restored = false;
  let prepared = false;
  if (platform === 'win32') {
    try {
      if (!win.isContentProtected()) {
        win.setContentProtection(true);
        undo.push(() => win.setContentProtection(false));
      }
      const opacity = win.getOpacity();
      win.setOpacity(0);
      undo.push(() => win.setOpacity(opacity));
      prepared = win.isContentProtected() && win.getOpacity() === 0;
    } catch {
      // Older Windows or a restricted compositor may not support capture exclusion.
    }
  }
  const ready = (async () => {
    win.hide();
    await delay(platform === 'win32' ? (prepared ? 200 : 250) : settleMs);
    if (!restored && !win.isDestroyed() && win.isVisible()) throw Error('窗口未能隐藏');
  })();
  function restore() {
    if (restored) return;
    restored = true;
    if (win.isDestroyed()) return;
    for (const reset of undo.reverse()) {
      try {
        reset();
      } catch (error) {
        console.warn('恢复截图窗口状态失败', error.message);
      }
    }
  }
  return { ready, restore };
}

const { nativeFrames } = require('./xcap.cjs');
const { scrolling } = require('./capture-scroll.cjs');
function createCapture({ BrowserWindow, screen, desktopCapturer, systemPreferences, native, preload = false }) {
  let busy = false,
    spare,
    refill;
  function prepare(display) {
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

    const view = overlay.webContents;
    view.setWindowOpenHandler(() => ({ action: 'deny' }));
    view.on('will-navigate', (event) => event.preventDefault());
    const loaded = (async () => {
      await overlay.loadURL(
        'data:text/html;charset=utf-8,' +
          encodeURIComponent(
            '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src blob:"><title>DevKit · 框选截图</title><body>',
          ),
      );
    })().then(
      () => true,
      () => false,
    );
    return { overlay, loaded };
  }
  // Keep only a blank, isolated renderer warm. Tear down every renderer that has seen pixels.
  function warm(owner) {
    clearTimeout(refill);
    if (!preload || owner.isDestroyed()) return;
    refill = setTimeout(() => {
      if (busy || owner.isDestroyed() || spare) return;
      try {
        spare = prepare(screen.getDisplayMatching(owner.getBounds()));
        const entry = spare;
        const close = () => {
          if (spare === entry) {
            spare = null;
            entry.overlay.destroy();
          }
        };
        owner.once('closed', close);
        entry.overlay.once('closed', () => {
          owner.off('closed', close);
          if (spare === entry) spare = null;
        });
      } catch (error) {
        console.warn('截图窗口预加载失败', error.message);
      }
    }, 400);
  }
  async function capture(owner, mode = 'region', shortcut = false) {
    if (busy) throw Error('正在选择截图区域，请先完成或取消。');
    if (!shortcut && (!owner.isVisible() || !owner.isFocused())) throw Error('请在当前桌面窗口点击截图。');
    if (
      process.platform === 'darwin' &&
      ['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('screen'))
    )
      throw Error('请在系统设置的“隐私与安全性”中允许 DevKit 录制屏幕，或使用系统截图后粘贴。');
    const wasVisible = owner.isVisible() && !owner.isMinimized?.();
    let showResult = true;
    busy = true;
    const windows = [];
    const done = Promise.withResolvers();
    const cancel = () => done.resolve(null);
    const failed = () => done.reject(Error('无法打开截图选区，请重试或使用系统截图后粘贴。'));
    const contents = owner.webContents;
    const timer = setTimeout(cancel, mode === 'scroll' ? 300000 : 90000);
    owner.once('closed', cancel);
    contents.once('render-process-gone', cancel);
    contents.once('did-start-navigation', cancel);
    screen.on('display-removed', cancel);
    screen.on('display-metrics-changed', cancel);
    let closed = false,
      ownerVisibility;
    async function start() {
      const displays = screen.getAllDisplays();
      // Wayland does not provide a global cursor position. Use the requesting window there.
      const current =
        process.platform === 'linux' && process.env.WAYLAND_DISPLAY
          ? screen.getDisplayMatching(owner.getBounds())
          : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      const pixels = (key) =>
        Math.min(8192, Math.max(...displays.map((d) => Math.round(d.size[key] * d.scaleFactor))));
      ownerVisibility = concealForCapture(owner, process.platform === 'darwin' ? 80 : 40);
      await ownerVisibility.ready;
      if (closed) return;
      let targets;
      try {
        targets = await nativeFrames(native?.(), displays, screen, mode !== 'scroll');
        if (!targets.length) throw Error();
      } catch {
        if (closed) return;
        if (mode === 'scroll') {
          done.reject(Error('当前无法用 XCap 滚动截图，请检查录屏权限或选择普通截图。'));
          return;
        }
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: pixels('width'), height: pixels('height') },
        });
        targets = matchScreens(displays, sources, current).map(({ display, image }) => ({
          display,
          frame: { ...image.getSize(), pixels: image.toBitmap(), bgra: true, rects: [] },
        }));
      }
      if (closed) return;
      if (!targets.length) {
        done.reject(Error('未能读取屏幕，请检查系统录屏权限，或使用系统截图后粘贴。'));
        return;
      }
      await Promise.all(
        targets.map(async (target) => {
          const { display, frame } = target;
          const entry = spare ?? prepare(display);
          spare = null;
          const { overlay, loaded } = entry;
          windows.push(overlay);
          overlay.setBounds(display.bounds);
          overlay.setMenu(null);
          overlay.setAlwaysOnTop(true, 'screen-saver');
          if (process.platform === 'darwin')
            overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
          overlay.once('closed', cancel);
          const view = overlay.webContents;
          if (mode === 'scroll')
            scrolling(
              overlay,
              windows,
              target,
              done,
              () => closed,
              () => timer.refresh(),
              concealForCapture,
            );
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
          if (!(await loaded)) throw Error();
          if (closed) return;
          view.send('region:frame', { ...frame, mode });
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
      const result = await done.promise;
      showResult = !!result;
      return result;
    } finally {
      closed = true;
      clearTimeout(timer);
      screen.off('display-removed', cancel);
      screen.off('display-metrics-changed', cancel);
      owner.off('closed', cancel);
      contents.off('did-start-navigation', cancel);
      contents.off('render-process-gone', cancel);
      for (const overlay of windows) if (!overlay.isDestroyed()) overlay.destroy();
      ownerVisibility?.restore();
      busy = false;
      warm(owner);
      if (!owner.isDestroyed() && (wasVisible || showResult || !shortcut)) {
        if (owner.isMinimized?.()) owner.restore();
        owner.show();
        owner.focus();
      }
    }
  }
  capture.warm = warm;
  return capture;
}

module.exports = { createCapture, matchScreens, concealForCapture };
