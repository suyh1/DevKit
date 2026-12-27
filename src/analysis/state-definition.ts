import { jsonTree } from '../result-model';
import { pathNode } from './record-source';
import { lineIndex } from '../documents/source-range';

export type Transition = { from: string; to: string; event: string; line?: number };
export type StateReport = {
  initial: string;
  finals: string[];
  transitions: Transition[];
  declarations: [string, number][];
  findings: string[][];
};

export function parseFsm(input: string, locate: boolean) {
  const trimmed = input.trim();
  const declarations = new Map<string, number>();
  const transitions: Transition[] = [];
  if (trimmed.startsWith('{')) {
    const obj = JSON.parse(trimmed);
    const initial = String(obj.initial || '');
    const finals = new Set<string>(Array.isArray(obj.finals) ? obj.finals.map(String) : []);
    if (Array.isArray(obj.transitions)) {
      for (const t of obj.transitions)
        transitions.push({ from: String(t.from), to: String(t.to), event: String(t.event || '') });
    }
    if (locate) {
      try {
        const root = jsonTree(input, { length: input.length, nodes: input.length, depth: 200 });
        const { line } = lineIndex(input);
        const first = pathNode(root, ['initial']);
        if (first) declarations.set(initial, line(first.start));
        pathNode(root, ['finals'])?.children.forEach(({ node }, i) =>
          declarations.set(String(obj.finals[i]), line(node.start)),
        );
        pathNode(root, ['transitions'])?.children.forEach(({ node }, i) => {
          if (transitions[i]) transitions[i].line = line(pathNode(node, ['from'])?.start ?? node.start);
        });
      } catch {
        // Locations are optional. Deep, unrelated JSON members must not invalidate the FSM.
      }
    }
    return { initial, finals, transitions, declarations };
  }
  let initial = '';
  const finals = new Set<string>();
  for (const [index, rawLine] of input.split(/\r?\n/).entries()) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const initM = /^(?:initial|start)\s*[:=]\s*(\S+)/i.exec(line);
    if (initM) {
      initial = initM[1];
      declarations.set(initial, index + 1);
      continue;
    }
    const finM = /^(?:final|finals|end)\s*[:=]\s*(.+)$/i.exec(line);
    if (finM) {
      for (const state of finM[1].split(/[,\s]+/).filter(Boolean)) {
        finals.add(state);
        declarations.set(state, index + 1);
      }
      continue;
    }
    const arrow = /^([^\s->]+)\s*->\s*([^\s:]+)(?:\s*:\s*(.+))?$/.exec(line);
    if (arrow) {
      transitions.push({ from: arrow[1], to: arrow[2], event: (arrow[3] || 'auto').trim(), line: index + 1 });
      if (!initial) initial = arrow[1];
    }
  }
  return { initial, finals, transitions, declarations };
}
