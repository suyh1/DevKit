import type { DesignToken } from '../analysis/content';
import { jsonFields, normalized, pointIndex, type FieldPoint } from './type-links';
import { lineIndex } from './source-range';

// Keep literal dots in keys distinct from nesting. DTCG wrappers are absent
// from the final variable name but still count for source locations.
export function tokenLinks(source: string, output: string, items: DesignToken[], json: boolean) {
  const input = jsonFields(source);
  const target = normalized(output);
  const targetLines = lineIndex(target);
  const left = new Map<string, FieldPoint>(),
    right = new Map<string, FieldPoint>();
  const byPath = new Map(items.map((item) => [JSON.stringify(item.path), item]));
  const byName = new Map(items.map((item) => [item.name, item]));
  const sources: FieldPoint[] = [];
  for (const field of input.fields) {
    const item = byPath.get(JSON.stringify(field.path.filter((key) => key !== '$value')));
    if (!item) continue;
    const point = { ...field, target: item.name };
    sources.push(point);
    if (!left.has(item.name)) left.set(item.name, point);
  }
  const targets: FieldPoint[] = [];
  if (json) {
    for (const field of jsonFields(output).fields) {
      const name = field.path[0];
      const point = { ...field, target: name };
      right.set(name, point);
      targets.push(point);
    }
  } else {
    let cursor = 0;
    for (const item of items) {
      const start = target.indexOf('  ' + item.name + ': ', cursor);
      if (start < 0) break;
      const end = start + 2 + item.name.length;
      const point = {
        path: item.path,
        start: start + 2,
        end,
        line: targetLines.line(start),
        target: item.name,
      };
      right.set(item.name, point);
      targets.push(point);
      cursor = end + 2 + normalized(item.value).length;
    }
  }
  function resolve(value: string) {
    for (let i = 0; i < 256; i++) {
      const ref = /^var\((--[^)]+)\)$/.exec(value);
      if (!ref) break;
      const token = byName.get(ref[1]);
      if (!token) break;
      value = token.value;
    }
    return value;
  }
  return { left, right, from: pointIndex(sources), to: pointIndex(targets), byName, resolve };
}

// Only inline known numeric CSS dimensions. Never submit token contents as
// a background, image, HTML or a stylesheet.
export function dimensionPreview(value: string) {
  const dimension = /^(\d+(?:\.\d+)?|\.\d+)(px|em|rem|ex|ch|%|vw|vh|vmin|vmax|cm|mm|pt|in|pc)$/i.exec(
    value.trim(),
  );
  return dimension?.[0];
}
