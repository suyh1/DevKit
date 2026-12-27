import { reportTable } from '../analysis/report-model';
export function pathDecisions(report: string) {
  return reportTable(report).rows.map(([path, decision, number, reason], index) => ({
    path,
    decision,
    line: Number(number),
    reason,
    index,
  }));
}

export type Hit = { position: number; raw: string; include: boolean };
export async function matchingRules(input: string, raw: string, signal?: AbortSignal) {
  const { default: ignore } = await import('ignore');
  const path = raw.replace(/\\/g, '/').replace(/^\.\//, '');
  const lines = input.split(/\r?\n/);
  const hits: Hit[] = [];
  // Only the worker's final verdict is authoritative. Individual patterns show
  // candidates, including re-inclusions blocked by an excluded parent directory.
  for (let i = 0; i < lines.length; i++) {
    if (signal?.aborted) return [];
    if (i > 0 && i % 250 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    const pattern = lines[i];
    if (pattern === '' || pattern.startsWith('#')) continue;
    const include = pattern.startsWith('!');
    if (
      ignore()
        .add(include ? pattern.slice(1) : pattern)
        .ignores(path)
    )
      hits.push({ position: i + 1, raw: pattern, include });
  }
  return hits;
}
