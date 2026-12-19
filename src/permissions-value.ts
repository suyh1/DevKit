export function permissionValue(input: string): number | null {
  const text = input.trim();
  if (/^[0-7]{3,4}$/.test(text)) return parseInt(text, 8);
  const symbols = text.length === 10 && /^[-dlcbps]/.test(text) ? text.slice(1) : text;
  if (!/^[r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-]$/.test(symbols)) return null;
  let value = 0;
  for (let group = 0; group < 3; group++) {
    const [r, w, x] = symbols.slice(group * 3, group * 3 + 3);
    value |= ((r === 'r' ? 4 : 0) + (w === 'w' ? 2 : 0) + (/[xst]/.test(x) ? 1 : 0)) << (6 - group * 3);
    if (/[sStT]/.test(x)) value |= 1 << (11 - group);
  }
  return value;
}
