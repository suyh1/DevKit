// The native addon is desktop-only. Do not enumerate or capture until a user request.
const path = require('node:path');
function loadXcap() {
  const binary = path.join(__dirname, 'xcap.node');
  return require(require('node:fs').existsSync(binary) ? binary : 'node-screenshots');
}

function mapMonitors(displays, monitors, screen) {
  // XCap IDs are OS handles, not Chromium display IDs. Windows uses physical coordinates.
  const unused = new Set(monitors);
  return displays.map((display) => {
    const origin =
      process.platform === 'win32' && screen.dipToScreenPoint
        ? screen.dipToScreenPoint({ x: display.bounds.x, y: display.bounds.y })
        : display.bounds;
    const monitor =
      [...unused].find((m) => Math.abs(m.x() - origin.x) <= 2 && Math.abs(m.y() - origin.y) <= 2) ??
      (monitors.length === 1 && displays.length === 1 ? monitors[0] : null);
    if (!monitor) throw Error('无法匹配显示器');
    unused.delete(monitor);
    return { display, monitor };
  });
}

function windowRects(windows, monitor, width, height) {
  try {
    const sx = width / monitor.width(),
      sy = height / monitor.height();
    const rects = [];
    for (const w of windows) {
      try {
        if (w.isMinimized() || w.pid() === process.pid) continue;
        const x = (w.x() - monitor.x()) * sx,
          y = (w.y() - monitor.y()) * sy;
        const x0 = Math.max(0, x),
          y0 = Math.max(0, y);
        const x1 = Math.min(width, x + w.width() * sx),
          y1 = Math.min(height, y + w.height() * sy);
        if (x1 - x0 > 24 && y1 - y0 > 24) rects.push([x0, y0, x1, y1]);
      } catch {
        /* window closed during enumeration */
      }
    }
    return rects;
  } catch {
    return [];
  }
}

async function grab(monitor) {
  const image = await monitor.captureImage();
  const { width, height } = image;
  if (!width || !height || width * height > 48000000) throw Error('屏幕尺寸超出范围');
  const pixels = image.toRawSync(true);
  if (pixels.byteLength !== width * height * 4) throw Error('截图像素格式不匹配');
  return { width, height, pixels };
}

async function nativeFrames(native, displays, screen, snap) {
  const mapped = mapMonitors(displays, native.Monitor.all(), screen);
  let windows;
  function rectangles(monitor, frame) {
    if (!snap) return [];
    if (!windows) {
      try {
        windows = native.Window.all();
      } catch {
        windows = [];
      }
    }
    return windowRects(windows, monitor, frame.width, frame.height);
  }
  return Promise.all(
    mapped.map(async ({ display, monitor }) => {
      const frame = await grab(monitor);
      return { display, monitor, frame: { ...frame, rects: rectangles(monitor, frame) } };
    }),
  );
}
module.exports = { loadXcap, mapMonitors, nativeFrames, grab };
