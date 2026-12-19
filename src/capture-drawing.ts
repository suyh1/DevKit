export type Point = { x: number; y: number };
export type Brush = 'box' | 'ellipse' | 'arrow' | 'ink' | 'text' | 'mosaic' | 'pick' | 'crop';
export type Stroke = { brush: Brush; color: string; weight: number; text: string; points: Point[] };

export function stamp(now = new Date()) {
  const n = (value: number) => String(value).padStart(2, '0');
  return (
    '截图-' +
    now.getFullYear() +
    n(now.getMonth() + 1) +
    n(now.getDate()) +
    '-' +
    n(now.getHours()) +
    n(now.getMinutes()) +
    n(now.getSeconds()) +
    '.png'
  );
}

// Reuse a scratch canvas across frames and gestures. A small annotation on a
// long screenshot should only save and restore the previous preview's pixels.
export function createPreview() {
  const patch = document.createElement('canvas');
  let previous: [number, number, number, number] | undefined;
  let inkBounds: { stroke: Stroke; count: number; left: number; right: number; top: number; bottom: number } | undefined;
  return {
    save(ctx: CanvasRenderingContext2D, stroke: Stroke) {
      const { width, height } = ctx.canvas;
      const { points, weight, brush } = stroke;
      let left = width,
        right = 0,
        top = height,
        bottom = 0;
      const pad = (brush === 'arrow' ? weight * 6 : weight) + 3;
      const existing = brush === 'ink' && inkBounds?.stroke === stroke ? inkBounds : undefined;
      if (existing) ({left, right, top, bottom} = existing);
      for (let index = existing?.count ?? 0; index < points.length; index++) {
        const {x, y} = points[index];
        left = Math.min(left, Math.max(0, x - pad));
        top = Math.min(top, Math.max(0, y - pad));
        right = Math.max(right, Math.min(width, x + pad));
        bottom = Math.max(bottom, Math.min(height, y + pad));
      }
      if (brush === 'ink') inkBounds = { stroke, count: points.length, left, top, right, bottom };
      const w = right - left,
        h = bottom - top;
      // Grow in steps to avoid allocating a new backing store on every move.
      if (patch.width < w) patch.width = Math.min(width, Math.ceil(w / 128) * 128);
      if (patch.height < h) patch.height = Math.min(height, Math.ceil(h / 128) * 128);
      const copy = patch.getContext('2d')!;
      copy.clearRect(0, 0, w, h);
      copy.drawImage(ctx.canvas, left, top, w, h, 0, 0, w, h);
      previous = [left, top, w, h];
    },
    restore(ctx: CanvasRenderingContext2D) {
      if (!previous) return;
      const [x, y, w, h] = previous;
      ctx.clearRect(x, y, w, h);
      ctx.drawImage(patch, 0, 0, w, h, x, y, w, h);
      previous = undefined;
    },
    reset() {
      inkBounds = undefined;
      previous = undefined;
      if (patch.width * patch.height > 4000000) patch.width = patch.height = 0;
    },
  };
}

const mosaicCanvas = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
export function annotationFits(ctx: CanvasRenderingContext2D, p: Point, label: string, weight: number) {
  ctx.save();
  ctx.font = '600 ' + Math.max(16, weight * 6) + 'px system-ui,sans-serif';
  ctx.textBaseline = 'top';
  const metrics = ctx.measureText(label);
  ctx.restore();
  return p.x + Math.max(metrics.width, metrics.actualBoundingBoxRight) <= ctx.canvas.width &&
    p.y + metrics.actualBoundingBoxDescent <= ctx.canvas.height;
}

export function renderStroke(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  const { brush, color, weight, text, points } = stroke;
  const a = points[0],
    b = points.at(-1)!;
  const x = Math.min(a.x, b.x),
    y = Math.min(a.y, b.y),
    w = Math.abs(b.x - a.x),
    h = Math.abs(b.y - a.y);
  ctx.save();
  ctx.lineWidth = weight;
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.beginPath();
  if (brush === 'text') {
    ctx.font = '600 ' + Math.max(16, weight * 6) + 'px system-ui,sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(text, a.x, a.y);
  } else if (brush === 'ellipse') {
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, 2 * Math.PI);
    ctx.stroke();
  } else if (brush === 'box') {
    ctx.strokeRect(x, y, w, h);
  } else if (brush === 'arrow') {
    const angle = Math.atan2(b.y - a.y, b.x - a.x),
      len = Math.min(weight * 5, Math.hypot(w, h) * 0.6);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    for (const side of [-1, 1]) {
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - len * Math.cos(angle + side * 0.5), b.y - len * Math.sin(angle + side * 0.5));
    }
    ctx.stroke();
  } else if (brush === 'ink') {
    ctx.moveTo(a.x, a.y);
    for (const p of points) ctx.lineTo(p.x, p.y);
    ctx.stroke();
  } else if (brush === 'mosaic' && w && h) {
    let small = mosaicCanvas.get(ctx.canvas);
    if (!small) {
      small = document.createElement('canvas');
      mosaicCanvas.set(ctx.canvas, small);
    }
    const width = Math.max(1, Math.floor(w / (weight * 4)));
    const height = Math.max(1, Math.floor(h / (weight * 4)));
    if (small.width !== width) small.width = width;
    if (small.height !== height) small.height = height;
    const target = small.getContext('2d')!;
    target.clearRect(0, 0, width, height);
    target.drawImage(ctx.canvas, x, y, w, h, 0, 0, width, height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, x, y, w, h);
  } else if (brush === 'crop' && w && h) {
    const patch = ctx.getImageData(x, y, w, h);
    ctx.canvas.width = w;
    ctx.canvas.height = h;
    ctx.putImageData(patch, 0, 0);
  }
  ctx.restore();
}

export function createPngCache() {
  let cached: Promise<Blob> | undefined;
  return {
    read(canvas: HTMLCanvasElement) {
      if (cached) return cached;
      const pending = pngOf(canvas);
      cached = pending;
      pending.catch(() => { if (cached === pending) cached = undefined; });
      return pending;
    },
    reset() { cached = undefined; },
  };
}

export function pngOf(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (value) => (value ? resolve(value) : reject(Error('无法生成 PNG，请缩小选区。'))),
      'image/png',
    ),
  );
}
