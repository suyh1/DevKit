// Only a trusted selection window can request another segment. There is no polling.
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
  const result = Buffer.allocUnsafe(w * h * 4);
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
  for (let d = 0; d <= h - min; d++) {
    let diff = 0,
      count = 0;
    for (let y = 1; y < h - d; y += Math.max(1, Math.floor((h - d) / 38))) {
      for (let x = 1; x < w; x += Math.max(1, Math.floor(w / 53))) {
        const i = (y * w + x) * 4,
          j = i + d * w * 4;
        diff +=
          Math.abs(next[i] - previous[j]) +
          Math.abs(next[i + 1] - previous[j + 1]) +
          Math.abs(next[i + 2] - previous[j + 2]);
        count += 3;
      }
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
function scrolling(overlay, windows, target, done, closed, refresh, concealForCapture) {
  const view = overlay.webContents;
  let box,
    last,
    height,
    pending = false;
  view.ipc.once('region:scroll', (event, rect) => {
    if (closed() || event.senderFrame !== view.mainFrame) return;
    try {
      last = crop(target.frame, rect);
      box = rect;
      height = rect[3];
      for (const win of windows) win.hide();
      const { x, y, width } = target.display.bounds;
      overlay.setBounds({ x: x + Math.max(0, width - 400), y: y + 6, width: Math.min(396, width), height: 92 });
      overlay.show();
      refresh();
    } catch {
      done.reject(Error('无法打开滚动截图，请重试。'));
    }
  });
  view.ipc.on('region:next', async (event) => {
    if (!box || pending || closed() || event.senderFrame !== view.mainFrame) return;
    pending = true;
    refresh();
    const [, , w, h] = box;
    let visibility;
    try {
      visibility = concealForCapture(overlay, 65);
      await visibility.ready;
      if (closed()) return;
      const frame = await grab(target.monitor);
      if (closed()) return;
      const next = crop(frame, box),
        dy = shift(last, next, w, h);
      if (!dy) throw Error('未匹配到重叠部分，请少滚动一些再试。');
      if (height + dy > 30000 || (height + dy) * w > 32000000) throw Error('图片已达上限，请先完成这一张。');
      last = next;
      height += dy;
      view.send('region:segment', { pixels: next.subarray((h - dy) * w * 4), height: dy });
    } catch (error) {
      if (!closed())
        view.send('region:segment', {
          error:
            error.message.startsWith('未匹配') || error.message.startsWith('图片')
              ? error.message
              : '取屏失败，请重试或完成。',
        });
    } finally {
      visibility?.restore();
      pending = false;
      if (!closed()) overlay.showInactive();
    }
  });
}
module.exports = { crop, shift, scrolling };
