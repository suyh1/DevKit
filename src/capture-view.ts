import type { Brush, Point, Stroke } from './capture-drawing';
import { fitScale, type Dimensions } from './analysis/vision-view';

export const brushNames: Record<Brush, string> = {
  arrow: '箭头',
  box: '矩形',
  ellipse: '椭圆',
  ink: '画笔',
  text: '文字',
  mosaic: '马赛克',
  crop: '裁剪',
  pick: '取色',
};

export function fittedCapture(size: Dimensions, space: Dimensions) {
  // Scrolling screenshots stay legible at fit-to-width and pan vertically.
  return fitScale(size, size.height > size.width * 2.5 ? { ...space, height: size.height } : space);
}

export function physicalPoint(viewport: Dimensions, size: Dimensions, x: number, y: number): Point {
  const clamp = (value: number, extent: number, limit: number) =>
    extent > 0 ? Math.max(0, Math.min(limit, Math.round((value * limit) / extent))) : 0;
  return { x: clamp(x, viewport.width, size.width), y: clamp(y, viewport.height, size.height) };
}

export function strokeLabel(item: Stroke) {
  if (item.brush === 'text') return item.text;
  if (item.brush === 'crop' || item.brush === 'mosaic' || item.brush === 'box' || item.brush === 'ellipse') {
    const a = item.points[0],
      b = item.points.at(-1)!;
    return brushNames[item.brush] + ' · ' + Math.abs(a.x - b.x) + ' × ' + Math.abs(a.y - b.y) + ' px';
  }
  return brushNames[item.brush] + ' · ' + item.weight + ' px';
}
