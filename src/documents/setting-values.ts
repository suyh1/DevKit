import { settingLocations } from '../developer';
import { readJsonPreview } from '../json-view-model';
import { lineIndex } from './source-range';

export function pairedSettings(flat: string, json: string, kind: 'env' | 'properties') {
  const object = readJsonPreview(json, { length: 700_000, nodes: 20000 });
  if (!object || object.kind !== 'object') return [];
  const fields = new Map(object.children.map(({ key, node }) => [key, node]));
  const { line } = lineIndex(json);
  try {
    return settingLocations(flat, kind).flatMap((item) => {
      const node = fields.get(item.key);
      return node ? [{ ...item, jsonLine: line(node.start), start: node.start, jsonValue: node.raw }] : [];
    });
  } catch {
    return [];
  }
}

export function escapes(value: string) {
  return Array.from(value.matchAll(/\\(?:u[\da-fA-F]{4}|.)/g), (match) => ({
    token: match[0],
    value: match[0].startsWith('\\u')
      ? String.fromCharCode(parseInt(match[0].slice(2), 16))
      : ({ n: '换行', r: '回车', f: '换页', t: '制表符' }[match[0][1]] ?? match[0].slice(1)),
  }));
}
