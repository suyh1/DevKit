const { ipcRenderer } = require('electron');

ipcRenderer.once('region:frame', async (_, bytes) => {
  const finish = (data) => ipcRenderer.send('region:done', data);
  const image = new Image();
  image.src = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
  try {
    await image.decode();
  } catch {
    finish(false);
    return;
  } finally {
    URL.revokeObjectURL(image.src);
  }
  const style = document.createElement('style');
  style.textContent = `
    html,body{height:100%;margin:0;overflow:hidden;cursor:crosshair;user-select:none;touch-action:none}
    img{display:block;position:fixed;inset:0;width:100%;height:100%;pointer-events:none}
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
  document.body.append(style, image, box, hint);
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
    Object.assign(box.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
    const px = (n) => Math.round((n * image.naturalWidth) / innerWidth);
    const py = (n) => Math.round((n * image.naturalHeight) / innerHeight);
    const w = px(left + width) - px(left),
      h = py(top + height) - py(top);
    hint.style.top = start && top < 90 ? 'auto' : '18px';
    hint.style.bottom = start && top < 90 ? '18px' : 'auto';
    hint.textContent = start
      ? w + ' × ' + h + ' 像素 · ' + (pointer == null ? 'Enter 确认' : '松开完成') + ' · Esc 取消'
      : '拖动框选截图 · 方向键移动，空格开始 · Esc 取消';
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
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      finish(new Uint8Array(await blob.arrayBuffer()));
    } catch {
      finish(false);
    }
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
  document.onpointermove = (event) => {
    if (event.isTrusted && event.pointerId === pointer) {
      move(event);
      draw();
    }
  };
  document.onpointercancel = () => finish(null);
  document.onpointerup = (event) => {
    if (!event.isTrusted || event.pointerId !== pointer || event.button !== 0) return;
    move(event);
    pointer = undefined;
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
  draw();
  ipcRenderer.send('region:ready');
});
