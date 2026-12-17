// Exercise the actual sandboxed overlay with synthetic pixels and no desktop access.
const { app, BrowserWindow, nativeImage } = require('electron');
const { createCapture } = require('./region-capture.cjs');
const { EventEmitter } = require('node:events');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const artifacts = path.join(__dirname, '..', 'artifacts');
fs.mkdirSync(artifacts, { recursive: true });
const profile = fs.mkdtempSync(path.join(artifacts, 'region-overlay-'));
app.setPath('userData', profile);
const timer = setTimeout(() => {
  console.error('Selection window timed out');
  app.exit(1);
}, 15000);
app.on('window-all-closed', () => {});
app
  .whenReady()
  .then(async () => {
    const bounds = { x: 0, y: 0, width: 640, height: 420 };
    const display = { id: 1, bounds, size: bounds, scaleFactor: 2 };
    const screen = Object.assign(new EventEmitter(), {
      getDisplayMatching: () => display,
      getAllDisplays: () => [display],
      getDisplayNearestPoint: () => display,
      getCursorScreenPoint: () => ({}),
    });
    const owner = Object.assign(new EventEmitter(), {
      webContents: new EventEmitter(),
      isVisible: () => true,
      getBounds: () => bounds,
      isFocused: () => true,
      isDestroyed: () => false,
      hide() {},
      show() {},
      focus() {},
    });
    let action = 'drag';
    class TestOverlay extends BrowserWindow {
      showInactive() {}
      focus() {}
      show() {
        const mouse = (type, x, y) =>
          this.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
        if (action === 'cancel') this.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
        else if (action === 'keyboard') {
          for (const keyCode of ['Space', 'Right', 'Down', 'Down', 'Enter']) {
            this.webContents.sendInputEvent({ type: 'keyDown', keyCode });
            this.webContents.sendInputEvent({ type: 'keyUp', keyCode });
          }
        } else {
          mouse('mouseDown', 340, 160);
          mouse('mouseMove', 100, 60);
          mouse('mouseUp', 100, 60);
        }
      }
    }
    const bitmap = Buffer.alloc(1280 * 840 * 4, 255);
    for (let y = 120; y < 320; y++)
      bitmap.fill(Buffer.from([23, 42, 67, 255]), (1280 * y + 200) * 4, (1280 * y + 680) * 4);
    const thumbnail = nativeImage.createFromBitmap(bitmap, { width: 1280, height: 840 });
    const capture = createCapture({
      screen,
      BrowserWindow: TestOverlay,
      desktopCapturer: {
        getSources: async () => [{ display_id: '1', thumbnail }],
      },
      systemPreferences: { getMediaAccessStatus: () => 'granted' },
    });
    const result = nativeImage.createFromBuffer(Buffer.from(await capture(owner)));
    assert.deepEqual(result.getSize(), { width: 480, height: 200 });
    assert.ok(result.toBitmap().equals(Buffer.alloc(480 * 200 * 4, Buffer.from([23, 42, 67, 255]))));
    action = 'keyboard';
    const keyboard = nativeImage.createFromBuffer(Buffer.from(await capture(owner)));
    assert.deepEqual(keyboard.getSize(), { width: 2, height: 4 });
    action = 'cancel';
    assert.equal(await capture(owner), null);
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    console.log('Passed hidden overlay: reverse selection, exact pixels, keyboard, Escape and cleanup');
    clearTimeout(timer);
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
