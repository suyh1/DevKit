import { reportTable } from './report-model';
export const phases = ['阻塞', 'DNS', '连接（含 TLS）', '发送', '等待首字节', '下载'];
export const sortOptions = [
  { value: 'time', label: '时间线' },
  { value: 'slow', label: '最慢' },
  { value: 'large', label: '最大' },
  { value: 'domain', label: '域名汇总' },
];
function numeric(s: string) {
  const value = Number(s);
  return s !== '' && Number.isFinite(value) && value >= 0 ? value : undefined;
}
export function requests(text: string) {
  const { header, rows } = reportTable(text);
  if (!header.includes('起点 ms')) return [];
  return rows.map(([url, method, status, start, total, bytes, ...fields]) => {
    let address = url,
      host = '';
    try {
      const parsed = new URL(url);
      host = parsed.host;
      address = parsed.pathname + parsed.search;
    } catch {
      /* Use the text from the HAR. */
    }
    const segments = fields.slice(0, 6).map(numeric);
    return {
      url,
      method,
      status,
      address,
      host,
      start: numeric(start),
      time: numeric(total),
      bytes: numeric(bytes),
      segments,
      id: fields[6],
    };
  });
}
export type RequestRow = ReturnType<typeof requests>[number];
export function timeSpan(rows: RequestRow[]) {
  let end = 0,
    slowest: RequestRow | undefined;
  for (const row of rows) {
    if (row.time == null) continue;
    if (row.start != null) end = Math.max(end, row.start + row.time);
    if (!slowest || slowest.time! < row.time) slowest = row;
  }
  return { end, slowest };
}
export const duration = (n: number | undefined) => (n == null ? '未知' : Number(n.toFixed(3)) + ' ms');
