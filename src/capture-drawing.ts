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
    const small = document.createElement('canvas');
    small.width = Math.max(1, Math.floor(w / (weight * 4)));
    small.height = Math.max(1, Math.floor(h / (weight * 4)));
    small.getContext('2d')!.drawImage(ctx.canvas, x, y, w, h, 0, 0, small.width, small.height);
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

export function pngOf(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((value) => (value ? resolve(value) : reject(Error('无法生成 PNG，请缩小选区。'))), 'image/png'),
  );
}
