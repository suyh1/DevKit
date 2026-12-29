import type { Options } from './tools';

export function cssBasis(options: Options) {
  const base = Number(options.base ?? 16),
    viewport = Number(options.viewport ?? 1440);
  const scales: Record<string, number> = { px: 1, rem: base, em: base, vw: viewport / 100 };
  const from = options.from || 'px',
    to = options.to || 'rem';
  if (!Object.hasOwn(scales, from) || !Object.hasOwn(scales, to)) throw new Error('不支持此 CSS 单位。');
  if ([from, to].some((unit) => unit === 'em' || unit === 'rem') && (!Number.isFinite(base) || base <= 0))
    throw new Error('字体基准必须是正数。');
  if ([from, to].includes('vw') && (!Number.isFinite(viewport) || viewport <= 0))
    throw new Error('视口宽度必须是正数。');
  return { from, to, scales, base, viewport };
}
export function cssUnits(input: string, options: Options) {
  const { from, to, scales } = cssBasis(options);
  return input
    .trim()
    .split(/\r?\n/)
    .map((line, index) => {
      const match = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(px|rem|em|vw)?\s*$/.exec(line);
      if (!match || (match[2] && match[2] !== from))
        throw new Error(`第 ${index + 1} 行请输入 ${from} 数值。`);
      const value = (Number(match[1]) * scales[from]) / scales[to];
      if (!Number.isFinite(value) || Math.abs(value) >= 1e15)
        throw new Error('第 ' + (index + 1) + ' 行换算数值超出支持范围。');
      return `${Number(value.toFixed(8))}${to}`;
    })
    .join('\n');
}

// Keep blank slots aligned for editing, including invalid rows on another page.
export function unitPreview(lines: string[], options: Options) {
  const values = lines.map((line) => {
    try {
      return cssUnits(line, options);
    } catch {
      return '';
    }
  });
  const valid = values.filter(Boolean);
  return { values, text: valid.join('\n'), count: valid.length, firstError: values.indexOf('') };
}

export function equation(line: string, result: string, options: Options) {
  const { from, to, base, viewport } = cssBasis(options);
  const factor = (unit: string) => (unit === 'vw' ? '(' + viewport + ' ÷ 100)' : String(base));
  const raw = line
    .trim()
    .replace(/(px|rem|em|vw)$/, '')
    .trimEnd();
  return (
    raw +
    ' ' +
    from +
    (from === 'px' ? '' : ' × ' + factor(from)) +
    (to === 'px' ? '' : ' ÷ ' + factor(to)) +
    ' = ' +
    result.slice(0, -to.length) +
    ' ' +
    to
  );
}

// Retain the exact imported text outside the edited value, including indentation and CRLF.
export function dimensionRows(input: string) {
  const body = input.trim();
  const lines = body ? body.split('\n') : [];
  const start = input.length - input.trimStart().length;
  function offset(index: number) {
    let at = start;
    for (let n = 0; n < index; n++) at += lines[n].length + 1;
    return at;
  }
  function replace(index: number, value: string, unit: string) {
    const line = lines[index];
    const start = offset(index) + line.length - line.trimStart().length;
    const end = start + line.trim().length;
    const suffix = line.trim().match(/(\s*)(px|em|rem|vw)$/)?.[1] ?? '';
    const text = value.trim();
    const explicit = text.match(/(px|rem|em|vw)$/)?.[1];
    // An explicit, different unit must still fail validation rather than changing magnitude.
    const token = explicit ? text : text + suffix + unit;
    return input.slice(0, start) + token + input.slice(end);
  }
  return { lines, offset, replace };
}

// The transform may print a small decimal in exponent notation. Its input grammar accepts decimals only.
export function inverseDimensions(output: string, unit: string) {
  return output
    .split('\n')
    .map((line) => {
      const num = line.slice(0, -unit.length);
      return num.includes('e-') ? Number(num).toFixed(8).replace(/0+$/, '') + unit : line;
    })
    .join('\n');
}
