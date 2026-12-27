import type { StateReport, Transition } from '../analysis/state-definition';

export type IssueGroup = { state: string; line?: number; issues: { label: string; level: string; text: string }[] };
export function stateGraph(report: StateReport) {
  const { initial, transitions, findings, declared } = { ...report, declared: new Map(report.declarations) };
  const outgoing = new Map<string, Transition[]>();
  const locations = new Map<string, number>();
  const terminal = new Set(report.finals);
  const atLine = new Map<number, string>();
  const names = new Set<string>();
  const conflicts = new Map<string, string>();
  for (const edge of transitions) {
    const list = outgoing.get(edge.from) ?? [];
    list.push(edge);
    outgoing.set(edge.from, list);
    names.add(edge.from);
    names.add(edge.to);
    if (edge.line && !locations.has(edge.from)) locations.set(edge.from, edge.line);
    if (edge.line && !atLine.has(edge.line)) atLine.set(edge.line, edge.from);
    conflicts.set(edge.from + ' + ' + edge.event, edge.from);
  }
  for (const edge of transitions) {
    if (edge.line && !locations.has(edge.to)) locations.set(edge.to, edge.line);
  }
  for (const [name, line] of declared) {
    if (!locations.has(name)) locations.set(name, line);
    if (!atLine.has(line)) atLine.set(line, name);
  }
  const issues = new Map<string, IssueGroup>();
  let count = 0;
  for (const [label, target, level, text] of findings) {
    if (level === '正常') continue;
    const state = label === '不确定性冲突' ? (conflicts.get(target) ?? target) : target;
    const group = issues.get(state) ?? { state, line: locations.get(state), issues: [] };
    group.issues.push({ label, level, text });
    issues.set(state, group);
    count++;
  }
  const lanes: Transition[][] = [];
  const used = new Set<Transition>();
  // Walk the initial path first. Branches and isolated loops remain visible as
  // distinct relations, and a long chain wraps after three states.
  function lane(edge: Transition | undefined) {
    if (!edge || used.has(edge)) return;
    const edges = [edge];
    used.add(edge);
    const next = outgoing.get(edge.to)?.[0];
    if (next && !used.has(next) && edge.from !== edge.to && next.from !== next.to) {
      used.add(next);
      edges.push(next);
    }
    lanes.push(edges);
  }
  lane(outgoing.get(initial)?.[0]);
  for (const edge of transitions) lane(edge);
  const isolated = [...new Set([initial, ...terminal])].filter((name) => name && !names.has(name));
  return { lanes, isolated, terminal, locations, atLine, count, issues };
}
