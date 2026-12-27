import type { FileReport } from './file-analysis';
import { parseCsv } from '../practical';

export function certificateFields(report: FileReport) {
  const values = Object.fromEntries(parseCsv(report.rows, ',').slice(1)) as Record<string, string>;
  const start = Date.parse(values['生效']),
    end = Date.parse(values['到期']);
  const meta = report.certificate!;
  const valid = meta.checkedAt >= start && meta.checkedAt < end;
  const progress = Math.max(0, Math.min(100, (100 * (meta.checkedAt - start)) / Math.max(1, end - start)));
  return {
    ...meta,
    values,
    start,
    end,
    valid,
    progress,
    days: values['剩余有效期'],
    sha: values['SHA-256'],
    status: meta.checkedAt < start ? '尚未生效' : valid ? '在有效期内' : '已过期',
  };
}

export function certificateDate(time: number, utc: boolean) {
  if (utc) return new Date(time).toISOString().replace('T', ' ').replace('.000Z', '');
  return new Date(time).toLocaleString('sv-SE', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
}

export function certificateFilename(name: string, index: number) {
  return (name.replace(/\.[^.]+$/, '').slice(0, 82) || 'DevKit') + '-证书检查结果-' + index + '.csv';
}
