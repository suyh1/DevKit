import type { TraceReport, TraceNode } from '../analysis/creative-tools';

export const inverted = (node: TraceNode) => node.flags.some((flag) => flag.includes('时钟倒挂'));
export const failing = (node: TraceNode) => node.flags.includes('异常节点');
export function serviceGroups(trace: TraceReport) {
  const grouped = new Map<string, TraceNode[]>();
  // Display services in source order. Keep attempts in timestamp order.
  const order = new Map<string, number>();
  for (const node of trace.nodes) {
    const rows = grouped.get(node.service);
    if (rows) rows.push(node);
    else grouped.set(node.service, [node]);
    order.set(node.service, Math.min(order.get(node.service) ?? Infinity, node.line));
  }
  return [...grouped]
    .map(([service, nodes]) => ({ service, nodes }))
    .sort((a, b) => order.get(a.service)! - order.get(b.service)!);
}
export function traceSegment(node: TraceNode, length: number) {
  const start = (node.offset / length) * 100;
  const width = (node.durationMs / length) * 100;
  return { start, width, position: width >= 20 ? 'inside' : start + width < 60 ? 'after' : 'before' };
}
export function traceTicks(total: number) {
  return [0, total / 2, total].map((value) => Number(value.toFixed(3)) + ' ms');
}
