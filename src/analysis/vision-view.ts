import type { VisionMode } from './vision-sim';

export const simulations = [
  ['deuteranopia', '绿色盲 · Deuteranopia'],
  ['protanopia', '红色盲 · Protanopia'],
  ['tritanopia', '蓝黄色盲 · Tritanopia'],
  ['achromatopsia', '全色盲 / 灰度打印'],
  ['low-vision', '低视力模糊 · 3 px'],
  ['sunlight', '户外强光 / 低对比度'],
] as const satisfies readonly [VisionMode, string][];

export function simulationMode(value?: string): VisionMode {
  return value === 'heatmap' ? value : (simulations.find(([key]) => key === value)?.[0] ?? 'deuteranopia');
}

export type Dimensions = { width: number; height: number };
export function fitScale(image: Dimensions, space: Dimensions) {
  const max = Math.max(image.width, image.height) <= 256 ? 3 : 1;
  const fraction = Math.min(max, space.width / image.width, space.height / image.height);
  return Math.max(0.0001, Math.floor(fraction * 10000) / 10000);
}

export function boundaryAt(x: number, left: number, width: number) {
  return width ? Math.max(0, Math.min(100, Math.round(((x - left) * 100) / width))) : 50;
}
