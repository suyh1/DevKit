import { xmlLanguage } from '@codemirror/lang-xml';

export type ElementRange = { name: string; from: number; to: number; line: number; parent?: ElementRange };

// Path matching uses the opening-tag order. Whitespace, declarations and
// comments can move during formatting, and a name can occur many times.
export function xmlElements(text: string): ElementRange[] {
  if (!text || text.length > 200_000) return [];
  const rows: ElementRange[] = [];
  const parents: ElementRange[] = [];
  let line = 1,
    start = 0;
  xmlLanguage.parser.parse(text).iterate({
    enter(ref) {
      if (ref.name !== 'Element') return;
      const tag = ref.node.firstChild?.getChild('TagName');
      if (!tag) return;
      while (parents.length && parents[parents.length - 1].to <= ref.from) parents.pop();
      for (; start < ref.from; start++) if (text.charCodeAt(start) === 10) line++;
      const row = { name: text.slice(tag.from, tag.to), from: ref.from, to: ref.to, line, parent: parents.at(-1) };
      rows.push(row);
      parents.push(row);
    },
  });
  return rows;
}

export function elementAt(rows: ElementRange[], at: number) {
  let low = 0,
    high = rows.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (rows[mid].from <= at) low = mid + 1;
    else high = mid;
  }
  if (!low) return 0;
  const previous = rows[low - 1];
  if (previous.to > at) return low - 1;
  for (let row = previous.parent; row; row = row.parent) {
    if (row.to > at) return rows.indexOf(row);
  }
  return low - 1;
}

export function elementPath(row: ElementRange | undefined) {
  const names = [];
  for (let current = row; current; current = current.parent) names.push(current.name);
  return names.reverse().join(' › ');
}
