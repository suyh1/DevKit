// Only a trusted selection window can request another segment. There is no polling.
const { Worker, workerData, parentPort, isMainThread } = require('node:worker_threads');
const { concealForCapture, CaptureUnconfirmed } = require('./capture-visibility.cjs');
const { grab } = require('./xcap.cjs');
function crop(frame, [x, y, w, h]) {
  if (
    ![x, y, w, h].every(Number.isSafeInteger) ||
    x < 0 ||
    y < 0 ||
    w < 1 ||
    h < 1 ||
    x + w > frame.width ||
    y + h > frame.height
  )
    throw Error('区域超出屏幕');
  const result = Buffer.allocUnsafeSlow(w * h * 4);
  for (let i = 0; i < h; i++) {
    const pos = ((y + i) * frame.width + x) * 4;
    result.set(frame.pixels.subarray(pos, pos + w * 4), i * w * 4);
  }
  return result;
}
// Find the vertical shift by comparing a sparse grid, then reject weak/ambiguous matches.
function shift(previous, next, w, h) {
  const min = Math.max(12, Math.ceil(h / 6));
  let best = Infinity,
    second = Infinity,
    offset = 0;
  const stepX = Math.max(1, Math.floor(w / 53));
  const columns = Math.ceil((w - 1) / stepX);
  offsets: for (let d = 0; d <= h - min; d++) {
    const stepY = Math.max(1, Math.floor((h - d) / 38));
    const count = columns * Math.ceil((h - d - 1) / stepY) * 3;
    // Remaining differences can only increase. Stop as soon as this offset
    // cannot be a valid match or even make a valid match ambiguous.
    const limit = Math.ceil((Math.min(best, 7) + 0.15) * count);
    let diff = 0;
    for (let y = 1; y < h - d; y += stepY) {
      for (let x = 1; x < w; x += stepX) {
        const i = (y * w + x) * 4,
          j = i + d * w * 4;
        diff +=
          Math.abs(next[i] - previous[j]) +
          Math.abs(next[i + 1] - previous[j + 1]) +
          Math.abs(next[i + 2] - previous[j + 2]);
      }
      if (diff > limit) continue offsets;
    }
    const score = diff / count;
    if (score < best) {
      second = best;
      best = score;
      offset = d;
    } else if (score < second) second = score;
  }
  return best < 7 && second > best + 0.15 ? offset : 0;
}
// The worker owns exactly one previous crop. Transfer isolated buffers, never
// the pool backing a Buffer or an entire screen to the selection renderer.
if (!isMainThread && workerData?.scroll) {
  let { previous, width, height } = workerData;
  workerData.previous = null;
  let total = height;
  parentPort.on('message', (next) => {
    const dy = shift(previous, next, width, height);
    if (!dy) return parentPort.postMessage({ error: '未匹配到重叠部分，请少滚动一些再试。' });
    if (total + dy > 30000 || (total + dy) * width > 32000000)
      return parentPort.postMessage({ error: '图片已达上限，请先完成这一张。' });
    total += dy;
    previous = next;
    const pixels = next.slice((height - dy) * width * 4);
    parentPort.postMessage({ pixels, height: dy }, [pixels.buffer]);
  });
}

function matcher(previous, width, height, fail) {
  const worker = new Worker(__filename, {
    workerData: { scroll: true, previous, width, height },
    transferList: [previous.buffer],
  });
  let outstanding;
  worker.on('message', (part) => {
    outstanding?.resolve(part);
    outstanding = null;
  });
  worker.on('error', fail);
  worker.once('exit', (code) => {
    outstanding?.resolve(null);
    if (code) fail();
  });
  return {
    append(next) {
      outstanding = Promise.withResolvers();
      worker.postMessage(next, [next.buffer]);
      return outstanding.promise;
    },
    dispose() {
      void worker.terminate();
    },
  };
}

function scrolling(overlay, chooseMonitor, target, done, closed, refresh, ownerVisibility) {
  const view = overlay.webContents;
  let box,
    worker,
    visibility,
    pending = false;
  const fail = () => {
    if (!closed()) done.reject(Error('无法打开滚动截图，请重试。'));
  };
  overlay.once('closed', () => {
    target.frame = null;
    visibility?.restore();
    worker?.dispose();
  });
  view.ipc.once('region:scroll', (event, rect) => {
    if (closed() || event.senderFrame !== view.mainFrame) return;
    try {
      const [, , w, h] = rect;
      if (w < 48 || h < 64 || w * h > 32000000 || h > 30000) return fail();
      worker = matcher(crop(target.frame, rect), w, h, fail);
      box = rect;
      target.frame = null;
      chooseMonitor(overlay);
      const { x, y, width } = target.display.bounds;
      overlay.setBounds({
        x: x + Math.max(0, width - 400),
        y: y + 6,
        width: Math.min(396, width),
        height: 120,
      });
      overlay.show();
      refresh();
    } catch {
      fail();
    }
  });
  // Only the isolated toolbar can request bounded height changes. It cannot
  // choose a display, a width, a capture rectangle or move the selection.
  view.ipc.on('region:toolbar-height', (event, requested) => {
    if (!box || pending || closed() || event.senderFrame !== view.mainFrame || !Number.isSafeInteger(requested))
      return;
    const bounds = overlay.getBounds();
    const screen = target.display.bounds;
    const height = Math.min(288, screen.height - 6, Math.max(112, requested));
    if (bounds.height === height || height <= 0) return;
    const y = Math.max(screen.y, Math.min(bounds.y, screen.y + screen.height - height));
    overlay.setBounds({ ...bounds, y, height });
  });
  view.ipc.on('region:next', async (event) => {
    if (!box || pending || closed() || event.senderFrame !== view.mainFrame) return;
    pending = true;
    refresh();
    try {
      visibility = concealForCapture(overlay);
      const [batch] = await visibility.verifiedFrames(async () => {
        ownerVisibility.assertHidden();
        return [{ display: target.display, frame: await grab(target.monitor) }];
      }, ownerVisibility);
      if (closed()) return;
      const part = await worker.append(crop(batch.frame, box));
      if (!closed() && part) view.send('region:segment', part);
    } catch (error) {
      if (!closed())
        view.send('region:segment', {
          error:
            error instanceof CaptureUnconfirmed ? '未确认窗口已隐藏，请重试或完成。' : '取屏失败，请重试或完成。',
        });
    } finally {
      visibility?.restore();
      pending = false;
      if (!closed()) overlay.showInactive();
    }
  });
}
module.exports = { crop, shift, scrolling };
