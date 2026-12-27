import type { AnalysisDetails } from '../analysis/run';

export type Stats = {
  utf8Bytes: number;
  utf16Units: number;
  unicodeCodePoints: number;
  graphemeClusters: number;
  lines: number;
  nonEmptyLines: number;
  words: number;
  whitespaceCodePoints: number;
  lineEndings: { crlf: number; lf: number; cr: number };
  note: string;
};
export type StatsReport = { output: string; details?: AnalysisDetails; error?: string };

export function endingParts(stats: Stats) {
  const { crlf, lf, cr } = stats.lineEndings;
  const total = crlf + lf + cr;
  return (['crlf', 'lf', 'cr'] as const).map((key) => {
    const count = stats.lineEndings[key];
    return { key, label: key.toUpperCase(), count, width: total ? (100 * count) / total : 0 };
  });
}
