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
}, 30000);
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
      getContentBounds: () => bounds,
      webContents: Object.assign(new EventEmitter(), {
        capturePage: async () =>
          nativeImage.createFromBitmap(Buffer.alloc(640 * 420 * 4, Buffer.from([0, 0, 0, 255])), {
            width: 640,
            height: 420,
          }),
      }),
      isVisible() {
        return !this.hidden;
      },
      getBounds: () => bounds,
      isFocused: () => true,
      isDestroyed: () => false,
      hide() {
        this.hidden = true;
        this.emit('hide');
      },
      show() {
        this.hidden = false;
      },
      focus() {},
    });
    let action = 'drag';
    let continuations = 0;
    const live = new Set();
    const toolbar = [];
    let keyboardReadout;
    class TestOverlay extends BrowserWindow {
      constructor(options) {
        super(options);
        live.add(this);
        this.once('closed', () => live.delete(this));
      }
      async press(index) {
        const [x, y, state] = await this.webContents.executeJavaScript(`(() => {
          const box=document.querySelectorAll('button')[${index}].getBoundingClientRect();
          const status=document.querySelector('#guidance');
          return [Math.round(box.left+box.width/2),Math.round(box.top+box.height/2),{
            size: document.querySelector('strong').textContent,
            guidance: status.textContent,
            reachable: status.getBoundingClientRect().bottom <= box.top && box.bottom <= innerHeight
          }];
        })()`);
        toolbar.push(state);
        for (const type of ['mouseDown', 'mouseUp'])
          this.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
      }
      showInactive() {
        if (action === 'stitch') void this.press(++continuations < 3 ? 0 : 1);
      }
      focus() {}
      show() {
        const mouse = (type, x, y) =>
          this.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
        if (action === 'scroll') {
          action = 'more';
        } else if (action === 'more') {
          action = 'stitch';
          return void this.press(0);
        }
        if (action === 'cancel') this.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
        else if (action === 'window') {
          mouse('mouseDown', 150, 100);
          mouse('mouseUp', 150, 100);
        } else if (action === 'keyboard') {
          for (const keyCode of ['Space', 'Right', 'Down', 'Down']) {
            this.webContents.sendInputEvent({ type: 'keyDown', keyCode });
            this.webContents.sendInputEvent({ type: 'keyUp', keyCode });
          }
          void this.webContents
            .executeJavaScript(
              `(() => {
            const size=document.getElementById('dimensions');
            const lens=document.getElementById('lens');
            const a=size.getBoundingClientRect(), b=lens.getBoundingClientRect();
            return {
              size: size.textContent,
              clear: a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top,
              passive: getComputedStyle(lens).pointerEvents==='none'
            };
          })()`,
            )
            .then((value) => {
              keyboardReadout = value;
              this.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
            });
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
    assert.deepEqual(keyboardReadout, { size: '2 × 4 像素', clear: true, passive: true });
    action = 'cancel';
    assert.equal(await capture(owner), null);
    assert.equal(live.size, 0);
    // Synthetic native frames exercise the same raw-pixel path without reading the desktop.
    const mockMonitor = {
      x: () => 0,
      y: () => 0,
      width: () => 1280,
      height: () => 840,
      captureImage: async () => ({
        width: 1280,
        height: 840,
        toRaw: () => Buffer.alloc(1280 * 840 * 4, Buffer.from([67, 42, 23, 255])),
      }),
    };
    const native = () => ({
      Monitor: { all: () => [mockMonitor] },
      Window: {
        all: () => [
          {
            isMinimized: () => false,
            pid: () => 0,
            x: () => 200,
            y: () => 120,
            width: () => 480,
            height: () => 200,
          },
        ],
      },
    });
    const direct = createCapture({
      screen,
      BrowserWindow: TestOverlay,
      native,
      preload: true,
      desktopCapturer: { getSources: () => assert.fail('Unexpected fallback') },
      systemPreferences: { getMediaAccessStatus: () => 'granted' },
    });
    action = 'window';
    direct.warm(owner);
    await new Promise((r) => setTimeout(r, 750));
    assert.equal(owner.listenerCount('closed'), 1);
    const selected = nativeImage.createFromBuffer(Buffer.from(await direct(owner)));
    assert.deepEqual(selected.getSize(), { width: 480, height: 200 });
    assert.ok(selected.toBitmap().equals(result.toBitmap()));
    assert.equal(live.size, 0);
    action = 'scroll';
    // First continuation is unchanged and must be rejected without advancing
    // the matcher. Two successful segments then append exactly 100 rows each.
    const raw = require('node:crypto').randomBytes(1280 * 1040 * 4);
    for (let i = 3; i < raw.length; i += 4) raw[i] = 255;
    let calls = 0;
    mockMonitor.captureImage = async () => {
      const offset = Math.max(0, Math.floor(calls++ / 2) - 1) * 1280 * 100 * 4;
      return { width: 1280, height: 840, toRaw: () => raw.subarray(offset, offset + 1280 * 840 * 4) };
    };
    const stitched = nativeImage.createFromBuffer(Buffer.from(await direct(owner, 'scroll')));
    assert.equal(calls, 8);
    assert.deepEqual(
      toolbar.map((entry) => entry.size),
      [200, 200, 300, 400].map((h) => '已拼接 480 × ' + h + ' 像素'),
    );
    assert.match(toolbar[0].guidance, /1\/4/);
    assert.match(toolbar[1].guidance, /未匹配/);
    assert.ok(toolbar.every((entry) => entry.reachable));
    assert.deepEqual(stitched.getSize(), { width: 480, height: 400 });
    const expected = require('./capture-scroll.cjs').crop(
      { pixels: raw, width: 1280, height: 1040 },
      [200, 120, 480, 400],
    );
    for (let i = 0; i < expected.length; i += 4) [expected[i], expected[i + 2]] = [expected[i + 2], expected[i]];
    assert.ok(stitched.toBitmap().equals(expected));
    assert.equal(live.size, 0);
    owner.isDestroyed = () => true; // prevent a warm renderer during the separate pin test
    const handlers = new Map();
    const registered = new Set();
    const trusted = {};
    const shortcuts = {
      register: (key) => {
        registered.add(key);
        return true;
      },
      unregister: (key) => registered.delete(key),
    };
    display.workAreaSize = bounds;
    require('./capture-desktop.cjs').installCapture(
      {
        app,
        screen,
        BrowserWindow: TestOverlay,
        globalShortcut: shortcuts,
        ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
      },
      () => owner,
      (event) => event === trusted,
    );
    const toggle = handlers.get('devkit:capture-shortcut');
    assert.ok(toggle({}, true).error);
    assert.ok(toggle(trusted, true).data);
    assert.equal(registered.size, 1);
    assert.equal(toggle(trusted, false).data, false);
    assert.equal(registered.size, 0);
    const pin = handlers.get('devkit:pin-image');
    assert.ok((await pin({}, selected.toPNG())).error);
    assert.ok((await pin(trusted, Buffer.alloc(32))).error);
    action = 'pin';
    assert.ok((await pin(trusted, selected.toPNG())).data);
    const [pinned] = live;
    while (!(await pinned.webContents.executeJavaScript('document.images.length'))) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(
      await pinned.webContents.executeJavaScript(
        'document.querySelector("img").decode().then(()=>document.querySelector("img").naturalWidth)',
      ),
      480,
    );
    const closed = new Promise((resolve) => pinned.once('closed', resolve));
    pinned.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await closed;
    assert.equal(live.size, 0);
    assert.ok((await pin(trusted, keyboard.toPNG())).data);
    const [tiny] = live;
    while (!(await tiny.webContents.executeJavaScript('document.images.length'))) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(
      await tiny.webContents.executeJavaScript(
        'document.images[0].getBoundingClientRect().right<=document.querySelector("button").getBoundingClientRect().left',
      ),
    );
    tiny.destroy();
    assert.equal(live.size, 0);
    console.log(
      'Passed hidden overlay: window selection, scrolling, pin, shortcut, fallback, exact pixels, keyboard, Escape and cleanup',
    );
    clearTimeout(timer);
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
