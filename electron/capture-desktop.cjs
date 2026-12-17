const path = require('node:path');
const { createCapture } = require('./region-capture.cjs');
const { loadXcap } = require('./xcap.cjs');
const accelerator = 'CommandOrControl+Shift+X';

function installCapture(electron, ownerWindow, trustedDesktop) {
  const { app, ipcMain, globalShortcut, BrowserWindow, screen, systemPreferences, desktopCapturer } = electron;
  const capture = createCapture({
    BrowserWindow,
    screen,
    systemPreferences,
    desktopCapturer,
    native: loadXcap,
    preload: true,
  });
  const pins = new Set();
  let registered = false;
  function unregister() {
    if (registered) globalShortcut.unregister(accelerator);
    registered = false;
  }
  app.on('will-quit', unregister);
  ipcMain.handle('devkit:capture-region', async (event, mode) => {
    if (!trustedDesktop(event)) return { error: '请在 DevKit 桌面端截图。' };
    const owner = ownerWindow();
    try {
      const data = await capture(owner, mode === 'scroll' ? 'scroll' : 'region');
      return { data: owner === ownerWindow() && trustedDesktop(event) ? data : null };
    } catch (error) {
      return { error: error.message || '截图失败，请重试。' };
    }
  });
  ipcMain.handle('devkit:capture-shortcut', (event, value) => {
    if (!trustedDesktop(event)) return { error: '请在 DevKit 桌面端设置快捷键。' };
    if (value === false) unregister();
    if (value === true && !registered) {
      try {
        registered = globalShortcut.register(accelerator, async () => {
          const owner = ownerWindow();
          if (!owner || owner.isDestroyed() || owner.webContents.isLoadingMainFrame()) return;
          const frame = owner.webContents.mainFrame;
          const trusted = () =>
            !owner.isDestroyed() && trustedDesktop({ sender: owner.webContents, senderFrame: frame });
          if (!trusted()) return;
          const send = (result) => {
            if (trusted()) owner.webContents.send('devkit:shortcut-result', result);
          };
          try {
            const data = await capture(owner, 'region', true);
            if (data) send({ data });
          } catch (error) {
            send({ error: error.message });
          }
        });
      } catch {
        registered = false;
      }
      if (!registered) return { error: '快捷键已被占用或系统不支持，请使用截图按钮。' };
    }
    return { data: registered };
  });
  ipcMain.handle('devkit:pin-image', async (event, bytes) => {
    if (
      !trustedDesktop(event) ||
      !(bytes instanceof Uint8Array) ||
      bytes.length < 24 ||
      bytes.length > 128 * 1024 * 1024
    )
      return { error: '无法贴图，请缩小图片后重试。' };
    if (pins.size >= 8) return { error: '已置顶 8 张图片，请先关闭一张。' };
    const png = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const w = png.readUInt32BE(16),
      h = png.readUInt32BE(20);
    if (png.readUInt32BE(0) !== 0x89504e47 || !w || !h || w * h > 48000000)
      return { error: '图片格式或尺寸不支持。' };
    const owner = ownerWindow();
    const { width, height } = screen.getDisplayMatching(owner.getBounds()).workAreaSize;
    const scale = Math.min(1, (width * 0.7) / w, (height * 0.7) / h);
    const pin = new BrowserWindow({
      show: false,
      width: Math.max(120, Math.round(w * scale)),
      height: Math.max(72, Math.round(h * scale)),
      title: 'DevKit · 置顶图片',
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      backgroundColor: '#192432',
      webPreferences: {
        preload: path.join(__dirname, 'region-preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        partition: 'capture-pin',
        devTools: false,
      },
    });
    pins.add(pin);
    pin.once('closed', () => pins.delete(pin));
    const view = pin.webContents;
    view.setWindowOpenHandler(() => ({ action: 'deny' }));
    view.on('will-navigate', (e) => e.preventDefault());
    view.on('before-input-event', (_, input) => {
      if (input.key === 'Escape') pin.close();
    });
    try {
      await pin.loadURL(
        'data:text/html;charset=utf-8,' +
          encodeURIComponent(
            `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src blob:"><body>`,
          ),
      );
      view.send('region:pin', bytes);
      pin.showInactive();
      return { data: true };
    } catch {
      if (!pin.isDestroyed()) pin.destroy();
      return { error: '无法显示贴图。' };
    }
  });
  return (owner) => {
    capture.warm(owner);
    owner.once('closed', () => {
      unregister();
      for (const pin of pins) pin.destroy();
    });
  };
}
module.exports = { installCapture };
