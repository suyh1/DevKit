// A window manager can unmap a window while its last image is still being composited.
// Keep a sparse, in-memory reference to our own content. Never send it to another process.
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const run = promisify(execFile);

class CaptureUnconfirmed extends Error {
  constructor() {
    super('未能确认截图窗口已隐藏，请重试或使用系统截图后粘贴。');
  }
}

async function confirmUnmapped(win, assertHidden) {
  // Linux desktop runs with ozone-platform=x11 (including XWayland). xwininfo
  // is optional. With or without it, both hide notification and pixel checks apply.
  if (!process.env.DISPLAY || !win.getNativeWindowHandle) return;
  const id = '0x' + win.getNativeWindowHandle().readUInt32LE().toString(16);
  try {
    for (let attempt = 0; attempt < 10; attempt++) {
      if (attempt) await delay(20);
      assertHidden();
      const { stdout } = await run('/usr/bin/xwininfo', ['-id', id, '-stats'], {
        env: { ...process.env, LC_ALL: 'C' },
        timeout: 600,
        maxBuffer: 16384,
      });
      if (/Map State:\s+IsUn(?:Mapped|viewable)\b/i.test(stdout)) return;
    }
    throw new CaptureUnconfirmed();
  } catch (error) {
    if (error.code !== 'ENOENT') throw new CaptureUnconfirmed();
  }
}

function samples(image, bounds) {
  const { width, height } = image.getSize();
  if (!width || !height || !bounds.width || !bounds.height || width * height > 48000000)
    throw new CaptureUnconfirmed();
  const pixels = image.toBitmap();
  if (pixels.length !== width * height * 4) throw new CaptureUnconfirmed();
  const points = [];
  // NativeImage is BGRA on the supported little-endian desktops. Adjacent
  // samples let us detect fading edges even after their original colors change.
  for (let y = 0; y < height; y += Math.ceil(height / 48)) {
    for (let x = 0; x < width; x += Math.ceil(width / 80)) {
      const i = (y * width + x) * 4;
      const dx = Math.min(width - x - 1, 5),
        dy = Math.min(height - y - 1, 5);
      let edge = 0,
        channel = 0,
        vertical = false;
      for (let c = 0; c < 3; c++) {
        const horizontal = pixels[i + c] - pixels[i + dx * 4 + c];
        const down = pixels[i + c] - pixels[i + dy * width * 4 + c];
        const contrast = Math.abs(horizontal) > Math.abs(down) ? horizontal : down;
        if (Math.abs(contrast) > Math.abs(edge)) {
          edge = contrast;
          channel = c;
          vertical = contrast === down;
        }
      }
      points.push({
        x: bounds.x + ((x + 0.5) * bounds.width) / width,
        y: bounds.y + ((y + 0.5) * bounds.height) / height,
        dx: vertical ? 0 : (dx * bounds.width) / width,
        dy: vertical ? (dy * bounds.height) / height : 0,
        edge,
        channel,
        r: pixels[i + 2],
        g: pixels[i + 1],
        b: pixels[i],
      });
    }
  }
  return { points, bounds };
}

function inspect(
  { points, bounds: window },
  { display: { bounds }, frame: { width, height, pixels, bgra } },
) {
  if (!bounds?.width || !bounds.height || !width || !height || pixels.length !== width * height * 4)
    throw new CaptureUnconfirmed();
  const sx = width / bounds.width,
    sy = height / bounds.height;
  const colors = [];
  let same = 0,
    strong = 0,
    aligned = 0;
  for (const point of points) {
    const x = Math.floor((point.x - bounds.x) * sx),
      y = Math.floor((point.y - bounds.y) * sy);
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    const i = (y * width + x) * 4;
    const r = pixels[i + (bgra ? 2 : 0)],
      g = pixels[i + 1],
      b = pixels[i + (bgra ? 0 : 2)];
    colors.push(r, g, b);
    if (Math.max(Math.abs(point.r - r), Math.abs(point.g - g), Math.abs(point.b - b)) <= 3) same++;
    if (Math.abs(point.edge) < 36) continue;
    const endX = Math.floor((point.x + point.dx - bounds.x) * sx);
    const endY = Math.floor((point.y + point.dy - bounds.y) * sy);
    if (endX < width && endY < height && (endX > x || endY > y)) {
      const c = bgra ? point.channel : 2 - point.channel;
      const delta = pixels[i + c] - pixels[4 * (endY * width + endX) + c];
      strong++;
      // Unrelated texture has both edge directions. Count net same-direction edges.
      if (Math.abs(delta) >= 2) aligned += Math.sign(delta * point.edge);
    }
  }
  const count = colors.length / 3;
  if (
    !count &&
    window.x < bounds.x + bounds.width &&
    window.x + window.width > bounds.x &&
    window.y < bounds.y + bounds.height &&
    window.y + window.height > bounds.y
  )
    throw new CaptureUnconfirmed();
  if (count && (same > count * 0.85 || (strong >= 8 && aligned > strong * 0.45))) return null;
  return colors;
}

