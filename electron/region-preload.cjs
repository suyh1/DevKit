const { ipcRenderer } = require('electron');

ipcRenderer.once('region:pin', (_, bytes) => {
  const style = document.createElement('style');
  style.textContent = `
    body{margin:0;background:#192432}
    img{position:fixed;inset:0;width:100%;height:100%;object-fit:contain;-webkit-app-region:drag}
    .active::after{content:"";position:fixed;inset:0;border:2px solid #7edbff;pointer-events:none}
    button{position:fixed;top:0;right:0;width:42px;height:42px;display:grid;place-items:center;
      border:0;background:transparent;cursor:pointer;-webkit-app-region:no-drag}
    button span{display:grid;place-items:center;width:28px;height:28px;font:20px/1 system-ui;
      border-radius:50%;color:white;background:#101929df;border:1px solid #ffffff8c}
    button:hover span,button:focus-visible span{background:#a8333a;outline:2px solid white}
    @media (max-width:180px),(max-height:110px) {
      img{width:calc(100% - 42px);object-fit:scale-down}
    }
  `;
  const image = new Image();
  image.alt = '置顶图片，拖动移动';
  image.onload = image.onerror = () => URL.revokeObjectURL(image.src);
  image.src = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
  const close = document.createElement('button');
  close.append(document.createElement('span'));
  close.firstChild.textContent = '×';
  close.title = '关闭贴图 (Esc)';
  close.setAttribute('aria-label', '关闭贴图');
  close.onclick = () => window.close();
  const highlight = () => document.body.classList.toggle('active', document.hasFocus());
  window.addEventListener('focus', highlight);
  window.addEventListener('blur', highlight);
  document.body.append(style, image, close);
  highlight();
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
    #hint,#dimensions{position:fixed;width:max-content;max-width:85vw;box-sizing:border-box;
      padding:9px 15px;border-radius:10px;background:#102235f5;color:white;text-align:center;
      box-shadow:0 2px 10px #0004;font:500 14px/1.6 system-ui,sans-serif;pointer-events:none}
    #hint{left:50%;transform:translateX(-50%)}
    #hint strong{color:#9ceaff;font-weight:600}
    #dimensions{padding:5px 10px;border-radius:7px;font-variant-numeric:tabular-nums}
    #dimensions.invalid{background:#77242b;border:1px solid #ffbab2}
  `;
  const box = document.createElement('div');
  box.id = 'selection';
  const hint = document.createElement('div');
  hint.id = 'hint';
  hint.setAttribute('role', 'status');
  const instruction = document.createElement('strong');
  const action = document.createElement('span');
  hint.append(instruction, action);
  const dimensions = document.createElement('div');
  dimensions.id = 'dimensions';
  dimensions.setAttribute('role', 'status');
  image.id = 'frame';
  const lens = document.createElement('canvas');
  lens.id = 'lens';
  lens.width = 136;
  lens.height = 120;
  lens.style.cssText =
    'display:none;position:fixed;border:1px solid #fff8;border-radius:10px;pointer-events:none;box-shadow:0 3px 18px #0005';
  const zoom = lens.getContext('2d');
  zoom.imageSmoothingEnabled = false;
  document.body.append(style, image, box, hint, dimensions, lens);

  // Try the nearest free corner first. Clamp to the current display and avoid
  // the other readouts as well as the point the user is currently aiming at.
  function place(element, positions, exclude) {
    const w = element.offsetWidth,
      h = element.offsetHeight;
    let best = Infinity;
    for (const [left, top] of positions(w, h)) {
      const l = Math.max(6, Math.min(innerWidth - w - 6, left));
      const t = Math.max(6, Math.min(innerHeight - h - 6, top));
      const overlap = exclude.reduce((total, rect) => {
        const dx = Math.max(0, Math.min(l + w, rect.right + 7) - Math.max(l, rect.left - 7));
        const dy = Math.max(0, Math.min(t + h, rect.bottom + 7) - Math.max(t, rect.top - 7));
        return total + dx * dy;
      }, 0);
      const score = overlap * 100 + Math.abs(l - left) + Math.abs(t - top);
      if (score < best) {
        element.style.left = l + 'px';
        element.style.top = t + 'px';
        best = score;
        if (score === 0) break;
      }
    }
  }
  function pointerRect() {
    return { left: x - 7, top: y - 7, right: x + 7, bottom: y + 7 };
  }
  function magnify() {
    const u = Math.min(width - 1, Math.floor((x * width) / innerWidth)),
      v = Math.min(height - 1, Math.floor((y * height) / innerHeight));
    const hex = Array.from(rgba.subarray((v * width + u) * 4, (v * width + u) * 4 + 3), (n) =>
      n.toString(16).padStart(2, '0'),
    )
      .join('')
      .toUpperCase();
    lens.style.display = 'block';
    place(
      lens,
      (w, h) => [
        [x + 20, y + 20],
        [x - w - 20, y + 20],
        [x + 20, y - h - 20],
        [x - w - 20, y - h - 20],
      ],
      [hint.getBoundingClientRect(), pointerRect()],
    );
    zoom.fillStyle = '#101c2a';
    zoom.fillRect(0, 0, 136, 120);
    zoom.drawImage(image, u - 8, v - 5, 17, 11, 0, 0, 136, 88);
    zoom.strokeStyle = '#ffffffad';
    zoom.beginPath();
    zoom.moveTo(68.5, 0);
    zoom.lineTo(68.5, 39);
    zoom.moveTo(68.5, 49);
    zoom.lineTo(68.5, 88);
    zoom.moveTo(0, 44.5);
    zoom.lineTo(63, 44.5);
    zoom.moveTo(73, 44.5);
    zoom.lineTo(136, 44.5);
    zoom.stroke();
    zoom.strokeStyle = '#ff3344';
    zoom.strokeRect(64, 40, 8, 8);
    zoom.fillStyle = '#' + hex;
    zoom.fillRect(11, 96, 16, 16);
    zoom.strokeStyle = '#b8c2cd';
    zoom.strokeRect(10.5, 95.5, 17, 17);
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
  function draw(showLens = true, invalid = '') {
    const windowRect = !start && windowAt();
    const px = (n) => Math.round((n * width) / innerWidth);
    const py = (n) => Math.round((n * height) / innerHeight);
    const [a, b] = start || [x, y];
    const [left, top, right, bottom] = windowRect
      ? [
          (windowRect[0] * innerWidth) / width,
          (windowRect[1] * innerHeight) / height,
          (windowRect[2] * innerWidth) / width,
          (windowRect[3] * innerHeight) / height,
        ]
      : [Math.min(x, a), Math.min(y, b), Math.max(x, a), Math.max(y, b)];
    const w = px(right) - px(left);
    const h = py(bottom) - py(top);
    box.classList.toggle('cursor', !start && !windowRect);
    Object.assign(box.style, {
      left: left + 'px',
      top: top + 'px',
      width: right - left + 'px',
      height: bottom - top + 'px',
    });
    instruction.textContent =
      mode === 'scroll'
        ? '避开固定栏，框选滚动区域'
        : start
          ? '框选截图'
          : rects.length
            ? '拖动框选或单击窗口'
            : '拖动框选截图';
    const confirm = start && !invalid ? (pointer == null ? 'Enter 确认' : '松开完成') : '空格开始键盘框选';
    action.textContent = ' · ' + confirm + ' · Esc 或右键取消';
    const hintBelow = y < 90 || (innerHeight - bottom >= top && y < innerHeight - 90);
    hint.style.top = hintBelow ? 'auto' : '18px';
    hint.style.bottom = hintBelow ? '18px' : 'auto';
    if (showLens) magnify();
    dimensions.hidden = !start && !windowRect;
    if (!dimensions.hidden) {
      dimensions.classList.toggle('invalid', !!invalid);
      dimensions.textContent = w + ' × ' + h + ' 像素' + invalid;
      place(
        dimensions,
        (dw, dh) => [
          [left, top - dh - 10],
          [left, bottom + 10],
          [right - dw, top - dh - 10],
          [right - dw, bottom + 10],
          [right + 10, top],
          [left - dw - 10, top],
          [left + 10, top + 10],
          [right - dw - 10, top + 10],
          [left + 10, bottom - dh - 10],
          [right - dw - 10, bottom - dh - 10],
          [left, y + lens.height + 38],
          [left, y - lens.height - dh - 38],
        ],
        [hint.getBoundingClientRect(), pointerRect(), lens.getBoundingClientRect()],
      );
    }
    return [px(left), py(top), w, h];
  }
  async function submit() {
    const [sx, sy, w, h] = draw();
    if (mode === 'scroll' && (w < 48 || h < 64 || w * h > 32000000 || h > 30000)) {
      draw(true, w < 48 || h < 64 ? ' · 请重选至少 48 × 64 像素' : ' · 请缩小至 3200 万像素、3 万像素高以内');
      start = undefined;
      return;
    }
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
      if (mode === 'scroll') return startScroll(canvas, [sx, sy, w, h]);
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
    style.textContent = `
      body{background:#142436;color:white;margin:0;font:14px/1.5 system-ui;overflow:hidden;
        display:grid;height:100vh;grid-template-rows:18px minmax(0,1fr) auto}
      #handle{display:grid;place-items:center;-webkit-app-region:drag}
      #handle::before{content:"";width:48px;height:4px;border-radius:6px;background:#a4b5c9}
      main{overflow:auto;padding:0 14px;text-align:center;overflow-wrap:anywhere}
      strong{font-variant-numeric:tabular-nums}
      #guidance{color:#d1dfef;margin-top:3px}
      #guidance.error{color:#ffb7aa}
      footer{display:flex;justify-content:center;flex-wrap:wrap;gap:8px;padding:10px 8px}
      button{padding:6px 14px;border:0;border-radius:7px;background:#e9f6ff;color:#15314f;font:inherit;cursor:pointer}
      button:first-of-type{background:#75edda;font-weight:600}
      button:disabled{opacity:.5;cursor:wait}
      button:focus-visible{outline:2px solid white;outline-offset:2px}
    `;
    const handle = document.createElement('div');
    handle.id = 'handle';
    handle.title = '拖动移动';
    const summary = document.createElement('main');
    const content = document.createElement('div');
    const size = document.createElement('strong');
    const status = document.createElement('div');
    status.id = 'guidance';
    content.setAttribute('role', 'status');
    content.setAttribute('aria-atomic', 'true');
    content.append(size, status);
    summary.append(content);
    const footer = document.createElement('footer');
    document.body.append(handle, summary, footer);
    const updateSize = () => {
      size.textContent = '已拼接 ' + first.width + ' × ' + totalHeight + ' 像素';
    };
    updateSize();
    status.textContent = '向下滚动，保留至少 1/4 重叠，再截下一段';
    function button(text, action) {
      const control = document.createElement('button');
      control.textContent = text;
      control.onclick = (e) => {
        if (e.isTrusted) action();
      };
      footer.append(control);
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
      status.classList.toggle('error', !!part.error);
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
      updateSize();
      status.textContent = '继续向下滚动，保留至少 1/4 重叠，或完成截图';
    });
    ipcRenderer.send('region:scroll', rect);
    let lastHeight = 0;
    const observer = new ResizeObserver(() => {
      const height = Math.ceil(
        handle.offsetHeight + content.getBoundingClientRect().height + footer.offsetHeight + 2,
      );
      if (lastHeight === height) return;
      lastHeight = height;
      ipcRenderer.send('region:toolbar-height', height);
    });
    observer.observe(content);
    observer.observe(footer);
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
    });
  };
  document.onpointercancel = () => finish(null);
  document.onpointerup = (event) => {
    if (!event.isTrusted || event.pointerId !== pointer || event.button !== 0) return;
    cancelAnimationFrame(animation);
    animation = 0;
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
  };
  draw(false);
  ipcRenderer.send('region:ready');
});
