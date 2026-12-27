export type Bezier = [number, number, number, number];
export type ShadowLayer = {
  id: string;
  inset: boolean;
  x: number;
  y: number;
  blur: number;
  spread: number;
  color: string;
  alpha: number;
};

export const easingPresets: { name: string; points: Bezier; duration: number }[] = [
  { name: '标准缓出', points: [0.22, 0.82, 0.23, 1], duration: 320 },
  { name: '平滑进出', points: [0.4, 0, 0.2, 1], duration: 280 },
  { name: '弹性过冲', points: [0.34, 1.45, 0.64, 1], duration: 420 },
  { name: '快启慢停', points: [0.16, 1, 0.3, 1], duration: 360 },
  { name: '锐利切入', points: [0.7, 0, 0.84, 0], duration: 220 },
  { name: '匀速线性', points: [0, 0, 1, 1], duration: 400 },
];

export const shadowPresets: { name: string; layers: Omit<ShadowLayer, 'id'>[] }[] = [
  {
    name: '柔和浮层',
    layers: [
      { inset: false, x: 0, y: 2, blur: 6, spread: -1, color: '#0f172a', alpha: 0.08 },
      { inset: false, x: 0, y: 12, blur: 28, spread: -4, color: '#0f172a', alpha: 0.14 },
    ],
  },
  {
    name: '多层拟态',
    layers: [
      { inset: false, x: 0, y: 1, blur: 2, spread: 0, color: '#0f172a', alpha: 0.06 },
      { inset: false, x: 0, y: 6, blur: 14, spread: -2, color: '#0f172a', alpha: 0.1 },
      { inset: false, x: 0, y: 20, blur: 40, spread: -8, color: '#0f172a', alpha: 0.16 },
    ],
  },
  {
    name: '玻璃内描边',
    layers: [
      { inset: true, x: 0, y: 1, blur: 0, spread: 0, color: '#ffffff', alpha: 0.65 },
      { inset: false, x: 0, y: 14, blur: 32, spread: -6, color: '#0f172a', alpha: 0.18 },
    ],
  },
  {
    name: '新野兽派硬影',
    layers: [{ inset: false, x: 5, y: 5, blur: 0, spread: 0, color: '#111827', alpha: 0.92 }],
  },
  {
    name: '四层外阴影',
    layers: [
      { inset: false, x: 0, y: 1, blur: 2, spread: 0, color: '#0f284c', alpha: 0.18 },
      { inset: false, x: 0, y: 4, blur: 10, spread: -2, color: '#0f284c', alpha: 0.12 },
      { inset: false, x: 0, y: 12, blur: 24, spread: -4, color: '#0f284c', alpha: 0.1 },
      { inset: false, x: 0, y: 30, blur: 56, spread: -8, color: '#0f284c', alpha: 0.14 },
    ],
  },
];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const r = Number.parseInt(full.slice(0, 2), 16) || 0;
  const g = Number.parseInt(full.slice(2, 4), 16) || 0;
  const b = Number.parseInt(full.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${Number(alpha.toFixed(2))})`;
}

export const maxLayers = 8;
export function shadowParts(layers: ShadowLayer[]) {
  return layers.map(
    (l) => `${l.inset ? 'inset ' : ''}${l.x}px ${l.y}px ${l.blur}px ${l.spread}px ${hexToRgba(l.color, l.alpha)}`,
  );
}
export function formatShadowCss(layers: ShadowLayer[]): string {
  if (!layers.length) return 'box-shadow: none;';
  const parts = shadowParts(layers);
  return `box-shadow:\n  ${parts.join(',\n  ')};`;
}

export function formatMotionCss(p: Bezier, duration: number): string {
  const fn = `cubic-bezier(${p.map((v) => Number(v.toFixed(2))).join(', ')})`;
  return [
    `--ease-custom: ${fn};`,
    `transition: transform ${duration}ms var(--ease-custom), opacity ${duration}ms var(--ease-custom);`,
  ].join('\n');
}

export const layerFields = [
  { key: 'x', title: 'X', min: -40, max: 40 },
  { key: 'y', title: 'Y', min: -40, max: 60 },
  { key: 'blur', title: '模糊', min: 0, max: 80 },
  { key: 'spread', title: '扩展', min: -24, max: 32 },
] as const;

export function readPoints(input?: string): Bezier {
  const values = input?.split(',').map(Number);
  return values?.length === 4 &&
    values.every(
      (value, index) =>
        Number.isFinite(value) && (index % 2 === 0 ? value >= 0 && value <= 1 : value >= -4 && value <= 5),
    )
    ? (values as Bezier)
    : easingPresets[0].points;
}

export function presetLayers(index: number): ShadowLayer[] {
  return shadowPresets[index].layers.map((layer, i) => ({ ...layer, id: 'layer-' + i }));
}
export function readLayers(input?: string): ShadowLayer[] {
  try {
    const list = JSON.parse(input || 'null');
    if (Array.isArray(list))
      return list
        .slice(0, maxLayers)
        .filter(
          (layer) =>
            layer &&
            typeof layer.id === 'string' &&
            typeof layer.inset === 'boolean' &&
            /^#[a-f0-9]{6}$/i.test(layer.color) &&
            [layer.x, layer.y, layer.blur, layer.spread, layer.alpha].every(Number.isFinite),
        );
  } catch {
    /* No settings in older workspaces. */
  }
  return presetLayers(0);
}

export function shadowPreset(layers: ShadowLayer[]) {
  return shadowPresets.findIndex(
    (preset) =>
      preset.layers.length === layers.length &&
      preset.layers.every((template, i) =>
        (Object.keys(template) as (keyof typeof template)[]).every((k) => template[k] === layers[i][k]),
      ),
  );
}

export function coordinate(index: number, value: number) {
  const horizontal = index % 2 === 0;
  const clamped = horizontal ? Math.max(0, Math.min(1, value)) : Math.max(-0.6, Math.min(1.8, value));
  return Number(clamped.toFixed(2));
}

// CSS timing functions use the curve's x coordinate as time, not the
// polynomial parameter. Solve the monotone x component before reading y.
export function easingAt([x1, y1, x2, y2]: Bezier, time: number) {
  if (time <= 0) return 0;
  if (time >= 1) return 1;
  const at = (a: number, b: number, t: number) => 3 * t * (1 - t) * ((1 - t) * a + t * b) + t * t * t;
  let low = 0,
    high = 1;
  for (let i = 0; i < 30; i++) {
    const t = (low + high) / 2;
    if (at(x1, x2, t) < time) low = t;
    else high = t;
  }
  return at(y1, y2, (low + high) / 2);
}

export const previewSize = { width: 250, height: 156 };
export function shadowFit(layers: ShadowLayer[], width: number, height: number) {
  let left = 0,
    right = 0,
    top = 0,
    bottom = 0;
  for (const { inset, x, y, blur, spread, alpha } of layers) {
    if (inset || !alpha) continue;
    // The CSS blur standard deviation is half the specified blur radius.
    // Allow three standard deviations plus spread on every visible side.
    const halo = 1.5 * blur + spread;
    left = Math.max(left, halo - x);
    right = Math.max(right, halo + x);
    top = Math.max(top, halo - y);
    bottom = Math.max(bottom, halo + y);
  }
  const scale = Math.min(
    1,
    Math.max(1, width - 20) / (previewSize.width + left + right),
    Math.max(1, height - 20) / (previewSize.height + top + bottom),
  );
  return { scale, x: (scale * (left - right)) / 2, y: (scale * (top - bottom)) / 2 };
}
