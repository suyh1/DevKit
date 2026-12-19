const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { matchScreens, createCapture, concealForCapture } = require('./region-capture.cjs');

const bounds = { x: 0, y: 0, width: 1280, height: 900 };
const main = { bounds, id: 1, size: { width: 1280, height: 900 }, scaleFactor: 2 };
const other = { id: 2, size: { width: 1920, height: 1080 }, scaleFactor: 1 };
const source = (display_id) => ({ display_id, thumbnail: { isEmpty: () => false } });
test('associate displays by ID, including reversed order and a single unlabelled picker frame', () => {
  const a = source('1'),
    b = source('2');
  assert.deepEqual(matchScreens([main, other], [b, a], other), [
    { display: main, image: a.thumbnail },
    { display: other, image: b.thumbnail },
  ]);
  assert.equal(matchScreens([other], [source('')], other)[0].display, other);
  assert.deepEqual(matchScreens([main, other], [source('')], other), []);
  assert.deepEqual(matchScreens([main, other], [source(''), source('')], main), []);
});
function testWindow() {
  return Object.assign(new EventEmitter(), {
    getContentBounds: () => bounds,
    webContents: Object.assign(new EventEmitter(), {
      capturePage: async () => ({
        getSize: () => ({ width: 100, height: 100 }),
        toBitmap: () => Buffer.alloc(100 * 100 * 4, Buffer.from([3, 42, 81, 255])),
      }),
    }),
    visible: true,
    protected: false,
    opacity: 0.85,
    isDestroyed() {
      return false;
    },
    isVisible() {
      return this.visible;
    },
    isContentProtected() {
      return this.protected;
    },
    setContentProtection(value) {
      this.protected = value;
    },
    getOpacity() {
      return this.opacity;
    },
    setOpacity(value) {
      this.opacity = value;
    },
    hide() {
      this.visible = false;
      this.emit('hide');
    },
  });
}

