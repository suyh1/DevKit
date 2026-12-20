// Bound both the initial parse and the table DOM. Only whole CSV fields and
// records can be passed to the regular parser, including quoted line breaks.
export function reportPreview(text: string) {
  const rowLimit = 501, columnLimit = 40, charLimit = 250_000;
  const lines: string[] = [];
  let quoted = false, start = 0, columns = 1, cut = -1, wide = false;
  for (let i = 0; i <= text.length && i <= charLimit; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') i++;
      else quoted = !quoted;
    } else if (!quoted && char === ',') {
      if (++columns === columnLimit + 1) { cut = i; wide = true; }
    } else if (!quoted && (char === '\r' || char === '\n' || i === text.length)) {
      if (i === text.length && !wide) return null;
      if (i < text.length || i > start) lines.push(text.slice(start, cut < 0 ? i : cut));
      if (char === '\r' && text[i + 1] === '\n') i++;
      start = i + 1;
      cut = -1;
      columns = 1;
      if (lines.length === rowLimit && start < text.length) break;
    }
  }
  if (!wide && start === text.length) return null;
  const suffix = lines.at(-1) === '' ? '\r\n' : '';
  return { text: lines.join('\r\n') + suffix, rows: Math.max(0, lines.length - 1), wide, columnLimit };
}
