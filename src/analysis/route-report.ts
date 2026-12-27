// Only include candidates visited by the matcher. In particular, a ^~
// location intentionally skips regex evaluation.
export type RuleTrace = { alternatives: number[]; count: number };
export function newTrace(): RuleTrace {
  return { alternatives: [], count: 0 };
}
export function visitRule(trace: RuleTrace | undefined, line: number) {
  if (!trace) return;
  trace.count++;
  if (trace.alternatives.length < 20) trace.alternatives.push(line);
}
