export function csv(rows: unknown[][]) {
  return rows
    .map((row) =>
      row
        .map((item) => {
          const text = item == null ? '' : String(item);
          return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
        })
        .join(','),
    )
    .join('\r\n');
}