test('Windows excludes the source before hiding and waits for the hide event', async () => {
  const win = testWindow();
  let atHide;
  win.hide = () => {
    atHide = [win.opacity, win.protected];
    win.visible = false;
  };
  const guard = concealForCapture(win, 'win32');
  let ready = false;
  guard.ready.then(() => {
    ready = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(atHide, [0, true]);
  assert.equal(ready, false);
  win.emit('hide');
  await guard.ready;
  assert.deepEqual([win.visible, win.opacity, win.protected], [false, 0, true]);
  guard.restore();
  assert.deepEqual([win.opacity, win.protected], [0.85, false]);
});

test('cancellation restores the previous opacity and keeps pre-existing protection', async () => {
  const win = testWindow();
  win.protected = true;
  const guard = concealForCapture(win, 'win32');
  await guard.ready;
  guard.restore();
  win.visible = true;
  assert.deepEqual([win.visible, win.opacity, win.protected], [true, 0.85, true]);
});

test('a compositor without exclusion still hides, and failure to hide blocks capture', async () => {
  const win = testWindow();
  win.setContentProtection = () => {
    throw Error('unsupported');
  };
  const guard = concealForCapture(win, 'win32');
  await guard.ready;
  assert.ok(!win.visible);
  guard.restore();
  const stuck = testWindow();
  stuck.hide = () => stuck.emit('hide');
  const blocked = concealForCapture(stuck, 'linux');
  await assert.rejects(blocked.ready, /未能确认/);
  blocked.restore();
  assert.equal(stuck.opacity, 0.85);
});

test('reject hidden or concurrent capture, restore owner on error and allow retry', async () => {
  const owner = Object.assign(testWindow(), {
    isVisible() {
      return !this.hidden;
    },
    getBounds: () => ({}),
    isFocused: () => false,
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
  const screen = Object.assign(new EventEmitter(), {
    getDisplayMatching: () => main,
    getAllDisplays: () => [main, other],
    getDisplayNearestPoint: () => main,
    getCursorScreenPoint: () => ({}),
  });
  let requested;
  const capture = createCapture({
    screen,
    systemPreferences: { getMediaAccessStatus: () => 'granted' },
    desktopCapturer: {
      getSources: async (options) => {
        requested = options;
        return [];
      },
    },
  });
  await assert.rejects(capture(owner), /当前桌面/);
  owner.isFocused = () => true;
  const hidden = new Promise((resolve) => owner.once('hide', resolve));
  const pending = capture(owner);
  await hidden;
  assert.equal(owner.hidden, true);
  await assert.rejects(capture(owner), /正在选择/);
  await assert.rejects(pending, /检查系统录屏权限/);
  assert.deepEqual(requested, { types: ['screen'], thumbnailSize: { width: 2560, height: 1800 } });
  assert.equal(owner.hidden, false);
  const next = capture(owner);
  screen.emit('display-removed');
  assert.equal(await next, null);
  assert.equal(owner.hidden, false);
  assert.equal(screen.listenerCount('display-removed'), 0);
  const navigating = capture(owner);
  owner.webContents.emit('did-start-navigation');
  assert.equal(await navigating, null);
  assert.equal(owner.hidden, false);
});

function scenario(backend, next) {
  const size = { width: 160, height: 96 };
  const display = { id: 7, size, scaleFactor: 2, bounds: { x: -160, y: 0, ...size } };
  const owner = Object.assign(testWindow(), {
    getContentBounds: () => ({ x: -120, y: 0, width: 80, height: 96 }),
    getBounds: () => display.bounds,
    isFocused: () => true,
    show() {
      this.visible = true;
      this.emit('show');
    },
    focus() {},
  });
  const screen = Object.assign(new EventEmitter(), {
    getAllDisplays: () => [display],
    getDisplayMatching: () => display,
    getDisplayNearestPoint: () => display,
    getCursorScreenPoint: () => ({}),
  });
  const sent = [];
  class Overlay extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      ipc: new EventEmitter(),
      mainFrame: {},
      setWindowOpenHandler() {},
      send: (channel, message) => {
        sent.push({ channel, message });
        this.webContents.ipc.emit('region:ready');
      },
    });
    async loadURL() {}
    setBounds() {}
    setMenu() {}
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    isDestroyed() {
      return false;
    }
    destroy() {
      this.emit('closed');
    }
    showInactive() {}
    show() {
      this.webContents.ipc.emit('region:done', { senderFrame: this.webContents.mainFrame }, null);
    }
    focus() {}
  }
  const width = size.width * 2,
    height = size.height * 2;
  let reads = 0,
    fallback = 0;
  async function pixels() {
    const old = await next(++reads, owner);
    const bytes = Buffer.alloc(width * height * 4, Buffer.from([17, 17, 17, 255]));
    if (old) {
      const color = Buffer.from(backend === 'xcap' ? [81, 42, 3, 255] : [3, 42, 81, 255]);
      for (let y = 0; y < height; y++) bytes.fill(color, (y * width + 80) * 4, (y * width + 240) * 4);
    }
    return bytes;
  }
  const monitor = {
    x: () => -160,
    y: () => 0,
    width: () => width,
    height: () => height,
    captureImage: async () => ({ width, height, toRaw: pixels }),
  };
  const capture = createCapture({
    BrowserWindow: Overlay,
    screen,
    systemPreferences: { getMediaAccessStatus: () => 'granted' },
    native: () => ({ Monitor: { all: () => (backend === 'xcap' ? [monitor] : []) } }),
    desktopCapturer: {
      async getSources() {
        fallback++;
        const image = await pixels();
        return [
          {
            display_id: '7',
            thumbnail: { isEmpty: () => false, getSize: () => ({ width, height }), toBitmap: () => image },
          },
        ];
      },
    },
  });
  return { capture, owner, screen, sent, reads: () => reads, fallback: () => fallback };
}

for (const backend of ['xcap', 'desktopCapturer']) {
  test(
    backend + ' discards identical old frames after hide, then sends only the clean frozen frame',
    async () => {
      const s = scenario(backend, (attempt) => attempt <= 8);
      await s.capture(s.owner);
      assert.equal(s.reads(), 10);
      assert.equal(s.sent.length, 1);
      assert.equal(s.sent[0].channel, 'region:frame');
      assert.equal(s.sent[0].message.pixels[100 * 4], 17);
      assert.equal(s.owner.visible, true);
    },
  );
  test(backend + ' fails closed on persistent stale frames even from a hidden shortcut', async () => {
    const s = scenario(backend, () => true);
    s.owner.visible = false;
    await assert.rejects(s.capture(s.owner, 'region', true), /未能确认/);
    assert.equal(s.sent.length, 0);
    assert.equal(s.owner.visible, false);
    assert.ok(s.reads() > 1 && s.reads() <= 16);
    if (backend === 'xcap') assert.equal(s.fallback(), 0);
  });
}

test('detect faded self edges against a static background even without any exact color matches', async () => {
  const owner = testWindow();
  const width = 160,
    height = 96,
    bounds = { x: 0, y: 0, width, height };
  function striped(light, dark) {
    const pixels = Buffer.alloc(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      pixels[i * 4 + 1] = i % 16 < 8 ? light : dark;
      pixels[i * 4 + 3] = 255;
    }
    return pixels;
  }
  owner.getContentBounds = () => bounds;
  owner.webContents.capturePage = async () => ({ getSize: () => bounds, toBitmap: () => striped(240, 20) });
  const guard = concealForCapture(owner, 'linux');
  await guard.ready;
  const display = { id: 9, bounds };
  const faded = { display, frame: { width, height, pixels: striped(120, 104) } };
  const clean = { display, frame: { width, height, pixels: striped(96, 96) } };
  let count = 0;
  const [accepted] = await guard.verifiedFrames(async () => [++count <= 3 ? faded : clean]);
  assert.equal(accepted === clean, true);
  assert.equal(count, 5);
  guard.restore();
});

test('a tray re-show or screen change cancels reads in flight, with no late IPC or leaked listeners', async () => {
  for (const event of ['show', 'display-added', 'display-metrics-changed']) {
    const read = Promise.withResolvers();
    const started = Promise.withResolvers();
    const s = scenario('xcap', () => {
      started.resolve();
      return read.promise;
    });
    const pending = s.capture(s.owner);
    await started.promise;
    if (event === 'show') s.owner.show();
    else s.screen.emit(event);
    assert.equal(await pending, null);
    read.resolve(false);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(s.sent.length, 0);
    assert.equal(s.owner.visible, true);
    assert.equal(
      s.owner.listenerCount('show') + s.owner.listenerCount('hide') + s.screen.listenerCount(event),
      0,
    );
  }
});

test('missing window reference fails before reading any desktop pixels', async () => {
  const s = scenario('xcap', () => false);
  s.owner.webContents.capturePage = async () => {
    throw Error('unavailable');
  };
  await assert.rejects(s.capture(s.owner), /未能确认/);
  assert.equal(s.reads(), 0);
  assert.equal(s.owner.visible, true);
});

test('the scrolling toolbar and the hidden owner both have to disappear on the same frame', async () => {
  const owner = testWindow();
  const toolbar = testWindow();
  const image = (color) => Buffer.alloc(100 * 100 * 4, Buffer.from(color));
  toolbar.webContents.capturePage = async () => ({
    getSize: () => ({ width: 100, height: 100 }),
    toBitmap: () => image([11, 90, 47, 255]),
  });
  const ownerGuard = concealForCapture(owner, 'linux');
  const toolbarGuard = concealForCapture(toolbar, 'linux');
  await ownerGuard.ready;
  let reads = 0;
  const [accepted] = await toolbarGuard.verifiedFrames(async () => {
    const color = [
      [47, 90, 11, 255],
      [47, 90, 11, 255],
      [81, 42, 3, 255],
      [81, 42, 3, 255],
    ][reads++];
    return [{ display: main, frame: { width: 100, height: 100, pixels: image(color ?? [26, 26, 26, 255]) } }];
  }, ownerGuard);
  assert.equal(accepted.frame.pixels[0], 26);
  assert.equal(reads, 6);
  toolbarGuard.restore();
  ownerGuard.restore();
});

test('shortcut failures restore background throttling and never steal focus', async () => {
  const s = scenario('xcap', () => false);
  let throttled = true;
  s.owner.visible = false;
  Object.assign(s.owner.webContents, {
    getBackgroundThrottling: () => throttled,
    setBackgroundThrottling: (enabled) => {
      throttled = enabled;
    },
    invalidate() {},
    capturePage: async () => {
      throw Error('renderer unavailable');
    },
  });
  await assert.rejects(s.capture(s.owner, 'region', true), /未能确认/);
  assert.equal(throttled, true);
  assert.equal(s.owner.visible, false);
  assert.equal(s.reads(), 0);
});
