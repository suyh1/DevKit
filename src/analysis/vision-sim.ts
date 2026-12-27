// ── T06. Visual Accessibility & Extreme Display Simulator ────────────────────
// Uses linear-sRGB Viénot/Machado physiological CVD matrices + contrast collapse heatmap.

export type VisionMode =
  | 'deuteranopia'
  | 'protanopia'
  | 'tritanopia'
  | 'achromatopsia'
  | 'low-vision'
  | 'sunlight'
  | 'heatmap';

const srgbToLinear = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
};

const linearToSrgb = (v: number): number => {
  const clamped = Math.max(0, Math.min(1, v));
  const out = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(out * 255);
};

// Precomputed LUTs for fast real-time processing on large screenshots
const toLinLut = new Float32Array(256);
for (let i = 0; i < 256; i++) toLinLut[i] = srgbToLinear(i);

// Linear RGB 3x3 simulation matrices (Viénot 1999 / Machado 2009 severe dichromacy)
const cvdMatrices: Record<'deuteranopia' | 'protanopia' | 'tritanopia', readonly number[]> = {
  deuteranopia: [
    0.29031, 0.70969, 0.0,
    0.29031, 0.70969, 0.0,
    -0.02197, 0.02197, 1.0,
  ],
  protanopia: [
    0.10889, 0.89111, 0.0,
    0.10889, 0.89111, 0.0,
    0.00447, -0.00447, 1.0,
  ],
  tritanopia: [
    1.0, 0.14461, -0.14461,
    0.0, 0.85924, 0.14076,
    0.0, 0.85924, 0.14076,
  ],
};

export function simulateCvdPixel(r: number, g: number, b: number, kind: 'deuteranopia' | 'protanopia' | 'tritanopia'): [number, number, number] {
  const lr = toLinLut[r];
  const lg = toLinLut[g];
  const lb = toLinLut[b];
  const m = cvdMatrices[kind];
  return [
    linearToSrgb(m[0] * lr + m[1] * lg + m[2] * lb),
    linearToSrgb(m[3] * lr + m[4] * lg + m[5] * lb),
    linearToSrgb(m[6] * lr + m[7] * lg + m[8] * lb),
  ];
}

function boxBlur(src: Uint8ClampedArray, w: number, h: number, radius: number): Uint8ClampedArray<ArrayBuffer> {
  const tmp = new Uint8ClampedArray(src.length);
  const dst = new Uint8ClampedArray(src.length);
  const r = Math.max(1, Math.min(8, radius));
  const span = r * 2 + 1;
  // Clamp at the edges in both passes. Keep intermediate rounding identical.
  for (let y = 0; y < h; y++) {
    const base = y * w * 4;
    for (let channel = 0; channel < 4; channel++) {
      let sum = 0;
      const first = base + channel;
      for (let k = -r; k <= r; k++) sum += src[first + 4 * Math.max(0, Math.min(w - 1, k))];
      for (let x = 0; x < w; x++) {
        tmp[first + x * 4] = sum / span;
        sum += src[first + 4 * Math.min(w - 1, x + r + 1)] - src[first + 4 * Math.max(0, x - r)];
      }
    }
  }
  const stride = w * 4;
  const totals = new Uint16Array(stride);
  for (let k = -r; k <= r; k++) {
    const first = stride * Math.max(0, Math.min(h - 1, k));
    for (let x = 0; x < stride; x++) totals[x] += tmp[first + x];
  }
  for (let y = 0; y < h; y++) {
    const add = stride * Math.min(h - 1, y + r + 1), remove = stride * Math.max(0, y - r);
    for (let x = 0; x < stride; x++) {
      dst[stride * y + x] = totals[x] / span;
      totals[x] += tmp[add + x] - tmp[remove + x];
    }
  }
  return dst;
}

