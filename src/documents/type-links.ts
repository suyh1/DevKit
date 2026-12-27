import type { GeneratedType } from '../generators';
import { readJsonPreview } from '../json-view-model';
import type { JsonNode } from '../result-model';
import type { SampleField } from '../type-samples';
import { lineIndex } from './source-range';

export type FieldPoint = {
  path: string[];
  start: number;
  end: number;
  line: number;
  optional?: boolean;
  skipped?: boolean;
  owner?: string;
  target?: string;
  size?: number;
  node?: number;
};
export const normalized = (text: string) => text.replace(/\r\n?/g, '\n');
const key = (path: string[]) => JSON.stringify(path);
export function pointIndex(points: FieldPoint[]) {
  const paths = new Map<string, FieldPoint[]>();
  const lines = new Map<number, FieldPoint[]>();
  for (const field of points) {
    const id = key(field.path);
    if (!paths.has(id)) paths.set(id, []);
    paths.get(id)!.push(field);
    if (!lines.has(field.line)) lines.set(field.line, []);
    lines.get(field.line)!.push(field);
  }
  return {
    byPath(path: string[], offset?: number) {
      const list = paths.get(key(path));
      return list?.find((p) => p.start === offset) ?? list?.[0];
    },
    at(offset: number, line: number) {
      const candidates = lines.get(line);
      if (!candidates?.length) return;
      for (let i = candidates.length - 1; i >= 0; i--) if (candidates[i].start <= offset) return candidates[i];
      return candidates[0];
    },
  };
}
export function jsonFields(text: string, instance = false) {
  const value = normalized(text);
  const prefix = instance ? (value.match(/^export const [\w$]+: [\w$]+ = /)?.[0].length ?? 0) : 0;
  const json = instance
    ? value
        .slice(prefix)
        .trimEnd()
        .replace(/;$/, '')
        .replace(/^(\s*)\["__proto__"\]:/gm, '$1 "__proto__" :')
    : value;
  const fields: FieldPoint[] = [];
  const root = readJsonPreview(json, { length: 4_000_000, nodes: 120_000 });
  const { line } = lineIndex(value);
  function visit(node: JsonNode, path: string[]) {
    let cursor = node.start + 1;
    for (const child of node.children) {
      const sub = child.node;
      if (node.kind === 'array') {
        if (sub.kind !== 'value') visit(sub, path);
        continue;
      }
      const route = [...path, child.key];
      const start = json.indexOf('"', cursor) + prefix;
      const end = json.lastIndexOf('"', sub.start - 1) + 1 + prefix;
      fields.push({
        path: route,
        start,
        end,
        line: line(start),
        size: sub.kind === 'array' ? sub.children.length : undefined,
        node: sub.start,
      });
      if (sub.kind !== 'value') visit(sub, route);
      cursor = sub.end;
    }
  }
  if (root) visit(root, []);
  return { fields, root, index: pointIndex(fields) };
}

export function generatedCode(text: string, items: GeneratedType[], java: boolean) {
  const instanceAt = java ? -1 : text.indexOf('\nexport const ');
  const body = (instanceAt < 0 ? text : text.slice(0, instanceAt)).replace(/^(?:\/\/[^\n]*\n)+\n?/, '').trimEnd();
  const instance = instanceAt < 0 ? '' : text.slice(instanceAt + 1).trimEnd();
  const fields: FieldPoint[] = [];
  const headings: FieldPoint[] = [];
  const directory = new Map(items.map((item) => [item.name, item]));
  const targets = new Map(items.slice(1).map((item) => [key(item.path), item.name]));
  let def: GeneratedType | undefined;
  let index = 0,
    pos = 0;
  const rows = body.split('\n');
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i],
      start = pos;
    pos += row.length + 1;
    const header = (java ? /^\s*public (?:static )?(?:class|record) ([\w$]+)/ : /^export (?:type|interface) ([\w$]+)/).exec(row);
    if (header) {
      def = directory.get(header[1]);
      index = 0;
      if (def) headings.push({ path: def.path, line: i + 1, start, end: start + row.length, target: def.name });
      continue;
    }
    const field = def?.fields[index];
    if (!field || !def || !row.trim()) continue;
    if (java && /^\s*(?:\/\/|@|\)|\})/.test(row)) continue;
    const path = [...def.path, field.key];
    fields.push({
      path,
      start,
      end: start + row.length,
      line: i + 1,
      optional: field.optional,
      owner: def.name,
      target: targets.get(key(path)),
    });
    index++;
  }
  return { body, instance, fields, headings, index: pointIndex(fields.concat(headings)) };
}

export function sourceFields(source: string, items: SampleField[]) {
  const { line, starts } = lineIndex(source);
  const lf = lineIndex(normalized(source)).starts;
  const offset = (n: number) => {
    const i = line(n) - 1;
    return lf[i] + n - starts[i];
  };
  const ordered = items
    .map((item) => ({ ...item, line: line(item.start), start: offset(item.start), end: offset(item.end) }))
    .sort((a, b) => a.start - b.start);
  return pointIndex(ordered);
}
export const markPoint = (point?: FieldPoint) => (point ? [{ from: point.start, to: point.end, active: true }] : undefined);
