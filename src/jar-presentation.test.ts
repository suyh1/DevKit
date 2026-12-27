import { describe, expect, it } from 'vitest';
import { heapLimitMB, serviceDuration, serviceStats, serviceExitTime, serviceMemoryReading, serviceTime } from './jar-presentation';

describe('服务卡片的状态摘要', () => {
  it('仅显示当前主机和筛选范围内的统计与更新时间', () => {
    const status = serviceStats([{ id: 'node:1' }, { id: 'node:2' }, { id: 'node:3' }], new Map([
      ['1', { state: 'running', checkedAt: '2026-12-26T12:00:00Z' }],
      ['node:1', { state: 'exited', checkedAt: '2026-12-26T11:00:00Z' }],
      ['node:3', { state: 'running', checkedAt: '2026-12-26T11:15:00Z' }],
    ]));
    expect(status.counts).toEqual({ all: 3, running: 1, exited: 1, stopped: 0, unknown: 1 });
    expect(status.last).toBe('2026-12-26T11:15:00Z');
    expect(serviceStats([], new Map()).last).toBe('');
  });

  it('只有已经提供了明确的 JVM 堆参数时才给出配置上限', () => {
    expect(heapLimitMB({ jvmArgs: ['-Xmx1024m', '-Xmx2G'] })).toBe(2048);
    expect(heapLimitMB({ jvmArgs: ['-XX:MaxHeapSize=524288k'] })).toBe(512);
    expect(heapLimitMB({ jvmArgs: ['-Xmx1048576'] })).toBe(1);
    expect(heapLimitMB({ jvmArgs: ['-Xms512m', '-Dexample=-Xmx2g'] })).toBeUndefined();
    expect(heapLimitMB({ kind: 'script', jvmArgs: ['-Xmx128m'] })).toBeUndefined();
    expect(heapLimitMB({ jvmArgs: [] })).toBeUndefined();
  });

  it('仅按目标主机提供的共享硬上限显示常驻内存比例', () => {
    const memory = 272 * 1024 ** 2;
    const physicalMemory = 8 * 1024 ** 3;
    const legacy = { memory, physicalMemory };
    expect(serviceMemoryReading(legacy).label).toBe('272 MB · 上限未知');
    expect(serviceMemoryReading({ memory, cgroupMemoryLimit: null }).label).toBe('272 MB · 未设组上限');
    for (const limit of [undefined, null, 0, NaN, -1, Infinity]) {
      expect(serviceMemoryReading({ memory, cgroupMemoryLimit: limit }).meter).toBeUndefined();
    }
    const cgroupMemoryLimit = 1024 ** 3;
    const reading = serviceMemoryReading({ memory, cgroupMemoryLimit });
    expect(reading.label).toBe('272 / 1024 MB');
    expect(reading.meter).toEqual({ value: memory, max: cgroupMemoryLimit });
    expect(serviceMemoryReading({ cgroupMemoryLimit }).label).toBe('— / 1024 MB');
    expect(serviceMemoryReading({ memory: 2 * cgroupMemoryLimit, cgroupMemoryLimit }).label).toBe('2048 / 1024 MB');
  });

  it('退出时间按本地日历显示，旧数据与无效时间不使用刷新时间代替', () => {
    const old = '2025-10-03T12:02:03.000Z';
    expect(serviceExitTime()).toBeUndefined();
    expect(serviceExitTime('invalid')).toBeUndefined();
    expect(serviceExitTime(old, new Date(old))).toBe(serviceTime(old));
    expect(serviceExitTime(old, new Date('2026-02-02'))).toContain(new Date(old).toLocaleDateString('zh-CN'));
  });

  it('缺失时长时保留运行状态', () => {
    expect(serviceDuration(60)).toBe('已运行 1 分');
    expect(serviceDuration(86401)).toBe('已运行 1 天');
    expect(serviceDuration()).toBe('运行中');
  });
});