function stable(previous, next) {
  if (!previous || previous.length !== next.length) return false;
  let changed = 0;
  for (let i = 0; i < next.length; i++) if (Math.abs(next[i] - previous[i]) > 1) changed++;
  return changed <= next.length * 0.025;
}

function concealForCapture(win, platform = process.platform) {
  let restored = false,
    invalidated = false,
    reference;
  const undo = [];
  const aborted = Promise.withResolvers();
  const abort = () => {
    invalidated = true;
    aborted.resolve(false);
  };
  const hidden = Promise.withResolvers();
  const onHide = () => hidden.resolve(true);
  const assertHidden = () => {
    if (invalidated || win.isDestroyed() || (win.isVisible() && !win.isMinimized?.()))
      throw new CaptureUnconfirmed();
  };
  win.once('hide', onHide);
  win.once('closed', abort);
  win.once('show', abort);
  const timer = setTimeout(abort, 3000);
  async function prepare() {
    const bounds = win.getContentBounds();
    const view = win.webContents;
    if ((!win.isVisible() || win.isMinimized?.()) && view.getBackgroundThrottling?.()) {
      // A tray/minimized renderer may no longer have a drawable surface. Repaint
      // its web contents without mapping the native window or stealing focus.
      view.setBackgroundThrottling(false);
      undo.push(() => view.setBackgroundThrottling(true));
      view.invalidate();
    }
    const image = await view.capturePage(undefined, { stayHidden: true, stayAwake: true });
    if (invalidated || win.isDestroyed()) return false;
    if (undo.length) {
      undo[0]();
      undo.pop();
    }
    const current = win.getContentBounds();
    if (['x', 'y', 'width', 'height'].some((key) => current[key] !== bounds[key])) return false;
    reference = samples(image, bounds);
    if (win.isVisible() && !win.isMinimized?.()) {
      if (platform === 'win32') {
        try {
          if (!win.isContentProtected()) {
            win.setContentProtection(true);
            undo.push(() => win.setContentProtection(false));
          }
          const opacity = win.getOpacity();
          win.setOpacity(0);
          undo.push(() => win.setOpacity(opacity));
        } catch {
          // Keep checking pixels on compositors without native capture exclusion.
        }
      }
      win.hide();
      await hidden.promise;
    }
    assertHidden();
    if (platform === 'linux') await confirmUnmapped(win, assertHidden);
    assertHidden();
    return true;
  }
  const ready = Promise.race([prepare().catch(() => false), aborted.promise]).then((ok) => {
    clearTimeout(timer);
    if (!ok) throw new CaptureUnconfirmed();
  });

  function check(target) {
    assertHidden();
    return inspect(reference, target);
  }
  async function verifiedFrames(read, owner) {
    await ready;
    let previous;
    // A stable old image is still an old image. Require BOTH disappearance
    // of the reference and stability across independent reads of the same source.
    for (let attempt = 0; attempt < 16; attempt++) {
      if (attempt) await delay(20); // throttle rejected reads, never authorize a frame by elapsed time
      assertHidden();
      const batch = await read();
      assertHidden();
      if (!batch.length) return [];
      const current = new Map();
      for (const target of batch) {
        const colors = owner && !owner.check(target) ? null : check(target);
        if (!colors) break;
        current.set(target.display.id, colors);
      }
      if (current.size !== batch.length) previous = undefined;
      else {
        if ([...current].every(([id, colors]) => !colors.length || stable(previous?.get(id), colors)))
          return batch;
        previous = current;
      }
    }
    throw new CaptureUnconfirmed();
  }

  function restore() {
    if (restored) return;
    restored = true;
    reference = undefined;
    clearTimeout(timer);
    abort();
    win.off('show', abort);
    win.off('closed', abort);
    win.off('hide', onHide);
    if (win.isDestroyed()) return;
    for (const reset of undo.reverse()) {
      try {
        reset();
      } catch (error) {
        console.warn('恢复截图窗口状态失败', error.message);
      }
    }
  }
  return { ready, restore, verifiedFrames, assertHidden, check };
}

module.exports = { CaptureUnconfirmed, concealForCapture };
