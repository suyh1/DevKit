const path = require('node:path');
const { CaptureUnconfirmed, concealForCapture } = require('./capture-visibility.cjs');

// Keep complete frames in the host and dedicated, sandboxed selection windows.
// The requesting renderer cannot choose coordinates or submit the selection.
function matchScreens(displays, sources, pointerDisplay) {
  const images = sources.filter((source) => !source.thumbnail.isEmpty());
  const matched = displays.flatMap((display) => {
    const source = images.find((s) => s.display_id === String(display.id));
    return source ? [{ display, image: source.thumbnail }] : [];
  });
  // PipeWire can supply one unlabelled source. With several displays its
  // coordinates are ambiguous, so we cannot exclude our window safely.
  if (!matched.length && images.length === 1 && displays.length === 1 && !images[0].display_id)
    return [{ display: pointerDisplay, image: images[0].thumbnail }];
  return matched;
}

const { nativeFrames, checkFrameBudget, FrameBudgetExceeded, attachRects } = require('./xcap.cjs');
const { scrolling } = require('./capture-scroll.cjs');
function createCapture({
  BrowserWindow,
  screen,
  desktopCapturer,
  systemPreferences,
  native,
  preload = false,
}) {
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
    const wasFocused = wasVisible && owner.isFocused();
    let showResult = false;
    busy = true;
    const windows = [];
    const done = Promise.withResolvers();
    const cancel = () => done.resolve(null);
    const failed = () => done.reject(Error('无法打开截图选区，请重试或使用系统截图后粘贴。'));
    const contents = owner.webContents;
    const timer = setTimeout(cancel, mode === 'scroll' ? 300000 : 90000);
    owner.once('closed', cancel);
    owner.once('show', cancel);
    contents.once('render-process-gone', cancel);
    contents.once('did-start-navigation', cancel);
    screen.on('display-added', cancel);
    screen.on('display-removed', cancel);
    screen.on('display-metrics-changed', cancel);
    let closed = false,
      ownerVisibility;
    function chooseMonitor(selected) {
      // Once the scroll region is fixed, release other displays' canvases
      // instead of keeping their complete frozen images for the whole session.
      for (const win of windows) {
        if (win === selected) continue;
        win.off('closed', cancel);
        win.webContents.off('render-process-gone', failed);
        win.destroy();
      }
      selected.hide();
    }
    async function start() {
      const displays = screen.getAllDisplays();
      // Wayland does not provide a global cursor position. Use the requesting window there.
      const current =
        process.platform === 'linux' && process.env.WAYLAND_DISPLAY
          ? screen.getDisplayMatching(owner.getBounds())
          : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      const pixels = (key) =>
        Math.min(8192, Math.max(...displays.map((d) => Math.round(d.size[key] * d.scaleFactor))));
      const width = pixels('width'),
        height = pixels('height');
      const scale = Math.min(1, Math.sqrt(64000000 / (width * height * displays.length)));
      const thumbnailSize = { width: Math.floor(width * scale), height: Math.floor(height * scale) };
      checkFrameBudget(
        displays.map((d) => ({
          width: Math.round(d.size.width * d.scaleFactor),
          height: Math.round(d.size.height * d.scaleFactor),
        })),
      );
      ownerVisibility = concealForCapture(owner);
      await ownerVisibility.ready;
      if (closed) return;
      let targets;
      try {
        const backend = native?.();
        if (!backend) throw Error();
        targets = await ownerVisibility.verifiedFrames(() => nativeFrames(backend, displays, screen, false));
        if (!targets.length) throw Error();
        if (mode !== 'scroll') attachRects(backend, targets);
      } catch (error) {
        if (closed) return;
        if (error instanceof CaptureUnconfirmed || error instanceof FrameBudgetExceeded) throw error;
        if (mode === 'scroll') {
          done.reject(Error('当前无法用 XCap 滚动截图，请检查录屏权限或选择普通截图。'));
          return;
        }
        targets = await ownerVisibility.verifiedFrames(async () => {
          const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
          const matched = matchScreens(displays, sources, current);
          if (!matched.length && sources.some((s) => !s.thumbnail.isEmpty())) throw new CaptureUnconfirmed();
          checkFrameBudget(matched.map(({ image }) => image.getSize()));
          return matched.map(({ display, image }) => ({
            display,
            frame: { ...image.getSize(), pixels: image.toBitmap(), bgra: true, rects: [] },
          }));
        });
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
              chooseMonitor,
              target,
              done,
              () => closed,
              () => timer.refresh(),
              ownerVisibility,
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
          ownerVisibility.assertHidden();
          view.send('region:frame', { ...frame, mode });
          if (mode !== 'scroll') target.frame = null;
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
      start().catch((error) => {
        if (!closed) {
          if (error instanceof CaptureUnconfirmed || error instanceof FrameBudgetExceeded) done.reject(error);
          else failed();
        }
      });
      const result = await done.promise;
      showResult = !!result;
      return result;
    } finally {
      closed = true;
      clearTimeout(timer);
      screen.off('display-added', cancel);
      screen.off('display-removed', cancel);
      screen.off('display-metrics-changed', cancel);
      owner.off('closed', cancel);
      owner.off('show', cancel);
      contents.off('did-start-navigation', cancel);
      contents.off('render-process-gone', cancel);
      for (const overlay of windows) if (!overlay.isDestroyed()) overlay.destroy();
      ownerVisibility?.restore();
      busy = false;
      warm(owner);
      if (!owner.isDestroyed()) {
        if (showResult || wasFocused) {
          if (owner.isMinimized?.()) owner.restore();
          owner.show();
          owner.focus();
        } else if (wasVisible && !owner.isVisible()) owner.showInactive();
      }
    }
  }
  capture.warm = warm;
  return capture;
}

module.exports = { createCapture, matchScreens, concealForCapture };
