import { clamp, colorFormats, fromHsl, hexColor, parseColor, toHsl, type Color } from '../colors';

export function readColor(value: string) {
  try {
    return { color: parseColor(value) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : '请输入有效颜色。' };
  }
}

export function randomColor() {
  const [r, g, b] = crypto.getRandomValues(new Uint8Array(3));
  return hexColor({ r, g, b, a: 1 });
}

export function editableColor(color: Color) {
  return color.a < 1 ? colorFormats(color).RGB : hexColor(color);
}

export type HSV = { h: number; s: number; v: number };

export function toHsv(color: Color): HSV {
  const high = Math.max(color.r, color.g, color.b);
  const low = Math.min(color.r, color.g, color.b);
  return { h: toHsl(color).h, s: high ? (high - low) / high : 0, v: high / 255 };
}

export function fromHsv({ h, s, v }: HSV, alpha = 1) {
  const light = v * (1 - s / 2);
  const sat = light === 0 || light === 1 ? 0 : (v - light) / Math.min(light, 1 - light);
  return fromHsl(h, clamp(sat), light, alpha);
}

export function restoreFavorites(current: string[], removed: string[]) {
  const unique = [...new Set([...current, ...removed])];
  return { colors: unique.slice(0, 40), skipped: Math.max(0, unique.length - 40) };
}

export const sampleColors = [
  '#1A3549',
  '#147D64',
  '#38B59F',
  '#83DBB3',
  '#FFE395',
  '#FF966C',
  '#DA5D76',
  '#794B77',
];

export function samplePoint(size: { width: number; height: number }, x: number, y: number) {
  return { x: clamp(Math.floor(x), 0, size.width - 1), y: clamp(Math.floor(y), 0, size.height - 1) };
}

export type Stop = { id: string; value: string; position: number };
export function mirrorStops(stops: Stop[]) {
  return [...stops].reverse().map((stop) => ({ ...stop, position: Number((100 - stop.position).toFixed(2)) }));
}
export function moveStop(stops: Stop[], id: string, position: number) {
  if (!Number.isFinite(position)) return stops;
  return stops.map((stop, i) =>
    stop.id !== id
      ? stop
      : {
          ...stop,
          position: Number(clamp(position, stops[i - 1]?.position ?? 0, stops[i + 1]?.position ?? 100).toFixed(2)),
        },
  );
}
