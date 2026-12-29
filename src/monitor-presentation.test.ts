import { describe, expect, it } from 'vitest';
import type { Monitor, MonitorSample } from './monitor-api';
import {
  currentAvailability,
  elapsedSince,
  monitorCause,
  monitorSamples,
  monitorTimeline,
  sampleBuckets,
} from './monitor-presentation';

const at = (n: number) => new Date(Date.UTC(2026, 5, 25, 23, 0) + n * 60_000).toISOString();
const samples: MonitorSample[] = Array.from({ length: 72 }, (_, i) => ({
  at: at(i),
  elapsed: 8 + i,
  detail: i % 8 ? 'OK' : 'HTTP 503',
  ok: i % 8 !== 0,
}));

describe('监控概览', () => {
  it('按明确的正常和故障数量统计，无结果时不报告 100%', () => {
    expect(currentAvailability(10, 2)).toBe(83.3);
    expect(currentAvailability(75, 10)).toBe(88.2);
    expect(currentAvailability(76, 9)).toBe(89.4);
    expect(currentAvailability(0, 0)).toBeNull();
    expect(currentAvailability(0, 2)).toBe(0);
  });
  it('按检测时刻截取跨日趋势，保留边界，最多取回 60 次', () => {
    expect(monitorSamples(samples, 35)).toEqual(samples.slice(36));
    expect(monitorSamples(samples, 60)).toEqual(samples.slice(-60));
    expect(monitorSamples([], 0)).toEqual([]);
    expect(elapsedSince(at(5), at(71))).toBe('1 小时 6 分钟');
    expect(elapsedSince(at(79), at(71))).toBe('0 秒');
    expect(elapsedSince(undefined, at(71))).toBe('—');
  });
  it('时间分桶覆盖原始样本，连续区间不重叠', () => {
    for (const list of [[], [samples[1]], [samples[0], samples[0]], [samples[2], samples[70]], samples]) {
      const bars = sampleBuckets(list);
      expect(bars.length).toBeLessThanOrEqual(8);
      expect(bars.flatMap((b) => b.items)).toEqual(list);
      for (const [i, bucket] of bars.entries()) {
        if (i > 0) expect(bucket.from).toBe(bars[i - 1].to + 1);
        expect(bucket.ok + bucket.fail).toBe(bucket.items.length);
        expect(bucket.items.every((s) => bucket.from <= Date.parse(s.at) && bucket.to >= Date.parse(s.at))).toBe(true);
      }
    }
  });
  it('保留事件原始日志来源，将配置变更与正常恢复分开', () => {
    const monitor = {
      id: 'm1',
      name: '付款',
      source: { type: 'jar', id: 'new' },
      state: 'down',
      detail: 'HTTP 503 · error',
      incidents: [
        { id: '1', start: at(1), end: at(2), detail: '失败', jarId: 'one', reason: '配置已变更' },
        { id: '2', start: at(3), end: at(4), detail: '失败', jarId: null },
        { id: '3', start: at(7), end: null, detail: '失败' },
      ],
      maintenance: { start: at(5), end: at(6) },
    } as Monitor;
    expect(monitorCause(monitor)).toBe('HTTP 503');
    const events = monitorTimeline(monitor);
    expect(events.map((e) => e.state)).toEqual(['down', 'maintenance', 'maintenance', 'up', 'down', 'paused', 'down']);
    expect(events.find(event=>event.at===at(3))?.pairedAt).toBe(at(4));
    expect(events.find(event=>event.at===at(4))?.pairedAt).toBe(at(3));
    expect(events.filter((e) => e.state === 'down').map((e) => e.logJar)).toEqual(['new', '', 'one']);
  });
});
