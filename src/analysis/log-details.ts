export type LogKind = 'nginx' | 'jsonl' | 'logfmt' | 'syslog';
export type ParsedLog = {
  kind: LogKind;
  time: string;
  level: string;
  ip: string;
  method: string;
  path: string;
  status: number;
  latencyMs: number | null;
  message: string;
};
export type LogEntry = ParsedLog & { line: number };
export type LogSource = { line: number; raw: string };
export type LogDetails = {
  rows: LogEntry[];
  rejected: number[];
  kinds: LogKind[];
  count: number;
  errors: number;
  unknown: number;
  slowest?: LogEntry;
  // Large-file mode keeps originals for individual rows in the CSV preview only.
  original?: LogSource[];
};
export function logDetails(file = false): LogDetails {
  return { rows: [], rejected: [], kinds: [], count: 0, errors: 0, unknown: 0, ...(file ? { original: [] } : {}) };
}

export function logError(entry: ParsedLog) {
  return entry.level === 'ERROR' || entry.level === 'FATAL' || entry.status >= 400;
}
export function traceLog(trace: LogDetails, line: number, value: ParsedLog | null, text: string, view: string) {
  const file = trace.original;
  if (!value) {
    trace.unknown++;
    if (!file) trace.rejected.push(line);
    else if (view === 'unparsed' && file.length < 500) file.push({ line, raw: text });
    return;
  }
  trace.count++;
  const bad = logError(value);
  if (bad) trace.errors++;
  if (!trace.kinds.includes(value.kind)) trace.kinds.push(value.kind);
  if (value.latencyMs != null && (!trace.slowest || value.latencyMs > (trace.slowest.latencyMs ?? 0)))
    trace.slowest = { ...value, line };
  if (!file) trace.rows.push({ ...value, line });
  else if (file.length < 500 && (view === 'records' || (view === 'errors' && bad))) file.push({ line, raw: text });
}
export const formatName: Record<LogKind, string> = {
  nginx: 'Nginx / Apache Access',
  jsonl: 'JSON Lines',
  logfmt: 'Logfmt',
  syslog: '应用 / Syslog',
};
export function logKind(trace: LogDetails) {
  return trace.kinds.map((kind) => formatName[kind]).join('、') || '未识别格式';
}
export function logTitle(item: ParsedLog) {
  return [item.method, item.path].filter(Boolean).join(' ') || item.message || item.level;
}
export function formatLatency(ms: number | null) {
  if (ms === null) return '无耗时';
  return ms >= 1000 ? Number((ms / 1000).toFixed(5)) + ' 秒' : ms + ' ms';
}
export function errorRate(trace: LogDetails) {
  return (trace.count ? Number(((trace.errors / trace.count) * 100).toFixed(2)) : 0) + '%';
}
