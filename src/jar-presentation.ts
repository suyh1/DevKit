import type { JarInstance, JarStatus } from './jar-api';

export const runtimeLabels = { jar: 'Java', npm: 'Node.js', script: '脚本', program: '程序' };
export const serviceStates = { running: '运行中', stopped: '已停止', exited: '已退出', unknown: '待核实' };
export const serviceTime = (date?: string) => date
  ? new Date(date).toLocaleTimeString('zh-CN', { hour12: false }) : '';
export const serviceDuration = (seconds?: number) => {
  if (seconds === undefined) return '运行中';
  if (seconds < 60) return `已运行 ${Math.floor(seconds)} 秒`;
  if (seconds < 3600) return `已运行 ${Math.floor(seconds / 60)} 分`;
  if (seconds < 86400) return `已运行 ${Math.floor(seconds / 3600)} 小时`;
  return `已运行 ${Math.floor(seconds / 86400)} 天`;
};

// A JVM heap setting is a reference, not an operating-system limit on resident memory.
// Read only explicit settings already visible to this user. Never inspect hidden environment values.
export function heapLimitMB(item: Pick<JarInstance, 'kind' | 'jvmArgs'>) {
  if (item.kind && item.kind !== 'jar') return;
  let result;
  for (const arg of item.jvmArgs || []) {
    const match = /^(?:-Xmx|-XX:MaxHeapSize=)(\d+)([kKmMgGtT]?)$/.exec(arg);
    if (!match) continue;
    const power = ['', 'k', 'm', 'g', 't'].indexOf(match[2].toLowerCase());
    result = Number(match[1]) * 1024 ** (power - 2);
  }
  return result && Number.isFinite(result) ? result : undefined;
}

export function serviceStats(items: Pick<JarInstance,'id'>[], states: ReadonlyMap<string, Pick<JarStatus,'state'|'checkedAt'>>) {
  const counts = { all: items.length, running: 0, stopped: 0, exited: 0, unknown: 0 };
  let last = '';
  for (const item of items) {
    const status = states.get(item.id);
    counts[status?.state ?? 'unknown']++;
    if (status && status.checkedAt > last) last = status.checkedAt;
  }
  return { counts, last };
}

export function serviceExitTime(exitedAt?: string, today = new Date()) {
  if (!exitedAt) return;
  const date = new Date(exitedAt);
  if (!Number.isFinite(date.getTime())) return;
  const time = serviceTime(exitedAt);
  return date.toDateString() === today.toDateString() ? time : date.toLocaleDateString('zh-CN') + ' ' + time;
}

const mb = (bytes: number) => bytes > 0 && bytes < 1024 ** 2 ? '<1' : String(Math.round(bytes / 1024 ** 2));
const valid = (bytes?: number | null): bytes is number => bytes != null && Number.isSafeInteger(bytes) && bytes >= 0;

export function serviceMemoryReading(status: Pick<JarStatus, 'memory' | 'cgroupMemoryLimit'>) {
  const { memory, cgroupMemoryLimit: limit } = status;
  const rss = valid(memory) ? mb(memory) : '—';
  if (!valid(limit)) {
    const description = limit === null ? '未设组上限' : '上限未知';
    return { label: (valid(memory) ? rss + ' MB' : rss) + ' · ' + description,
      hint: '进程常驻内存。' + (limit === null ? '可见控制组未设置硬上限。' : '目标主机未提供可核实的内存硬上限。') };
  }
  return { label: rss + ' / ' + mb(limit) + ' MB', hint: '进程常驻内存 / 控制组共享硬上限。组内其他进程也会使用此额度。',
    meter: valid(memory) && limit > 0 ? { value: Math.min(memory, limit), max: limit } : undefined };
}
