import { parseCsv } from '../practical';

// The displayed countdown is a snapshot. Avoid another clock read, especially
// when displaying an old calculation or a user-specified Unix timestamp.
export function otpSnapshot(csv: string) {
  const rows = parseCsv(csv, ',', true).slice(1);
  const time = rows.find(([label]) => label === '计算时刻 UTC')?.[1];
  const current = rows.find(([label]) => label === '当前动态口令' || label.endsWith('(当前计数)'));
  if (!current) return;
  const [, value, text] = current;
  const until = time ? /^截止 (.*?)（周期 (\d+)s · (.*)）$/.exec(text) : null;
  const deadline = until?.[1];
  const period = Number(until?.[2] || 0);
  const remaining = deadline && time ? (Date.parse(deadline) - Date.parse(time)) / 1000 : 0;
  const neighbors = rows.filter((row) => row !== current && row[1] && /^(计数 |上一窗口|下一窗口)/.test(row[0]));
  return {
    time,
    value,
    deadline,
    period,
    remaining,
    neighbors,
    counter: !time ? /^计数 (\d+)/.exec(current[0])?.[1] : undefined,
    config: until?.[3] || rows.find((row) => row[0] === '模式 / 算法')?.[1],
    verification: rows.find((row) => row[0] === '核对结果')?.[1],
    source: rows.find((row) => row[0] === '参数来源')?.[1],
  };
}

export function concealed(value: string, reveal: boolean) {
  const split = Math.ceil(value.length / 2);
  const content = reveal ? value : '•'.repeat(value.length);
  return content.slice(0, split) + ' ' + content.slice(split);
}
