const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { matchScreens, createCapture, concealForCapture } = require('./region-capture.cjs');

const main = { id: 1, size: { width: 1280, height: 900 }, scaleFactor: 2 };
const other = { id: 2, size: { width: 1920, height: 1080 }, scaleFactor: 1 };
const source = (display_id) => ({ display_id, thumbnail: { isEmpty: () => false } });
test('associate displays by ID, including reversed order and a single unlabelled picker frame', () => {
  const a = source('1'),
    b = source('2');
  assert.deepEqual(matchScreens([main, other], [b, a], other), [
    { display: main, image: a.thumbnail },
    { display: other, image: b.thumbnail },
  ]);
  assert.equal(matchScreens([main, other], [source('')], other)[0].display, other);
  assert.deepEqual(matchScreens([main, other], [source(''), source('')], main), []);
});
function testWindow() {
  return {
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
    },
  };
}

test('Windows excludes the source before hiding and waits past a simulated fading frame', async () => {
  const win = testWindow();
  let atHide;
  win.hide = () => {
    atHide = [win.opacity, win.protected];
    win.visible = false;
  };
  const start = performance.now();
  const guard = concealForCapture(win, 40, 'win32');
  assert.deepEqual(atHide, [0, true]);
  await guard.ready;
  assert.ok(performance.now() - start >= 180);
  assert.deepEqual([win.visible, win.opacity, win.protected], [false, 0, true]);
  guard.restore();
  assert.deepEqual([win.opacity, win.protected], [0.85, false]);
});

test('cancellation restores the previous opacity and keeps pre-existing protection', async () => {
  const win = testWindow();
  win.protected = true;
  const guard = concealForCapture(win, 65, 'win32');
  guard.restore();
  win.visible = true;
  await guard.ready;
  assert.deepEqual([win.visible, win.opacity, win.protected], [true, 0.85, true]);
});

test('a compositor without exclusion still hides, and failure to hide blocks capture', async () => {
  const win = testWindow();
  win.setContentProtection = () => {
    throw Error('unsupported');
  };
  const guard = concealForCapture(win, 40, 'win32');
  await guard.ready;
  assert.ok(!win.visible);
  guard.restore();
  const stuck = testWindow();
  stuck.hide = () => {};
  const blocked = concealForCapture(stuck, 1, 'linux');
  await assert.rejects(blocked.ready, /未能隐藏/);
  blocked.restore();
  assert.equal(stuck.opacity, 0.85);
});

test('reject hidden or concurrent capture, restore owner on error and allow retry', async () => {
  const owner = Object.assign(new EventEmitter(), {
    isVisible() {
      return !this.hidden;
    },
    getBounds: () => ({}),
    isFocused: () => false,
    isDestroyed: () => false,
    webContents: new EventEmitter(),
    hide() {
      this.hidden = true;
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
  const pending = capture(owner);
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
