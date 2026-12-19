const { ipcRenderer } = require('electron');

ipcRenderer.once('region:pin', (_, bytes) => {
  const image = new Image();
  image.style.cssText =
    'position:fixed;inset:0;width:100%;height:100%;object-fit:contain;-webkit-app-region:drag';
  image.src = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
  const close = document.createElement('button');
  close.textContent = '×';
  close.title = '关闭贴图 (Esc)';
  close.setAttribute('aria-label', '关闭贴图');
  close.style.cssText =
    'position:fixed;top:6px;right:6px;border:0;border-radius:50%;background:#101929b3;color:white;font-size:20px;width:30px;height:30px;cursor:pointer;-webkit-app-region:no-drag';
  close.onclick = () => window.close();
  document.body.append(image, close);
});
ipcRenderer.once('region:frame', async (_, { width, height, pixels, bgra, rects, mode }) => {
  const finish = (data) => ipcRenderer.send('region:done', data);
  const image = document.createElement('canvas');
  image.width = width;
  image.height = height;
  let rgba = new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  try {
    if (bgra)
      for (let i = 0; i < rgba.length; i += 4) {
        const value = rgba[i];
        rgba[i] = rgba[i + 2];
        rgba[i + 2] = value;
      }
    image.getContext('2d').putImageData(new ImageData(rgba, width, height), 0, 0);
  } catch {
    finish(false);
    return;
  }
  const style = document.createElement('style');
  style.textContent = `
    html,body{height:100%;margin:0;overflow:hidden;cursor:crosshair;user-select:none;touch-action:none}
    #frame{display:block;position:fixed;inset:0;width:100%;height:100%;pointer-events:none}
    #selection{position:fixed;outline:2px solid #45d7ff;box-shadow:0 0 0 200vmax #07162c77;pointer-events:none}
    #selection.cursor{transform:translate(-50%,-50%);border-radius:50%;padding:4px;background:#fff}
    #hint{position:fixed;top:18px;left:50%;transform:translateX(-50%);width:max-content;max-width:85vw;
      padding:9px 15px;border-radius:10px;background:#102235f5;color:white;text-align:center;
      box-shadow:0 2px 10px #0004;font:500 14px/1.6 system-ui,sans-serif;pointer-events:none}
  `;
  const box = document.createElement('div');
  box.id = 'selection';
  const hint = document.createElement('div');
  hint.id = 'hint';
  hint.setAttribute('role', 'status');
  image.id = 'frame';
  const lens = document.createElement('canvas');
  lens.width = 136;
  lens.height = 120;
  lens.style.cssText =
    'display:none;position:fixed;border:1px solid #fff8;border-radius:10px;pointer-events:none;box-shadow:0 3px 18px #0005';
  const zoom = lens.getContext('2d');
  zoom.imageSmoothingEnabled = false;
  document.body.append(style, image, box, hint, lens);
  function magnify() {
    const u = Math.min(width - 1, Math.floor((x * width) / innerWidth)),
      v = Math.min(height - 1, Math.floor((y * height) / innerHeight));
    const hex = Array.from(rgba.subarray((v * width + u) * 4, (v * width + u) * 4 + 3), (n) =>
      n.toString(16).padStart(2, '0'),
    )
      .join('')
      .toUpperCase();
    Object.assign(lens.style, {
      display: 'block',
      left: (x + 165 < innerWidth ? x + 20 : x - 157) + 'px',
      top: (y + 150 < innerHeight ? y + 20 : y - 140) + 'px',
    });
    zoom.fillStyle = '#101c2a';
    zoom.fillRect(0, 0, 136, 120);
    zoom.drawImage(image, u - 8, v - 5, 17, 11, 0, 0, 136, 88);
    zoom.strokeStyle = '#ff3344';
    zoom.strokeRect(64, 40, 8, 8);
    zoom.fillStyle = '#' + hex;
    zoom.fillRect(11, 96, 16, 16);
    zoom.font = '14px monospace';
    zoom.fillStyle = 'white';
    zoom.fillText('#' + hex, 37, 109);
  }
  function windowAt() {
    const u = (x * width) / innerWidth,
      v = (y * height) / innerHeight;
    return rects.find(([l, t, r, b]) => l <= u && t <= v && u < r && v < b);
  }
  let start,
    pointer,
    saving = false;
  let x = Math.floor(innerWidth / 2),
    y = Math.floor(innerHeight / 2);
  function draw() {
    const [a, b] = start || [x, y];
    const left = Math.min(x, a),
      top = Math.min(y, b);
    const width = Math.abs(x - a),
      height = Math.abs(y - b);
    box.classList.toggle('cursor', !start);
    Object.assign(box.style, {
      left: left + 'px',
      top: top + 'px',
      width: width + 'px',
      height: height + 'px',
    });
    const px = (n) => Math.round((n * image.width) / innerWidth);
    const py = (n) => Math.round((n * image.height) / innerHeight);
    const w = px(left + width) - px(left),
      h = py(top + height) - py(top);
    hint.style.top = start && top < 90 ? 'auto' : '18px';
    hint.style.bottom = start && top < 90 ? '18px' : 'auto';
    hint.textContent = start
      ? w + ' × ' + h + ' 像素 · ' + (pointer == null ? 'Enter 确认' : '松开完成') + ' · Esc 取消'
      : (mode === 'scroll'
          ? '框选滚动区域，避开固定栏'
          : rects.length
            ? '拖动框选或单击窗口'
            : '拖动框选截图') + ' · 空格开始键盘框选 · Esc 取消';
    return [px(left), py(top), w, h];
  }
  async function submit() {
    const [sx, sy, w, h] = draw();
    if (!w || !h) {
      start = undefined;
      draw();
      return;
    }
    if (saving) return;
    saving = true;
    try {
      const canvas = new OffscreenCanvas(w, h);
      canvas.getContext('2d').drawImage(image, sx, sy, w, h, 0, 0, w, h);
      if (mode === 'scroll') {
        if (w < 48 || h < 64 || w * h > 32000000 || h > 30000) {
          saving = false;
          start = undefined;
          hint.textContent = '请重新框选，至少 48 × 64 像素，最多 3200 万像素';
          return;
        }
        return startScroll(canvas, [sx, sy, w, h]);
      }
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      finish(new Uint8Array(await blob.arrayBuffer()));
    } catch {
      finish(false);
    }
  }
  function startScroll(first, rect) {
    const chunks = [];
    let totalHeight = first.height;
    image.width = image.height = 0;
    rgba = null;
    document.onpointermove = document.onpointerdown = document.onpointerup = null;
    document.oncontextmenu = null;
    document.body.replaceChildren(style);
    style.textContent =
      'body{background:#142436;color:white;margin:0;padding:9px;text-align:center;font:13px system-ui;-webkit-app-region:drag}button{margin:7px 4px;padding:5px 13px;border:none;border-radius:6px;background:#e9f6ff;color:#15314f;font:inherit;-webkit-app-region:no-drag}button:first-of-type{background:#75edda}button:disabled{opacity:.5}';
    const status = document.createElement('div');
    status.textContent = '向下滚动，保留至少 1/4 重叠，再截下一段';
    document.body.append(status);
    function button(text, action) {
      const control = document.createElement('button');
      control.textContent = text;
      control.onclick = (e) => {
        if (e.isTrusted) action();
      };
      document.body.append(control);
      return control;
    }
    const next = button('截下一段', () => {
      next.disabled = ok.disabled = true;
      ipcRenderer.send('region:next');
    });
    const ok = button('完成', async () => {
      next.disabled = ok.disabled = true;
      try {
        // Keep each new row once. Composite only when exporting the finished PNG.
        const combined = chunks.length ? new OffscreenCanvas(first.width, totalHeight) : first;
        if (chunks.length) {
          const ctx = combined.getContext('2d');
          ctx.drawImage(first, 0, 0);
          let y = first.height;
          first.width = first.height = 0;
          for (const chunk of chunks) {
            ctx.putImageData(chunk, 0, y);
            y += chunk.height;
          }
          chunks.length = 0;
        }
        const blob = await combined.convertToBlob({ type: 'image/png' });
        finish(new Uint8Array(await blob.arrayBuffer()));
      } catch {
        finish(false);
      }
    });
    button('取消', () => finish(null));
    ipcRenderer.on('region:segment', (_, part) => {
      next.disabled = ok.disabled = false;
      if (part.error) {
        status.textContent = part.error;
        return;
      }
      const bytes = part.pixels;
      chunks.push(
        new ImageData(
          new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.byteLength),
          first.width,
          part.height,
        ),
      );
      totalHeight += part.height;
      status.textContent = '已拼接 ' + first.width + ' × ' + totalHeight + ' 像素，继续向下滚动或完成';
    });
    ipcRenderer.send('region:scroll', rect);
  }
  function move(event) {
    x = Math.max(0, Math.min(innerWidth, event.clientX));
    y = Math.max(0, Math.min(innerHeight, event.clientY));
  }
  document.oncontextmenu = (event) => {
    event.preventDefault();
    finish(null);
  };
  document.onpointerdown = (event) => {
    if (!event.isTrusted || !event.isPrimary || event.button !== 0 || saving) return;
    move(event);
    pointer = event.pointerId;
    document.body.setPointerCapture(pointer);
    start = [x, y];
    draw();
  };
  let animation = 0;
  document.onpointermove = (event) => {
    if (!event.isTrusted || saving) return;
    if (event.pointerId !== pointer && (pointer != null || start)) return;
    move(event);
    if (animation) return;
    animation = requestAnimationFrame(() => {
      animation = 0;
      if (saving) return;
      draw();
      magnify();
      if (pointer != null || start) return;
      const rect = windowAt();
      if (rect) {
        const [l, t, r, b] = rect;
        box.classList.remove('cursor');
        Object.assign(box.style, {
          left: (l * innerWidth) / width + 'px',
          top: (t * innerHeight) / height + 'px',
          width: ((r - l) * innerWidth) / width + 'px',
          height: ((b - t) * innerHeight) / height + 'px',
        });
      }
    });
  };
  document.onpointercancel = () => finish(null);
  document.onpointerup = (event) => {
    if (!event.isTrusted || event.pointerId !== pointer || event.button !== 0) return;
    move(event);
    pointer = undefined;
    if (start && x === start[0] && y === start[1]) {
      const rect = windowAt();
      if (rect) {
        start = [(rect[0] * innerWidth) / width, (rect[1] * innerHeight) / height];
        x = (rect[2] * innerWidth) / width;
        y = (rect[3] * innerHeight) / height;
      }
    }
    void submit();
  };
  document.onkeydown = (event) => {
    if (!event.isTrusted || pointer != null || saving) return;
    const step = event.shiftKey ? 10 : 1;
    if (event.key === ' ' && !event.repeat) start = [x, y];
    else if (event.key === 'Enter' && start) return void submit();
    else if (event.key === 'ArrowLeft') x = Math.max(0, x - step);
    else if (event.key === 'ArrowRight') x = Math.min(innerWidth, x + step);
    else if (event.key === 'ArrowUp') y = Math.max(0, y - step);
    else if (event.key === 'ArrowDown') y = Math.min(innerHeight, y + step);
    else return;
    draw();
    magnify();
  };
  draw();
  ipcRenderer.send('region:ready');
});