export function transformVisionPixels(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  mode: VisionMode,
): { data: Uint8ClampedArray<ArrayBuffer>; stats: string; percentage?: string } {
  const total = w * h;
  if (mode === 'low-vision') {
    return { data: boxBlur(src, w, h, 3), stats: `低视力模糊仿真（半径 3px） · ${w}×${h}` };
  }
  const out = new Uint8ClampedArray(src.length);
  if (mode === 'achromatopsia') {
    for (let i = 0; i < src.length; i += 4) {
      const y = linearToSrgb(0.2126 * toLinLut[src[i]] + 0.7152 * toLinLut[src[i + 1]] + 0.0722 * toLinLut[src[i + 2]]);
      out[i] = y; out[i + 1] = y; out[i + 2] = y; out[i + 3] = src[i + 3];
    }
    return { data: out, stats: `全色盲 / 灰度打印仿真 · ${w}×${h}` };
  }
  if (mode === 'sunlight') {
    for (let i = 0; i < src.length; i += 4) {
      // Simulate ambient glare washout + compressed dynamic range
      out[i] = Math.min(255, Math.round(src[i] * 0.58 + 95));
      out[i + 1] = Math.min(255, Math.round(src[i + 1] * 0.58 + 95));
      out[i + 2] = Math.min(255, Math.round(src[i + 2] * 0.58 + 92));
      out[i + 3] = src[i + 3];
    }
    return { data: out, stats: `强光反光 / 低对比度屏幕仿真 · ${w}×${h}` };
  }
  let transparent = 0;
  if (mode === 'heatmap') {
    // Highlight pixels whose chromatic shift under deuteranopia is high (red-green confusion zones)
    let riskCount = 0;
    for (let i = 0; i < src.length; i += 4) {
      if (!src[i + 3]) { transparent++; continue; }
      const r = src[i], g = src[i + 1], b = src[i + 2];
      const [sr, sg, sb] = simulateCvdPixel(r, g, b, 'deuteranopia');
      const delta = Math.sqrt((r - sr) ** 2 + (g - sg) ** 2 + (b - sb) ** 2);
      const rgDiff = Math.abs(r - g);
      if (delta > 52 && rgDiff > 45) {
        riskCount++;
        const intensity = Math.min(1, delta / 160);
        out[i] = 255;
        out[i + 1] = Math.round(40 * (1 - intensity));
        out[i + 2] = Math.round(180 * intensity + 40);
        out[i + 3] = src[i + 3];
      } else {
        const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
        const dim = Math.round(lum * 0.45 + 30);
        out[i] = dim; out[i + 1] = dim; out[i + 2] = dim; out[i + 3] = src[i + 3];
      }
    }
    const pct = ((riskCount / Math.max(1, total - transparent)) * 100).toFixed(2);
    return { data: out, percentage:pct, stats: `红绿色盲色度坍塌风险热图 · 风险像素 ${riskCount.toLocaleString()} (${pct}%) · 可见 ${total - transparent}，透明 ${transparent}` };
  }

  let shifted = 0;
  for (let i = 0; i < src.length; i += 4) {
    if (!src[i + 3]) { transparent++; continue; }
    const r = src[i], g = src[i + 1], b = src[i + 2];
    const [sr, sg, sb] = simulateCvdPixel(r, g, b, mode);
    if (Math.abs(r - sr) + Math.abs(g - sg) + Math.abs(b - sb) > 65) shifted++;
    out[i] = sr; out[i + 1] = sg; out[i + 2] = sb; out[i + 3] = src[i + 3];
  }
  const labels = { deuteranopia: '绿色盲 (Deuteranopia)', protanopia: '红色盲 (Protanopia)', tritanopia: '蓝黄色盲 (Tritanopia)' };
  const percentage = ((shifted / Math.max(1, total - transparent)) * 100).toFixed(2);
  return {
    data: out, percentage,
    stats: `${labels[mode]} · 可见 ${total - transparent}，透明 ${transparent} · 显著色偏像素 ${percentage}% · ${w}×${h}`,
  };
}
