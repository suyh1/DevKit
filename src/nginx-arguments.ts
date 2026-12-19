import { editNginxArgs, MAX_CONFIG_SIZE, type NginxNode } from '../shared/nginx.mjs';

export type ArgumentChanges = Map<number, { node: NginxNode; value: string }>;

// A second Enter/blur can arrive before the worker returns. All nodes in
// this batch refer to one immutable parse, so apply from right to left.
export function editArguments(base: string, previous: ArgumentChanges | undefined, node: NginxNode, value: string) {
  const changes = new Map(previous);
  if (value === node.args) changes.delete(node.id);
  else changes.set(node.id, { node, value: value.trim() });
  let source = base;
  for (const change of [...changes.values()].sort((a, b) => b.node.argsStart - a.node.argsStart)) {
    source = editNginxArgs(source, change.node, change.value);
  }
  if (source.length > MAX_CONFIG_SIZE) throw new Error('配置文件最多 2,000,000 字符。');
  return { changes, source };
}
