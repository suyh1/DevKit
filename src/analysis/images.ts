import type { Opt } from './tabular';
import { transformVisionPixels, type VisionMode } from './vision-sim';
export const imageTools = new Set(['qr-code', 'vision-sim']);
export type ImageReport = { selected?: number; percentage?: string; summary: string; files: { name: string; blob: Blob }[]; text?: string };
export function canvas(w: number, h: number) {
  if (!w || !h || w * h > 24_000_000) throw Error('单幅图片上限为 2400 万像素');
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
function processingCanvas(w: number, h: number) {
  if (typeof document !== 'undefined') return canvas(w, h);
  if (!w || !h || w * h > 24_000_000) throw Error('单幅图片上限为 2400 万像素');
  return new OffscreenCanvas(w, h);
}
function context2d(c: HTMLCanvasElement | OffscreenCanvas) {
  // TypeScript widens the overload when both canvas implementations are present.
  return c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
}
function encode(c: HTMLCanvasElement | OffscreenCanvas, type = 'image/png', quality?: number) {
  if ('convertToBlob' in c) return c.convertToBlob({ type, quality });
  return new Promise<Blob>((resolve, reject) =>
    c.toBlob((b) => b ? resolve(b) : reject(Error('图像编码失败')), type, quality));
}
const isSvg = (file: File) => file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);

export async function exportImageSource(file: File) {
  if (!isSvg(file)) return file;
  return new File([await encode(await load(file))], file.name.replace(/\.svg$/i, '') + '.png', { type: 'image/png' });
}
async function load(file: File) {
  if (file.size > 64 * 1024 * 1024) throw Error('图片不得超过 64 MiB');
  if (isSvg(file)) {
    const url = URL.createObjectURL(file.type === 'image/svg+xml' ? file : new Blob([file], { type: 'image/svg+xml' }));
    try {
      const svg = new Image();
      svg.src = url;
      await svg.decode().catch(() => { throw Error('无法读取 SVG，请检查文件内容和尺寸'); });
      const c = canvas(svg.naturalWidth, svg.naturalHeight);
      c.getContext('2d')!.drawImage(svg, 0, 0);
      return c;
    } finally { URL.revokeObjectURL(url); }
  }
  const img = await createImageBitmap(file).catch(() => { throw Error('无法解码图片，请确认文件格式和内容完整'); });
  try {
    const c = processingCanvas(img.width, img.height);
    context2d(c).drawImage(img, 0, 0);
    return c;
  } finally {
    img.close();
  }
}
export async function imageReport(id: string, file: File, o: Opt): Promise<ImageReport> {
  const source = await load(file),
    w = source.width,
    h = source.height;
  if (id === 'qr-code') {
    const { default: read } = await import('jsqr'),
      pixels = context2d(source).getImageData(0, 0, w, h),
      code = read(pixels.data, w, h);
    if (!code) throw Error('没有识别到二维码，请选择边缘完整的清晰原图');
    return { summary: '已识别二维码', text: code.data, files: [] };
  }
  if (id === 'vision-sim') {
    const mode = (o.mode || 'deuteranopia') as VisionMode;
    const pixels = context2d(source).getImageData(0, 0, w, h);
    const { data, stats, percentage } = transformVisionPixels(pixels.data, w, h, mode);
    const result = processingCanvas(w, h);
    const ctx = context2d(result);
    ctx.putImageData(new ImageData(data, w, h), 0, 0);
    return {
      summary: stats, percentage,
      files: [{ name: `vision-${mode}.png`, blob: await encode(result) }],
    };
  }
  throw Error('此图片操作暂不可用，请在插件管理中检查相应的图片处理插件。');
}
