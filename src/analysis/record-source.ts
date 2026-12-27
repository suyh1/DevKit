import { jsonTree, type JsonNode } from '../result-model';

export function parseRecords(raw: string) {
  if (!raw.trim()) return [];
  const root = jsonTree(raw, { length: raw.length, nodes: raw.length, depth: 200 });
  return root.kind === 'array' ? root.children.map((child) => child.node) : [root];
}

export function pathNode(record: JsonNode | undefined, path: string[]) {
  for (const part of path) {
    if (!record) return;
    const children: JsonNode['children'] = record.children;
    let selected: JsonNode | undefined;
    for (let n = children.length - 1; n >= 0; n--) {
      if (children[n].key === part) {
        selected = children[n].node;
        break;
      }
    }
    record = selected;
  }
  return record;
}

export type Projection = { path: string; value: string; indices: number[] };

export function projectedValues(record: JsonNode, rule: string) {
  const rows: Projection[] = [];
  const parts = rule.split('.');
  function visit(data: JsonNode, index: number, prefix: string, indices: number[]) {
    if (index === parts.length) {
      rows.push({ path: prefix, indices, value: data.raw });
      return;
    }
    const part = parts[index];
    const name = part.replace(/\[\]$/, '');
    const child = pathNode(data, [name]);
    const path = prefix ? prefix + '.' + name : name;
    if (!child) {
      if (data.kind === 'array' && part === 'length' && index + 1 === parts.length) {
        rows.push({ path, indices, value: String(data.children.length) });
        return;
      }
      throw Error('找不到 ' + path);
    }
    if (part.endsWith('[]')) {
      if (child.kind !== 'array') throw Error(path + ' 应为数组');
      child.children.forEach(({ node }, i) => visit(node, index + 1, path + '[' + i + ']', [...indices, i]));
    } else visit(child, index + 1, path, indices);
  }
  visit(record, 0, '', []);
  return rows;
}

export function readMapping(mapping: string) {
  const data = JSON.parse(mapping);
  if (
    !data ||
    Array.isArray(data) ||
    typeof data !== 'object' ||
    Object.values(data).some((path) => typeof path !== 'string')
  )
    throw Error('请输入从目标字段到来源路径的 JSON 对象。');
  return Object.entries<string>(data);
}

export function tryRecords(raw: string) {
  try {
    return parseRecords(raw);
  } catch {
    return [];
  }
}
