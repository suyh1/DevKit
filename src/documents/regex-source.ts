import { editorPositions } from '../editor-positions';
import { lineIndex } from './source-range';
type Match = { match: string; index: number; groups: (string | null)[]; namedGroups?: Record<string, string> };
export type MatchData = { matches: Match[]; count: number; limitReached: boolean };

export function sourceHits(source: string, matches: Match[]) {
  const index = lineIndex(source);
  const positions = editorPositions(source);
  return matches.map((item, i) => {
    const from = positions.doc(item.index);
    const to = positions.doc(item.index + item.match.length);
    return { ...item, number: i + 1, line: index.line(item.index), from, to, empty: from === to };
  });
}
export type SourceHit = ReturnType<typeof sourceHits>[number];
