import type { Opt } from './tabular';
export type SnowflakeLayout = {
  epoch: bigint;
  dcBits: bigint;
  workerBits: bigint;
  seqBits: bigint;
  unitMs: bigint;
  seqBeforeWorker?: boolean;
};

export function decimalInt(text: string, field: string) {
  if (!/^\d{1,20}$/.test(text.trim())) throw Error(field + '必须为非负十进制整数');
  return BigInt(text.trim());
}

export function snowflakeLayout(o: Opt): SnowflakeLayout {
  const preset = o.preset || 'twitter';
  if (preset === 'discord') return { epoch: 1420070400000n, dcBits: 5n, workerBits: 5n, seqBits: 12n, unitMs: 1n };
  // Official Sonyflake: 39-bit time (10ms) | 8-bit sequence | 16-bit machine ID
  if (preset === 'sonyflake')
    return { epoch: 1409529600000n, dcBits: 0n, workerBits: 16n, seqBits: 8n, unitMs: 10n, seqBeforeWorker: true };
  if (preset === 'custom') {
    const epoch = decimalInt(o.epoch || '1288834974657', '起始纪元');
    const dcBits = decimalInt(o.dcBits || '5', '数据中心位宽');
    const workerBits = decimalInt(o.workerBits || '5', '机器位宽');
    const seqBits = decimalInt(o.seqBits || '12', '序列号位宽');
    if (dcBits < 0n || workerBits < 0n || seqBits < 0n || dcBits + workerBits + seqBits > 26n)
      throw Error('自定义位宽之和不能超过 26 位');
    return { epoch, dcBits, workerBits, seqBits, unitMs: 1n };
  }
  return { epoch: 1288834974657n, dcBits: 5n, workerBits: 5n, seqBits: 12n, unitMs: 1n };
}

export type Segment = 'time' | 'dc' | 'worker' | 'seq';
export function snowflakeSegments(layout: SnowflakeLayout) {
  const dc = { key: 'dc', label: '数据中心', bits: Number(layout.dcBits) } as const;
  const sequence = { key: 'seq', label: '序列号', bits: Number(layout.seqBits) } as const;
  const worker = { key: 'worker', label: '机器 ID', bits: Number(layout.workerBits) } as const;
  const time = { key: 'time', label: '时间差', bits: 63 - dc.bits - sequence.bits - worker.bits } as const;
  return (layout.seqBeforeWorker ? [time, sequence, worker] : [time, dc, worker, sequence]).filter(
    (item) => item.bits > 0,
  );
}
