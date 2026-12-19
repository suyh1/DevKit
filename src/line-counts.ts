// Count CRLF as one break. Avoid allocating one string per line or per match.
export function lineCounts(text: string) {
  let crlf = 0, cr = 0, lf = 0, nonEmptyLines = 0, content = false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 13 || code === 10) {
      if (code === 10) lf++;
      else if (text.charCodeAt(i + 1) === 10) { crlf++; i++; }
      else cr++;
      content = false;
    } else if (!content && !/\s/.test(text[i])) {
      content = true;
      nonEmptyLines++;
    }
  }
  return { lines: text ? crlf + cr + lf + 1 : 0, nonEmptyLines, lineEndings: { crlf, lf, cr } };
}
