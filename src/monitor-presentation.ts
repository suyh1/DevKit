import type { Monitor, MonitorSample } from './monitor-api';

export const labels: Record<string, string> = {
  up: '正常',
  down: '故障',
  pending: '待确认',
  unknown: '待检测 / 已过期',
  paused: '已暂停',
  maintenance: '维护中',
};
export const sourceLabels = { project: '关联项目入口', jar: '关联应用服务健康检查', lan: '关联远程主机端口' };
export const time = (at?: string | null) => (at ? new Date(at).toLocaleString() : '尚无记录');
export const shortTime = (at?: string | null, seconds = false) =>
  at ? new Date(at).toTimeString().slice(0, seconds ? 8 : 5) : '—';

export function monitorAddress(item: Monitor, compact = false) {
  if (item.source) return [sourceLabels[item.source.type], item.sourceHost || item.executionHost].filter(Boolean).join(' · ');
  if (item.type === 'tcp') return `${item.host}:${item.port}`;
  if (compact) {
    try {
      return new URL(item.url).host;
    } catch {
      /* Keep invalid values inspectable. */
    }
  }
  return item.url;
}

export function monitorCause(item: Monitor) {
  if (item.state !== 'down' && item.state !== 'pending') return labels[item.state] || item.state;
  const text = item.detail || item.incidents.find((event) => !event.end)?.detail || '';
  const code = /\bHTTP(?:\/[\d.]+)?(?:\s+状态码)?[：:\s]+(\d{3})\b/i.exec(text)?.[1];
  if (code) return 'HTTP ' + code;
  if (/超时|timed?\s*out|ETIMEDOUT/i.test(text)) return '请求超时';
  if (/拒绝连接|ECONNREFUSED/i.test(text)) return '拒绝连接';
  if (/无法解析|ENOTFOUND/i.test(text)) return '无法解析';
  return text || labels[item.state];
}

export function currentAvailability(up: number, down: number) {
  const total = up + down;
  return total ? Math.round((up / total) * 1000) / 10 : null;
}

export function outageStart(m: Monitor) {
  return m.incidents.find((item) => !item.end)?.start;
}

export function elapsedSince(start: string | undefined, end: string) {
  if (!start) return '—';
  const seconds = Math.max(0, Math.floor((Date.parse(end) - Date.parse(start)) / 1000));
  if (seconds < 60) return seconds + ' 秒';
  if (seconds < 3600) return Math.floor(seconds / 60) + ' 分钟';
  if (seconds < 86400) return Math.floor(seconds / 3600) + ' 小时 ' + Math.floor((seconds % 3600) / 60) + ' 分钟';
  return Math.floor(seconds / 86400) + ' 天 ' + Math.floor((seconds % 86400) / 3600) + ' 小时';
}

export type MonitorEvent = {
  key: string;
  id: string;
  name: string;
  state: 'up' | 'down' | 'paused' | 'maintenance';
  label: string;
  at: string;
  detail: string;
  logJar?: string;
  pairedAt?: string;
};
export function monitorTimeline(m: Monitor) {
  const events: MonitorEvent[] = [];
  const info = { id: m.id, name: m.name };
  for (const item of m.incidents) {
    events.push({
      ...info,
      key: `${m.id}-${item.id}-down`,
      at: item.start,
      pairedAt: item.end ?? undefined,
      state: 'down',
      label: item.end ? '确认故障' : '故障未恢复',
      detail: item.detail,
      logJar: item.jarId ?? (item.jarId === undefined && m.source?.type === 'jar' ? m.source.id : ''),
    });
    if (item.end)
      events.push({
        ...info,
        key: `${m.id}-${item.id}-end`,
        at: item.end,
        pairedAt: item.start,
        state: item.reason ? 'paused' : 'up',
        label: item.reason ? '结束故障记录' : '恢复正常',
        detail: item.reason || '',
      });
  }
  if (m.maintenance) {
    events.push(
      { ...info, key: m.id + '-start', at: m.maintenance.start, state: 'maintenance', label: '维护窗口开始', detail: '' },
      { ...info, key: m.id + '-end', at: m.maintenance.end, state: 'maintenance', label: '维护窗口结束', detail: '' },
    );
  }
  return events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function monitorSamples(samples: MonitorSample[], minutes: number) {
  const last = samples.at(-1);
  if (!last || !minutes) return samples.slice(-60);
  const from = Date.parse(last.at) - minutes * 60_000;
  return samples.slice(-60).filter((sample) => Date.parse(sample.at) >= from);
}

export function sampleBuckets(samples: MonitorSample[]) {
  if (!samples.length) return [];
  const last = Date.parse(samples.at(-1)!.at),
    first = Date.parse(samples[0].at);
  const width = Math.max(60_000, Math.ceil((last - first + 1) / 8));
  const count = Math.min(8, Math.ceil((last - first + 1) / width));
  const buckets = Array.from({ length: count }, (_, index) => {
    const from = last + 1 - (count - index) * width;
    return { from, to: from + width - 1, ok: 0, fail: 0, items: [] as MonitorSample[] };
  });
  for (const sample of samples) {
    const bucket = buckets[Math.floor((Date.parse(sample.at) - buckets[0].from) / width)];
    if (bucket) {
      bucket[sample.ok ? 'ok' : 'fail']++;
      bucket.items.push(sample);
    }
  }
  return buckets;
}
